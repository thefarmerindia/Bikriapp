/**
 * B2 mirror for the upload server. Server-side S3 client: the application key
 * lives here, never in the browser bundle (replaces ASSUMPTION A-012).
 *
 * MIRROR note — B2 is the source of truth for an object; the local file is
 * only a cache. That mirror contract is what lets a fresh session (no browser
 * cache) still render images: the server reads the local copy when present and
 * falls back to B2.
 */
import {
  S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command,
} from '@aws-sdk/client-s3';

export interface MediaEnv {
  keyId: string;
  appKey: string;
  bucket: string;
  endpoint: string;
  region: string;
}

let client: S3Client | null = null;
let cfg: MediaEnv | null = null;

export function configureMedia(env: MediaEnv): void {
  cfg = env;
  client = new S3Client({
    endpoint: `https://${env.endpoint}`,
    region: env.region,
    credentials: { accessKeyId: env.keyId, secretAccessKey: env.appKey },
    forcePathStyle: true,
  });
}

function media(): { client: S3Client; bucket: string } {
  if (!client || !cfg) throw new Error('Media not configured.');
  return { client, bucket: cfg.bucket };
}

/** Mirror an object up to B2 (POST body path is written here). */
export async function uploadObject(input: {
  key: string; body: Uint8Array; contentType: string;
  /** Stored beside the object and returned by headObject, without the body. */
  metadata?: Record<string, string>;
}): Promise<void> {
  const { client: c, bucket } = media();
  await c.send(new PutObjectCommand({
    Bucket: bucket, Key: input.key, Body: input.body, ContentType: input.contentType,
    ...(input.metadata !== undefined ? { Metadata: input.metadata } : {}),
  }));
}

/**
 * An object's size and metadata without downloading it, or null when it does
 * not exist. What lets a device ask "has the shop changed?" every few seconds
 * for the price of a header, not the whole document.
 */
export async function headObject(key: string): Promise<{ size: number; metadata: Record<string, string> } | null> {
  const { client: c, bucket } = media();
  try {
    const res = await c.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: res.ContentLength ?? 0, metadata: res.Metadata ?? {} };
  } catch (err) {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (e.$metadata?.httpStatusCode === 404 || e.name === 'NotFound' || e.name?.includes('NoSuchKey')) return null;
    throw err;
  }
}

/**
 * Fetch an object from B2 as bytes. Throws an Error with `status: 404` when the
 * object does not exist.
 */
export async function getObject(input: { key: string }): Promise<Uint8Array> {
  const { client: c, bucket } = media();
  try {
    const res = await c.send(new GetObjectCommand({ Bucket: bucket, Key: input.key }));
    return await res.Body!.transformToByteArray();
  } catch (err) {
    if ((err as { name?: string }).name?.includes('NoSuchKey')) {
      throw Object.assign(new Error('Object not found in B2.'), { status: 404 });
    }
    throw err;
  }
}

/** List every object mirror on B2 under `web/` — the operator's "where is my data" answer. */
export async function listObjects(prefix = 'web/'): Promise<readonly { key: string; size: number }[]> {
  const { client: c, bucket } = media();
  let continuationToken: string | undefined;
  const out: { key: string; size: number }[] = [];
  do {
    const res = await c.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    }));
    for (const o of res.Contents ?? []) {
      if (o.Key) out.push({ key: o.Key, size: o.Size ?? 0 });
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);
  return out;
}