/**
 * The two key rules, held together.
 *
 * A folder that passes the upload check and fails the read check is an image
 * the shop can store and never see again. That is not hypothetical: signatures
 * were added to the web app with no folder on the server, so every upload came
 * back "x-folder must match /^(products|logos)$/" — and had the upload been let
 * through alone, the signature would have uploaded and then 404'd on the bill.
 *
 * So every folder is checked from both ends, from one list.
 */
import { describe, expect, it } from 'vitest';
import { FOLDERS, FOLDER_OK, KEY_OK } from '../src/keys.js';

const ORG = 'orgs/3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

describe('the folders a shop may write into', () => {
  it('takes every folder the app uses, at both ends', () => {
    for (const folder of FOLDERS) {
      expect(FOLDER_OK.test(folder)).toBe(true);
      expect(KEY_OK.test(`${ORG}/${folder}/1759100000000_sign.png`)).toBe(true);
    }
  });

  it('includes the three the app actually asks for', () => {
    expect([...FOLDERS]).toEqual(['products', 'logos', 'signatures']);
  });

  it.each(['', 'invoices', 'Products', 'products/../logos', '../products', 'products ', 'web/products'])(
    'refuses %j',
    (folder) => { expect(FOLDER_OK.test(folder)).toBe(false); },
  );
});

describe('the key on the way back out', () => {
  it('refuses a key that climbs out of its org', () => {
    expect(KEY_OK.test(`${ORG}/products/../../other/x.png`)).toBe(false);
    expect(KEY_OK.test('orgs/../products/x.png')).toBe(false);
  });

  it('refuses a folder nobody uploads to', () => {
    expect(KEY_OK.test(`${ORG}/invoices/x.png`)).toBe(false);
  });

  it('refuses a key with no org at all', () => {
    expect(KEY_OK.test('products/x.png')).toBe(false);
    expect(KEY_OK.test('web/signatures/x.png')).toBe(false);
  });

  it('refuses a name with a slash or a space in it', () => {
    expect(KEY_OK.test(`${ORG}/signatures/a/b.png`)).toBe(false);
    expect(KEY_OK.test(`${ORG}/signatures/my sign.png`)).toBe(false);
  });
});
