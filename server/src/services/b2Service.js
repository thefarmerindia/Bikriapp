import { S3Client, PutObjectCommand, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import fs from 'fs';
import path from 'path';
import { db, excelDir, dataDir } from '../db/database.js';

/**
 * Retrieves the S3 Client configured for Backblaze B2
 */
export function getB2Client(overrideConfig = null) {
  let settings = overrideConfig;
  if (!settings) {
    settings = db.prepare('SELECT b2_bucket, b2_endpoint, b2_key_id, b2_app_key, b2_enabled FROM store_settings WHERE id = 1').get();
  }

  if (!settings || !settings.b2_key_id || !settings.b2_app_key || !settings.b2_endpoint) {
    return null;
  }

  let endpoint = settings.b2_endpoint.trim();
  if (!endpoint.startsWith('http://') && !endpoint.startsWith('https://')) {
    endpoint = `https://${endpoint}`;
  }

  // Derive region from endpoint e.g., s3.us-west-004.backblazeb2.com -> us-west-004
  let region = 'us-east-1';
  const match = endpoint.match(/s3\.([a-z0-9-]+)\.backblazeb2\.com/i);
  if (match && match[1]) {
    region = match[1];
  }

  return {
    client: new S3Client({
      endpoint: endpoint,
      region: region,
      credentials: {
        accessKeyId: settings.b2_key_id.trim(),
        secretAccessKey: settings.b2_app_key.trim(),
      },
      forcePathStyle: true,
    }),
    bucket: settings.b2_bucket ? settings.b2_bucket.trim() : '',
    endpoint: endpoint,
    region: region
  };
}

/**
 * Tests connection with provided or saved Backblaze B2 credentials
 */
export async function testB2Connection(config) {
  try {
    const s3Data = getB2Client(config);
    if (!s3Data) {
      return { success: false, message: 'Incomplete Backblaze B2 credentials.' };
    }

    const { client, bucket } = s3Data;
    if (!bucket) {
      return { success: false, message: 'Bucket name is required.' };
    }

    // Attempt to list objects or check bucket existence
    const command = new ListObjectsV2Command({
      Bucket: bucket,
      MaxKeys: 1,
    });

    const response = await client.send(command);
    return {
      success: true,
      message: `Successfully connected to Backblaze B2 bucket: "${bucket}"!`,
      bucket: bucket,
    };
  } catch (error) {
    console.error('Backblaze B2 connection test failed:', error);
    return {
      success: false,
      message: error.message || 'Failed to authenticate with Backblaze B2. Check your Key ID, App Key, and Endpoint.',
    };
  }
}

/**
 * Uploads a file (product image, receipt, etc.) to Backblaze B2 bucket
 */
export async function uploadToB2(fileBuffer, filename, mimeType, folder = 'products') {
  try {
    const s3Data = getB2Client();
    if (!s3Data) {
      return { uploaded: false, error: 'B2 not configured' };
    }

    const { client, bucket } = s3Data;
    const cleanFilename = `${Date.now()}_${filename.replace(/\s+/g, '_')}`;
    const key = `${folder}/${cleanFilename}`;

    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: fileBuffer,
      ContentType: mimeType,
    });

    await client.send(command);

    // Use virtual-hosted-style URL for B2 S3-compatible access
    const publicUrl = `https://${bucket}.s3.${s3Data.region}.backblazeb2.com/${key}`;

    return {
      uploaded: true,
      key: key,
      url: publicUrl,
    };
  } catch (error) {
    console.error('B2 Upload error:', error.message);
    return { uploaded: false, error: error.message };
  }
}

/**
 * Generates a presigned URL for downloading a B2 object (works for private buckets)
 */
export async function getPresignedUrl(key, expiresIn = 3600) {
  try {
    const s3Data = getB2Client();
    if (!s3Data) return null;

    const command = new GetObjectCommand({
      Bucket: s3Data.bucket,
      Key: key,
    });

    return await getSignedUrl(s3Data.client, command, { expiresIn });
  } catch (error) {
    console.error('B2 presigned URL error:', error.message);
    return null;
  }
}

/**
 * Backs up SQLite database file and current Excel ledgers to Backblaze B2
 */
export async function backupStoreToB2() {
  try {
    const s3Data = getB2Client();
    if (!s3Data) {
      return { success: false, message: 'Backblaze B2 is not configured. Please enter credentials in Settings.' };
    }

    const { client, bucket } = s3Data;
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFolder = `backups/backup_${timestamp}`;
    const uploadedFiles = [];

    // 1. Backup SQLite Database
    const dbFile = path.join(dataDir, 'pos_store.db');
    if (fs.existsSync(dbFile)) {
      const fileBuffer = fs.readFileSync(dbFile);
      const key = `${backupFolder}/pos_store_${timestamp}.db`;
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: fileBuffer,
        ContentType: 'application/x-sqlite3',
      }));
      uploadedFiles.push(key);
    }

    // 2. Backup all generated Excel files
    if (fs.existsSync(excelDir)) {
      const excelFiles = fs.readdirSync(excelDir).filter(f => f.endsWith('.xlsx'));
      for (const excelFile of excelFiles) {
        const filePath = path.join(excelDir, excelFile);
        const fileBuffer = fs.readFileSync(filePath);
        const key = `${backupFolder}/excel/${excelFile}`;
        await client.send(new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: fileBuffer,
          ContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }));
        uploadedFiles.push(key);
      }
    }

    return {
      success: true,
      timestamp,
      backupFolder,
      fileCount: uploadedFiles.length,
      files: uploadedFiles,
      message: `Successfully backed up database and ${uploadedFiles.length - 1} Excel ledger(s) to Backblaze B2!`,
    };
  } catch (error) {
    console.error('Backup to B2 failed:', error);
    return {
      success: false,
      message: `Cloud backup error: ${error.message}`,
    };
  }
}
