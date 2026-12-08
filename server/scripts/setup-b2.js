/**
 * Backblaze B2 Setup Script
 * -------------------------
 * Uses the B2 Native API to:
 *  1. Authorize the account and derive the correct S3 endpoint
 *  2. Attempt to list buckets (may fail for restricted application keys)
 *  3. Store the endpoint, keyId, appKey into SQLite store_settings table
 *
 * Run once via:  node scripts/setup-b2.js
 * Or via:        npm run setup-b2  (from server/ directory)
 */

import dotenv from 'dotenv';
import path from 'path';
import https from 'https';
import { fileURLToPath } from 'url';
import { initDatabase, db } from '../src/db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from root project folder
dotenv.config({ path: path.join(__dirname, '../../../.env') });
// Also try the server directory
dotenv.config({ path: path.join(__dirname, '../.env'), override: false });

const B2_KEY_ID  = process.env.B2_KEY_ID;
const B2_APP_KEY = process.env.B2_APP_KEY;

if (!B2_KEY_ID || !B2_APP_KEY) {
  console.error('❌  B2_KEY_ID and B2_APP_KEY must be set in .env file');
  process.exit(1);
}

function b2Request(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', d => (data += d));
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (res.statusCode >= 400) {
            reject(new Error(`B2 API Error ${res.statusCode}: ${json.message || JSON.stringify(json)}`));
          } else {
            resolve(json);
          }
        } catch {
          reject(new Error(`Invalid JSON response: ${data}`));
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  console.log('\n🚀  Backblaze B2 Auto-Setup for RetailMaster POS\n');

  // ─── Step 1: Authorize account ───────────────────────────────────────────
  const authBasic = Buffer.from(`${B2_KEY_ID}:${B2_APP_KEY}`).toString('base64');
  console.log('🔑  Authorizing account with Backblaze B2 native API...');

  let authData;
  try {
    authData = await b2Request({
      hostname: 'api.backblazeb2.com',
      path: '/b2api/v3/b2_authorize_account',
      method: 'GET',
      headers: {
        Authorization: `Basic ${authBasic}`,
        'Content-Type': 'application/json',
      },
    });
  } catch (err) {
    console.error('❌  Authorization failed:', err.message);
    console.error('   Check that B2_KEY_ID and B2_APP_KEY are correct in your .env file.');
    process.exit(1);
  }

  const apiUrl      = new URL(authData.apiInfo.storageApi.apiUrl);
  const downloadUrl = authData.apiInfo.storageApi.downloadUrl;
  const accountId   = authData.accountId;
  const authToken   = authData.authorizationToken;

  console.log(`✅  Authorized!`);
  console.log(`   Account ID:   ${accountId}`);
  console.log(`   Native API:   ${apiUrl.href}`);
  console.log(`   Download URL: ${downloadUrl}`);

  // ─── Step 2: Derive S3-compatible endpoint ────────────────────────────────
  // Native: https://api004.backblazeb2.com  →  S3: https://s3.us-west-004.backblazeb2.com
  let s3Endpoint = 'https://s3.us-west-004.backblazeb2.com'; // sensible default
  const clusterMatch = apiUrl.hostname.match(/api(\d{3})\.backblazeb2\.com/);
  if (clusterMatch) {
    const num = parseInt(clusterMatch[1], 10);
    // Known B2 cluster-to-region mapping
    const regionMap = {
      1: 'us-west-001',
      2: 'us-west-002',
      3: 'us-west-003',
      4: 'us-west-004',
      5: 'us-west-005',
      6: 'eu-central-003',
    };
    const region = regionMap[num] || `us-west-00${num}`;
    s3Endpoint = `https://s3.${region}.backblazeb2.com`;
  }
  console.log(`\n🪣  Derived S3-compatible endpoint: ${s3Endpoint}`);

  // ─── Step 3: Try listing buckets (may 401 for restricted app keys) ────────
  let bucketName = '';
  console.log('\n📋  Attempting to list buckets...');
  try {
    const body = JSON.stringify({ accountId });
    const bucketsData = await b2Request({
      hostname: apiUrl.hostname,
      path: '/b2api/v3/b2_list_buckets',
      method: 'POST',
      headers: {
        Authorization: authToken,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, body);

    const buckets = bucketsData.buckets || [];
    if (buckets.length > 0) {
      console.log(`   Found ${buckets.length} bucket(s):`);
      buckets.forEach((b, i) => console.log(`   [${i + 1}] ${b.bucketName}  (${b.bucketType})`));

      // Prefer buckets that sound store/media related
      let selected = buckets[0];
      for (const b of buckets) {
        if (/store|pos|retail|media|product|image|photo/i.test(b.bucketName)) {
          selected = b;
          break;
        }
      }
      bucketName = selected.bucketName;
      console.log(`\n✅  Auto-selected bucket: "${bucketName}"`);
    } else {
      console.log('   ⚠️  No buckets found. You can create one at https://secure.backblaze.com/b2_buckets.htm');
    }
  } catch (err) {
    // Restricted application keys cannot list buckets — that's OK
    if (err.message.includes('401') || err.message.includes('unauthorized')) {
      console.log('   ℹ️  This application key doesn\'t have listBuckets permission (normal for restricted keys).');
      console.log('   You will need to enter your Bucket Name manually in the Settings → Cloud tab.');
    } else {
      console.warn('   ⚠️  Could not list buckets:', err.message);
    }
  }

  // ─── Step 4: Save to database ─────────────────────────────────────────────
  console.log('\n💾  Saving Backblaze B2 configuration to database...');
  initDatabase();

  try {
    db.prepare(`
      UPDATE store_settings SET
        b2_key_id    = ?,
        b2_app_key   = ?,
        b2_endpoint  = ?,
        b2_bucket    = CASE WHEN ? != '' THEN ? ELSE b2_bucket END,
        b2_enabled   = 1,
        updated_at   = CURRENT_TIMESTAMP
      WHERE id = 1
    `).run(B2_KEY_ID, B2_APP_KEY, s3Endpoint, bucketName, bucketName);

    const updated = db.prepare('SELECT b2_bucket, b2_endpoint, b2_key_id, b2_enabled FROM store_settings WHERE id = 1').get();

    console.log('\n╔══════════════════════════════════════════════════════════════════╗');
    console.log('║           Backblaze B2 Configuration — SAVED ✅                 ║');
    console.log('╠══════════════════════════════════════════════════════════════════╣');
    console.log(`║  keyID:     ${B2_KEY_ID.padEnd(50)} ║`);
    console.log(`║  Endpoint:  ${s3Endpoint.padEnd(50)} ║`);
    console.log(`║  Bucket:    ${(updated.b2_bucket || '(not set — enter in Settings tab)').padEnd(50)} ║`);
    console.log('║  Status:    ENABLED ✅                                          ║');
    console.log('╚══════════════════════════════════════════════════════════════════╝');

    if (!updated.b2_bucket) {
      console.log('\n⚠️  ACTION REQUIRED:');
      console.log('   Please go to the Settings & Cloud tab in RetailMaster POS and');
      console.log('   enter your Backblaze B2 Bucket Name, then click Save.\n');
    } else {
      console.log('\n🎉  B2 cloud sync is now ACTIVE in RetailMaster POS!');
      console.log('   - Product images will upload directly to your B2 bucket');
      console.log('   - Use "Backup to B2" button in Settings tab to backup data\n');
    }
  } catch (err) {
    console.error('❌  Failed to save settings to database:', err.message);
    process.exit(1);
  }
}

run().catch(err => {
  console.error('\n💥  Unexpected error:', err.message);
  process.exit(1);
});
