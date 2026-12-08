import { db } from '../db/database.js';
import { backupStoreToB2 } from './b2Service.js';

let backupTimer = null;
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;

export async function runScheduledBackup() {
  const settings = db.prepare('SELECT b2_enabled, auto_backup_enabled, b2_bucket FROM store_settings WHERE id = 1').get();
  if (!settings || !settings.b2_enabled || !settings.auto_backup_enabled) {
    return { skipped: true, reason: 'auto_backup_enabled is off or B2 not enabled' };
  }
  if (!settings.b2_bucket) {
    return { skipped: true, reason: 'B2 bucket not configured' };
  }

  const result = await backupStoreToB2();
  console.log(`[Auto-Backup] ${new Date().toISOString()} ->`, result.success ? result.message : result.message);
  return result;
}

export function startAutoBackupScheduler() {
  if (backupTimer) {
    clearInterval(backupTimer);
  }

  backupTimer = setInterval(async () => {
    await runScheduledBackup();
  }, DEFAULT_INTERVAL_MS);

  console.log(`⏰  Auto-backup scheduler started (every ${DEFAULT_INTERVAL_MS / 3600000}h if enabled & configured).`);

  return backupTimer;
}

export function stopAutoBackupScheduler() {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
}