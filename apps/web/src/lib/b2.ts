/**
 * Product images and the shop logo — via the desktop upload server.
 *
 * The browser talks to the local apps/api server, which holds the B2 application
 * key, writes the local cache, and mirrors objects to B2 (source of truth). The
 * B2 key is no longer embedded in this bundle — ASSUMPTION A-012 is superseded.
 *
 * Contract:
 *  - upload()   POSTs a file to the API; the API returns the object key and
 *               mirrors it to B2. The key is what the data model stores.
 *  - objectUrl() returns a renderable <img> src for a key, serving from the
 *    local IndexedDB cache when present and fetching from the API otherwise.
 *
 * Every request here carries the session bearer token, because both endpoints
 * are tenant-scoped: the API derives the org's storage prefix from the SESSION,
 * never from anything the browser sends. Without the header /api/upload answers
 * 401 "Sign in first." and /api/objects returns nothing — which is exactly what
 * happened when accounts landed and this file was left on its old assumption
 * that the API was a single-user, unauthenticated desktop service.
 */
import { API_BASE, getToken } from './api';

/*
 * The same base every other request uses, not a relative '/api'.
 *
 * A relative path resolves against whichever host is serving the page. In dev
 * that is the Vite server, which proxies /api to the API, so it worked. In
 * production it resolved to app.bikriapp.com/api/upload — nginx serving static
 * files, which answers POST with 405 Not Allowed. Image upload was broken the
 * moment it left the dev server, and only there.
 */
const API = `${API_BASE}/api`;

/** The Authorization header, or nothing when signed out. */
function authHeader(): Record<string, string> {
  const token = getToken();
  return token === null ? {} : { authorization: `Bearer ${token}` };
}

/* -------------------------------------------------------------- upload -- */

/** Object keys stored in the app state; null means "no image". */
export type B2Key = string;

/**
 * Upload a file to the desktop API (which mirrors to B2) and return its object
 * key. `folder` is `web/products` or `web/logos`.
 */
export async function uploadToB2(file: Blob, folder: string): Promise<B2Key> {
  const name = file instanceof File ? file.name : 'image';
  const res = await fetch(`${API}/upload`, {
    method: 'POST',
    headers: {
      ...authHeader(),
      'x-folder': folder,
      'x-filename': name,
      'content-type': file.type || 'application/octet-stream',
    },
    body: file,
  });
  if (!res.ok) {
    // The server sends {error}. Show that sentence rather than a JSON blob —
    // "Upload failed: {"error":"Sign in first."}" is not a message for a shop.
    const text = await res.text().catch(() => '');
    let message = 'Upload failed.';
    try {
      const parsed: unknown = text === '' ? null : JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null && 'error' in parsed) {
        message = String((parsed as { error: unknown }).error);
      }
    } catch {
      if (text !== '') message = text;
    }
    throw new Error(message);
  }
  const body = await res.json() as { key: string };
  return body.key;
}

/* -------------------------------------------------------- local cache -- */

/**
 * An in-memory + IndexedDB cache of object blobs. B2 (via the API) stays the
 * source of truth; this only makes repeat renders fast and offline-friendly. If
 * a cached entry is gone (a fresh session clearing storage), the object is
 * re-fetched from the API.
 */
const memory = new Map<B2Key, Blob>();

const DB_NAME = 'myshop.b2-cache';
const STORE = 'objects';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cacheGet(key: B2Key): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key) as IDBRequest<Blob | null>;
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function cachePut(key: B2Key, blob: Blob): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* cache is best-effort; B2 (via the API) still holds the object */
  }
}

async function fetchFromApi(key: B2Key): Promise<Blob | null> {
  try {
    const res = await fetch(`${API}/objects/${encodeURIComponent(key)}`, {
      headers: authHeader(),
    });
    // A signed-out or cross-org read is a 401/404 and returns nothing. Logged,
    // because an image that silently fails to appear is the hardest kind of bug
    // to report: the row still renders, just without its picture.
    if (!res.ok) {
      console.error('image fetch failed', key, res.status);
      return null;
    }
    return await res.blob();
  } catch (e) {
    console.error('image fetch failed', key, e);
    return null;
  }
}

/**
 * Resolve an object key to something an <img> can load. Serves from memory, then
 * IndexedDB, then the API — caching whatever it had to go to the network for.
 *
 * Each call returns a fresh object URL, because the caller owns and revokes it:
 * two components showing the same product must not share a URL one of them can
 * revoke out from under the other.
 */
export async function objectUrl(key: B2Key): Promise<string | null> {
  const blob = await objectBlob(key);
  return blob === null ? null : URL.createObjectURL(blob);
}

/** The bytes, from wherever they are nearest. Cached on the way back. */
async function objectBlob(key: B2Key): Promise<Blob | null> {
  let blob: Blob | null = memory.get(key) ?? null;
  if (!blob) {
    blob = await cacheGet(key);
    if (!blob) {
      blob = await fetchFromApi(key);
      if (!blob) return null;
      void cachePut(key, blob);
    }
    memory.set(key, blob);
  }
  return blob;
}

/**
 * The object as a `data:` URI, for a document that has to stand on its own.
 *
 * A printed bill is opened as its own document and may be saved as a PDF or
 * mailed on; an object URL belongs to the page that made it and would be a
 * broken image by then. The bytes travel inside the HTML instead.
 */
export async function objectDataUri(key: B2Key): Promise<string | null> {
  const blob = await objectBlob(key);
  if (blob === null) return null;
  return await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}