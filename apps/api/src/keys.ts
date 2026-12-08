/**
 * What an object key is allowed to look like.
 *
 * Two rules, kept together because they have to agree: a key that passes the
 * upload check and fails the read check is an image the shop can store and
 * never see again. They were two regexes fifty lines apart in index.ts, and
 * adding a folder to one without the other is exactly the mistake that costs a
 * shop its signatures.
 *
 * Their own module so a test can reach them: importing index.ts starts a
 * server.
 *
 * The org segment is NEVER client-supplied — it comes from the session (see
 * orgPrefix). These patterns guard the part that is: the folder and the name.
 */

/** The folders a client may write into. */
export const FOLDERS = ['products', 'logos', 'signatures'] as const;

const ALTERNATION = FOLDERS.join('|');

/** `x-folder` on an upload, after the `web/` prefix the browser sends is off. */
export const FOLDER_OK = new RegExp(`^(${ALTERNATION})$`);

/** `orgs/<uuid>/<folder>/<name>` — the whole key, on the way back out. */
export const KEY_OK = new RegExp(
  `^orgs\\/[0-9a-f-]{36}\\/(${ALTERNATION})\\/[A-Za-z0-9._-]+$`,
  'i',
);
