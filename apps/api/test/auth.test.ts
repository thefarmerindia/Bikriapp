import { describe, expect, it } from 'vitest';
import {
  OTP_DIGITS, hashCode, maskEmail, normaliseEmail, otpCode, verifyPassword,
} from '../src/auth.js';

describe('normaliseEmail', () => {
  it('trims and lowercases so one account, not three', () => {
    expect(normaliseEmail('  Anil.Sharma@GMail.COM ')).toBe('anil.sharma@gmail.com');
  });

  it('rejects shapes that cannot be an address', () => {
    for (const bad of ['', 'a@b', '@gmail.com', 'anil', 'anil@', 'a b@c.com', 'a@b.']) {
      expect(normaliseEmail(bad)).toBeNull();
    }
  });

  it('caps at the RFC-valid length', () => {
    expect(normaliseEmail(`${'a'.repeat(250)}@x.io`)).toBeNull();
    expect(normaliseEmail(`${'a'.repeat(244)}@x.io`)).toMatch(/@x\.io$/);
  });
});

describe('otpCode', () => {
  it('is OTP_DIGITS decimal digits', () => {
    for (let i = 0; i < 200; i += 1) {
      const c = otpCode();
      expect(c).toMatch(new RegExp(`^[0-9]{${OTP_DIGITS}}$`));
    }
  });

  it('spans all nine leading digits (codes are 100000–999999, no leading zero)', () => {
    const firsts = new Set<string>();
    for (let i = 0; i < 50_000; i += 1) firsts.add(otpCode()[0]!);
    expect(firsts.size).toBe(9);
  });
});

describe('code hashing', () => {
  it('round-trips the right code and rejects a wrong one', async () => {
    const stored = await hashCode('481516');
    await expect(verifyPassword('481516', stored)).resolves.toBe(true);
    await expect(verifyPassword('481517', stored)).resolves.toBe(false);
  });

  it('every code hashes to a different salt', async () => {
    const a = await hashCode('000000');
    const b = await hashCode('000000');
    expect(a).not.toBe(b);
  });
});

describe('maskEmail', () => {
  it('shows the first letter of the inbox and the whole domain — enough to say which inbox', () => {
    expect(maskEmail('anil.sharma@gmail.com')).toBe('a***@gmail.com');
  });
});