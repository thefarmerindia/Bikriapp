import { objectDataUri } from './b2';
import type { AppState } from '../state/store';

/**
 * The signature to print on a bill raised by this person, ready to embed.
 *
 * Keyed by the user id STORED ON THE INVOICE, not by whoever is looking at it:
 * a reprint six months later is signed by the person who rang the sale up, the
 * same way the "Billed by" line names them. A shop with no signature on file
 * gets null, and the bill keeps its blank line for a pen.
 */
export async function signatureFor(
  state: AppState, staffId: string | null | undefined,
): Promise<string | null> {
  if (staffId === null || staffId === undefined) return null;
  const key = state.settings.signatures?.[staffId];
  if (key === undefined || key === '') return null;
  return await objectDataUri(key);
}

/** Whether anyone has a signature at all, for deciding what to show. */
export function hasSignature(state: AppState, staffId: string | null | undefined): boolean {
  if (staffId === null || staffId === undefined) return false;
  const key = state.settings.signatures?.[staffId];
  return key !== undefined && key !== '';
}
