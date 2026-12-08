/**
 * Invoice numbering.
 *
 * Rule 46(b) of the CGST Rules requires a serial number of at most sixteen
 * characters, consecutive and unique for a financial year, in one or MULTIPLE
 * series. The multiple-series allowance is what lets an offline device own its own
 * series and bill without contacting the server (ADR-005).
 *
 * ASSUMPTION A-003: that reading of Rule 46(b) is corroborated by six independent
 * secondary sources but has NOT been confirmed against a government source — CBIC's
 * rules site fails TLS certificate verification. See docs/RESEARCH/005. The scheme
 * below must not ship until that is closed.
 */

export const MAX_LENGTH = 16;
export const SEQ_DIGITS = 5;
export const MAX_SEQ = 10 ** SEQ_DIGITS - 1;

/** Rule 46(b) permits alphanumerics plus hyphen and slash, and nothing else. */
const ALLOWED = /^[A-Za-z0-9/-]+$/;

export interface SeriesConfig {
  /** Tenant prefix, 1-3 characters. */
  readonly prefix: string;
  /**
   * The till's code, 1-3 characters: the store's counter code, plus the device
   * letter when devices bill on their own series (SHR1A, SHR1B). This is what
   * keeps two devices apart — two phones on one store's counter code used to
   * issue the same number. The 16-character total is the real limit, not this.
   */
  readonly deviceCode: string;
  /** Financial year in the form '2627' for FY 2026-27. */
  readonly finYear: string;
}

/** India's financial year runs 1 April to 31 March. Numbering resets here. */
export function finYearOf(date: Date): string {
  const year = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 3 ? year : year - 1;
  return `${String(startYear).slice(-2)}${String(startYear + 1).slice(-2)}`;
}

export function validateSeries(config: SeriesConfig): readonly string[] {
  const problems: string[] = [];
  if (config.prefix.length < 1 || config.prefix.length > 3) {
    problems.push('prefix must be 1-3 characters');
  }
  if (config.deviceCode.length < 1 || config.deviceCode.length > 3) {
    problems.push('device code must be 1-3 characters');
  }
  if (!/^\d{4}$/.test(config.finYear)) {
    problems.push("financial year must be four digits, e.g. '2627'");
  }
  for (const [name, value] of [
    ['prefix', config.prefix],
    ['device code', config.deviceCode],
  ] as const) {
    if (value.length > 0 && !ALLOWED.test(value)) {
      problems.push(`${name} may only contain letters, digits, '-' and '/'`);
    }
  }
  const length = config.prefix.length + config.deviceCode.length + 1 + 4 + 1 + SEQ_DIGITS;
  if (length > MAX_LENGTH) {
    problems.push(
      `series would produce ${length}-character numbers, over the ${MAX_LENGTH} allowed by Rule 46(b)`,
    );
  }
  return problems;
}

/** `APX2/2627/00123` — prefix, device, financial year, zero-padded sequence. */
export function formatInvoiceNumber(config: SeriesConfig, seq: number): string {
  const problems = validateSeries(config);
  if (problems.length > 0) {
    throw new RangeError(`invalid invoice series: ${problems.join('; ')}`);
  }
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) {
    throw new RangeError(`sequence must be a whole number between 1 and ${MAX_SEQ}, got ${seq}`);
  }
  const padded = String(seq).padStart(SEQ_DIGITS, '0');
  return `${config.prefix}${config.deviceCode}/${config.finYear}/${padded}`;
}

/** Structural check only. It cannot tell you a number is unique or consecutive. */
export function isRule46Compliant(invoiceNumber: string): boolean {
  return (
    invoiceNumber.length > 0 &&
    invoiceNumber.length <= MAX_LENGTH &&
    ALLOWED.test(invoiceNumber)
  );
}

/**
 * Device letters, in the order they are handed out. I and O are left out: on a
 * printed bill SHR1I reads as SHR11 and SHR1O as SHR10, and a customer quoting
 * a number back must not be able to name a different bill.
 */
export const DEVICE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ' as const;

/**
 * The first letter no other device on this store holds, or null when all 24
 * are taken. Letters are never reused by a different device, because a reused
 * letter would restart a series that already issued numbers.
 */
export function nextDeviceLetter(taken: readonly string[]): string | null {
  for (const letter of DEVICE_LETTERS) if (!taken.includes(letter)) return letter;
  return null;
}
