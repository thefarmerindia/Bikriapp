/**
 * Nightly, immutable copy of every shop and every accounts-database dump into
 * the Object-Locked `bikriapp-backups` bucket.
 *
 * Why this exists: on 2026-09-13 a blank document overwrote "TheFarmer" (260
 * items). It was recoverable only because B2 keeps old versions — in the same
 * bucket, under a key that can delete files and buckets. This is the second
 * copy that key cannot remove: every object written here is under compliance
 * retention (30 days, set on the bucket), and nothing here is ever deleted.
 *
 * Content-addressed so cost stays flat: each distinct file is stored ONCE at
 * blobs/<sha256>, and each run writes a manifest mapping every source key to
 * its blob. An unchanged shop costs nothing after its first copy, and a file
 * whose ETag and size match the previous manifest is not even downloaded.
 *
 * Order matters: blobs are uploaded and verified BEFORE the manifest is
 * written, so a manifest can never point at a blob that is not there.
 *
 * Run as root on the server (the dumps are postgres-owned, mode 600):
 *   cd /home/deploy/myshop/apps/api && node scripts/snapshot-shops.mjs
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, HeadObjectCommand,
} from '@aws-sdk/client-s3';

const ENV_FILE = process.env.MYSHOP_ENV ?? '/home/deploy/myshop/.env';
const DUMP_DIR = process.env.MYSHOP_DUMPS ?? '/var/backups/myshop';
const TARGET = process.env.SNAPSHOT_TARGET ?? 'bikriapp-backups';

const env = Object.fromEntries(readFileSync(ENV_FILE, 'utf8').split('\n')
  .filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

const SOURCE = env.B2_BUCKET;
// Same rule the API enforces: a dev bucket must never be copied into the
// production backup bucket, where it would be locked in beside real shops.
if (!SOURCE || SOURCE.endsWith('-dev')) {
  console.error(`${new Date().toISOString()} FAIL refusing to snapshot "${SOURCE}" into ${TARGET}`);
  process.exit(1);
}

const s3 = new S3Client({
  endpoint: `https://${env.B2_ENDPOINT}`, region: env.B2_REGION, forcePathStyle: true,
  credentials: { accessKeyId: env.B2_KEY_ID, secretAccessKey: env.B2_APP_KEY },
});

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const unquote = (etag) => (etag ?? '').replace(/"/g, '');

async function listAll(bucket, prefix = '') {
  const out = [];
  let token;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    out.push(...(page.Contents ?? []));
    token = page.NextContinuationToken;
  } while (token);
  return out;
}

async function blobSize(sha) {
  try {
    const h = await s3.send(new HeadObjectCommand({ Bucket: TARGET, Key: `blobs/${sha}` }));
    return h.ContentLength ?? null;
  } catch (e) {
    if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return null;
    throw e;
  }
}

/** The previous run's manifest, so unchanged files need not be downloaded. */
async function previousManifest() {
  const manifests = (await listAll(TARGET, 'snapshots/'))
    .map((o) => o.Key).filter((k) => k.endsWith('/manifest.json')).sort();
  const last = manifests.at(-1);
  if (!last) return new Map();
  const r = await s3.send(new GetObjectCommand({ Bucket: TARGET, Key: last }));
  const m = JSON.parse(await r.Body.transformToString());
  return new Map(m.objects.map((o) => [o.key, o]));
}

async function main() {
  const takenAt = new Date().toISOString();
  const id = takenAt.replace(/[:.]/g, '-');
  const prev = await previousManifest();

  let downloaded = 0, uploaded = 0, bytesUp = 0;
  const entries = [];

  const store = async (bytes) => {
    const sha = sha256(bytes);
    if ((await blobSize(sha)) === null) {
      await s3.send(new PutObjectCommand({ Bucket: TARGET, Key: `blobs/${sha}`, Body: bytes }));
      uploaded += 1; bytesUp += bytes.length;
    }
    return sha;
  };

  // 1. Every object in the live shop bucket.
  for (const o of await listAll(SOURCE)) {
    const etag = unquote(o.ETag);
    const before = prev.get(`${SOURCE}/${o.Key}`);
    let sha;
    if (before && before.etag === etag && before.size === o.Size && (await blobSize(before.sha256)) === o.Size) {
      sha = before.sha256;
    } else {
      const r = await s3.send(new GetObjectCommand({ Bucket: SOURCE, Key: o.Key }));
      const bytes = await r.Body.transformToByteArray();
      downloaded += 1;
      sha = await store(bytes);
    }
    entries.push({ key: `${SOURCE}/${o.Key}`, size: o.Size, etag, sha256: sha });
  }

  // 2. Every accounts-database dump on this machine (repeats cost nothing).
  let dumps = 0;
  for (const name of readdirSync(DUMP_DIR).filter((n) => /^myshop-.*\.dump$/.test(n)).sort()) {
    const path = join(DUMP_DIR, name);
    if (lstatSync(path).isSymbolicLink()) continue;
    const bytes = readFileSync(path);
    entries.push({ key: `postgres/${name}`, size: bytes.length, etag: null, sha256: await store(bytes) });
    dumps += 1;
  }

  // 3. Verify every blob the manifest will name, before writing the manifest.
  const missing = [];
  for (const e of entries) {
    if ((await blobSize(e.sha256)) !== e.size) missing.push(e.key);
  }
  if (missing.length > 0) {
    console.error(`${takenAt} FAIL ${missing.length} blob(s) missing or wrong size: ${missing.slice(0, 5).join(', ')}`);
    process.exit(1);
  }

  const manifest = { takenAt, source: SOURCE, target: TARGET, objects: entries };
  await s3.send(new PutObjectCommand({
    Bucket: TARGET, Key: `snapshots/${id}/manifest.json`,
    Body: JSON.stringify(manifest, null, 1), ContentType: 'application/json',
  }));

  console.log(`${takenAt} ok snapshot=${id} objects=${entries.length} shops+files=${entries.length - dumps} dumps=${dumps} downloaded=${downloaded} newBlobs=${uploaded} bytesUploaded=${bytesUp}`);
}

main().catch((e) => {
  console.error(`${new Date().toISOString()} FAIL ${e?.name ?? 'Error'}: ${e?.message ?? e}`);
  process.exit(1);
});
