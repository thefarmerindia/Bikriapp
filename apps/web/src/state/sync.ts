/**
 * Saving and pulling a shop, merging instead of discarding.
 *
 * Kept free of React on purpose: this is the part of the app that decides
 * whether a bill survives two tills saving at once, so it is tested against a
 * fake server with several devices interleaving (sync.test.ts), and useApp is
 * only the glue that calls it.
 *
 * The rule it enforces is the owner's: nothing is discarded. When a save is
 * refused because the cloud moved, this device's copy is first kept on the
 * server (stash), then merged with the cloud's (merge.ts), then saved against
 * the cloud's new revision. There is no path in here that drops local work.
 */

import { mergeStates } from './merge';
import { adoptDocument, type AppState, type Recovered } from './store';

/** The server refused a save because the shop changed (409) or has data (428). */
export class Conflict extends Error {
  constructor(readonly rev: string, readonly state: unknown) {
    super('The shop changed on another device.');
  }
}

export interface SyncIO {
  /** Save over `rev`. Throws Conflict when the cloud is not at `rev`. */
  put(doc: AppState, rev: string): Promise<{ readonly rev: string }>;
  get(): Promise<{ readonly rev: string; readonly state: unknown }>;
  /** The cloud's current revision, without the document. */
  rev(): Promise<string>;
  /** Keep a copy of this device's shop on the server. Never overwrites. */
  stash(doc: AppState): Promise<void>;
}

export interface Synced {
  /** The shop as it now stands in the cloud (plus this device's own fields). */
  readonly state: AppState;
  readonly rev: string;
  /** Versions set aside because two devices changed the same thing. */
  readonly setAside: readonly Recovered[];
  /** False when nothing needed uploading: the cloud already held all of it. */
  readonly uploaded: boolean;
}

export class StillChanging extends Error {
  constructor() {
    super('The shop kept changing on another device while saving. Nothing has been lost — it is kept on this device and will be saved on the next try.');
  }
}

/**
 * Save `local`, which was built on `baseRev`. If the cloud has moved, merge and
 * try again against the new revision, up to `maxAttempts` times.
 */
export async function saveMerging(io: SyncIO, local: AppState, baseRev: string, maxAttempts = 4): Promise<Synced> {
  let doc = local;
  let rev = baseRev;
  const setAside: Recovered[] = [];
  let stashed = false;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const out = await io.put(doc, rev);
      return { state: doc, rev: out.rev, setAside, uploaded: true };
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;

      // Before any merge touches it, keep what this device held. If the stash
      // itself fails the local cache still holds everything, so carry on.
      if (!stashed) {
        stashed = true;
        try { await io.stash(local); } catch { /* the device cache still has it */ }
      }

      // Through the migration door: the cloud copy may be from an older build,
      // without the stored balances this one keeps.
      let cloudState = adoptDocument(e.state);
      let cloudRev = e.rev;
      if (cloudState === null) {
        const fresh = await io.get();
        cloudState = adoptDocument(fresh.state);
        cloudRev = fresh.rev;
      }
      if (cloudState === null) {
        // Nothing usable in the cloud: save this device's shop over that revision.
        rev = cloudRev;
        continue;
      }

      const merged = mergeStates(doc, cloudState);
      setAside.push(...merged.setAside);
      if (!merged.changedFromCloud) {
        return { state: merged.state, rev: cloudRev, setAside, uploaded: false };
      }
      doc = merged.state;
      rev = cloudRev;
    }
  }
  throw new StillChanging();
}

/**
 * Bring in what other devices saved. Returns null when the cloud has not moved
 * since `knownRev`. `local` may hold unsaved edits; they are merged, not lost,
 * and uploaded when the merge adds anything the cloud lacks.
 */
export async function pullMerging(io: SyncIO, local: AppState, knownRev: string): Promise<Synced | null> {
  const cloudRev = await io.rev();
  if (cloudRev === knownRev) return null;
  const fresh = await io.get();
  const cloud = adoptDocument(fresh.state);
  if (cloud === null) return null;

  const merged = mergeStates(local, cloud);
  if (!merged.changedFromCloud) {
    return { state: merged.state, rev: fresh.rev, setAside: merged.setAside, uploaded: false };
  }
  if (merged.setAside.length > 0) {
    // A real clash: keep this device's version on the server too.
    try { await io.stash(local); } catch { /* the device cache still has it */ }
  }
  const saved = await saveMerging(io, merged.state, fresh.rev);
  return { ...saved, setAside: [...merged.setAside, ...saved.setAside] };
}
