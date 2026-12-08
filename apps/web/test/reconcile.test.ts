import { describe, expect, it } from 'vitest';
import { EMPTY_REV, reconcileCache, type SyncMeta } from '../src/state/store';

const clean = (rev: string | null): SyncMeta => ({ rev, dirty: false, updatedAt: '' });
const dirty = (rev: string | null): SyncMeta => ({ rev, dirty: true, updatedAt: '' });

/**
 * What a device does with its cache when it meets the cloud again. This is the
 * test that guards the reload-offline gap: the old code adopted the cloud over
 * the cache unconditionally, so a day's offline sales vanished on reconnect.
 */
describe('reconcileCache', () => {
  it('adopts the cloud when nothing hangs on the cache', () => {
    expect(reconcileCache(clean('r1'), 'r2')).toBe('adopt-cloud');
  });

  it('keeps the cache when it holds edits on top of an unmoved cloud — THE FIX', () => {
    // Synced at r5, then a sale was rung up while the line was down (cache is
    // dirty). The cloud still has r5: this device's cache is strictly newer.
    expect(reconcileCache(dirty('r5'), 'r5')).toBe('keep-local');
  });

  it('flags a cross-device conflict when BOTH moved', () => {
    expect(reconcileCache(dirty('r5'), 'r7')).toBe('conflict');
  });

  it('never lets the cloud overwrite a shop that has never saved', () => {
    // A fresh org billing offline: the cloud has nothing, so the cache is all
    // that exists — it must be kept and uploaded, not replaced.
    expect(reconcileCache(dirty(null), EMPTY_REV)).toBe('keep-local');
    expect(reconcileCache(clean(null), EMPTY_REV)).toBe('keep-local');
  });

  it('flags a conflict when a dirty cache has an unknown base and the cloud has data', () => {
    // A device that has never synced (rev null) but holds edits, meeting a cloud
    // that already has a document: someone else saved. Overwriting that record
    // with an unknown cache would risk losing it, so it is a conflict — the
    // device keeps everything and the human decides.
    expect(reconcileCache(dirty(null), 'r9')).toBe('conflict');
  });
});