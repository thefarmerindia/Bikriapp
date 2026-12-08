/**
 * Where a sign-in code physically goes. A seam, not a provider: the OTP logic in
 * `otp.ts` has no idea whether a code reached an inbox, a WhatsApp thread, or a
 * console — that is this file's job, chosen once at boot.
 *
 * `AUTH_OTP_CHANNEL` declares the mode, so a missing SMTP secret is a startup
 * crash, never a silent fallback (CLAUDE.md). `dev` prints the code to the server
 * console and hands it back in the response — a deliberate local-only fallback
 * with no mailbox. `smtp` really delivers through nodemailer; development runs
 * against Resend's free tier via their SMTP relay (see `docs/STUBS.md`).
 */
import { createTransport } from 'nodemailer';

export type OtpChannel = 'dev' | 'smtp';

export function otpChannelFromEnv(): OtpChannel {
  const raw = process.env['AUTH_OTP_CHANNEL'];
  const production = process.env['NODE_ENV'] === 'production';

  /*
   * In production the channel must be stated out loud.
   *
   * `dev` does not merely skip sending — it returns the sign-in code IN THE
   * RESPONSE (see otp.ts). A production box that booted with this variable unset
   * would hand a valid code for any address to anyone who asked for one: not a
   * degraded mode, a complete authentication bypass.
   *
   * Defaulting to `dev` was therefore exactly the "silent default" CLAUDE.md
   * forbids. Missing config is a startup crash instead, and `dev` is refused
   * outright in production even when it is asked for explicitly.
   */
  if (production && raw === undefined) {
    throw new Error(
      'AUTH_OTP_CHANNEL is not set and NODE_ENV=production. Set AUTH_OTP_CHANNEL=smtp ' +
      '(the dev channel returns sign-in codes to the caller and must never run in production).',
    );
  }
  if (production && raw?.toLowerCase() === 'dev') {
    throw new Error(
      'AUTH_OTP_CHANNEL=dev cannot run with NODE_ENV=production: the dev channel ' +
      'returns every sign-in code to the caller.',
    );
  }

  /*
   * No default, in ANY environment.
   *
   * The production check above leans on NODE_ENV, and a deploy that forgets to
   * set NODE_ENV is at least as likely as one that forgets the channel — which
   * would leave the guard inert and the bypass live. Requiring the channel to be
   * named out loud removes the dependence on guessing the environment at all.
   *
   * The cost is one line in a developer's .env. That is the right trade against
   * a silent authentication bypass.
   */
  if (raw === undefined) {
    throw new Error(
      'AUTH_OTP_CHANNEL is not set. Use "smtp" to really send sign-in codes, or ' +
      '"dev" to print them to this console (local development only).',
    );
  }

  const channel = raw.toLowerCase() as OtpChannel;
  if (channel !== 'dev' && channel !== 'smtp') {
    throw new Error(`AUTH_OTP_CHANNEL must be "dev" or "smtp", got "${raw}".`);
  }
  if (channel === 'smtp') {
    for (const key of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']) {
      if (!process.env[key]) throw new Error(`AUTH_OTP_CHANNEL=smtp but ${key} is not set.`);
    }
  }
  return channel;
}

/**
 * The function the OTP server calls for every code. `dev` prints to the console;
 * `smtp` really sends it. Resend's relay is port 465 (implicit TLS), so the
 * transport switches `secure` on that port while plain/STARTTLS relays keep
 * sending cleartext-first.
 */
export function buildDeliver(channel: OtpChannel): (email: string, code: string) => Promise<void> {
  if (channel === 'dev') {
    return async (email, code) => {
      console.log(`[otp:dev] sign-in code for ${email}: ${code}`);
    };
  }

  const host = process.env['SMTP_HOST'] as string;
  const port = Number(process.env['SMTP_PORT']);
  const from = process.env['SMTP_FROM'] as string;
  const auth = { user: process.env['SMTP_USER'] as string, pass: process.env['SMTP_PASS'] as string };
  // Created once at boot, reused for every send. The seam stays synchronous to
  // the outside world, which keeps the OTP code simple.
  const transport = createTransport({ host, port, secure: port === 465, auth });

  return async (email, code) => {
    await transport.sendMail({
      from,
      to: email,
      subject: 'Your MyShop sign-in code',
      text: `Your MyShop sign-in code is ${code}. It expires in 5 minutes.`,
    });
  };
}