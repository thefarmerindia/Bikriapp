import { afterEach, describe, expect, it } from 'vitest';
import { otpChannelFromEnv } from '../src/email.js';

/**
 * The dev channel does not merely skip sending — it returns the sign-in code in
 * the response (see `otp.ts`). A production box that booted without
 * AUTH_OTP_CHANNEL set would hand a valid code for any address to anyone who
 * asked: not a degraded mode, a complete authentication bypass.
 *
 * These tests exist because the default WAS `dev`, silently, with no NODE_ENV
 * guard anywhere in the API — found while preparing to deploy.
 */
const SMTP_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
const saved = { ...process.env };

function env(patch: Record<string, string | undefined>): void {
  for (const key of ['NODE_ENV', 'AUTH_OTP_CHANNEL', ...SMTP_KEYS]) delete process.env[key];
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) process.env[key] = value;
  }
}

afterEach(() => { process.env = { ...saved }; });

describe('otpChannelFromEnv in production', () => {
  it('refuses to boot when the channel is not stated', () => {
    env({ NODE_ENV: 'production' });
    expect(() => otpChannelFromEnv()).toThrow(/AUTH_OTP_CHANNEL is not set/);
  });

  it('refuses the dev channel even when it is asked for explicitly', () => {
    env({ NODE_ENV: 'production', AUTH_OTP_CHANNEL: 'dev' });
    expect(() => otpChannelFromEnv()).toThrow(/cannot run with NODE_ENV=production/);
  });

  it('still refuses smtp with no credentials, rather than sending nowhere', () => {
    env({ NODE_ENV: 'production', AUTH_OTP_CHANNEL: 'smtp' });
    expect(() => otpChannelFromEnv()).toThrow(/SMTP_HOST is not set/);
  });

  it('accepts smtp once every secret is present', () => {
    env({
      NODE_ENV: 'production', AUTH_OTP_CHANNEL: 'smtp',
      SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465',
      SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'MyShop <no-reply@example.com>',
    });
    expect(otpChannelFromEnv()).toBe('smtp');
  });
});

describe('otpChannelFromEnv outside production', () => {
  it('refuses to boot when the channel is not named — there is no default', () => {
    // Deliberately no default anywhere: the production check leans on NODE_ENV,
    // and a deploy that forgets NODE_ENV would leave that check inert.
    env({ NODE_ENV: 'development' });
    expect(() => otpChannelFromEnv()).toThrow(/AUTH_OTP_CHANNEL is not set/);
  });

  it('accepts dev when a developer asks for it by name', () => {
    env({ NODE_ENV: 'development', AUTH_OTP_CHANNEL: 'dev' });
    expect(otpChannelFromEnv()).toBe('dev');
  });

  it('rejects a channel it does not know, in any environment', () => {
    env({ NODE_ENV: 'development', AUTH_OTP_CHANNEL: 'carrier-pigeon' });
    expect(() => otpChannelFromEnv()).toThrow(/must be "dev" or "smtp"/);
  });
});
