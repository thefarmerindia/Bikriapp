/**
 * Local cache directory for mirrored images. Mirrors the B2 key structure under
 * UPLOADS_DIR, so a path like `web/products/<key>` maps 1:1 on disk to
 * `<UPLOADS_DIR>/web/products/<key>`.
 */
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';

export function localPath(uploadsDir: string, key: string): string {
  return join(uploadsDir, ...key.split('/'));
}

export async function hasLocal(uploadsDir: string, key: string): Promise<boolean> {
  try {
    await stat(localPath(uploadsDir, key));
    return true;
  } catch {
    return false;
  }
}

export async function writeLocal(uploadsDir: string, key: string, bytes: Uint8Array): Promise<void> {
  const path = localPath(uploadsDir, key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}
