/**
 * The calendar day a shop is billed in.
 *
 * Plan limits are per DAY, and which invoices share a day matters to a shop that
 * bills at 1am after Diwali. A day must not slice at the UTC boundary, because
 * that is not a boundary any shop here experiences; it is Asia/Kolkata midnight.
 *
 * Formatting through Intl rather than a fixed UTC+5:30 offset keeps DST-free but
 * still explicit: the do-not-hardcode-tax-rule ("never invent a computation for
 * something the runtime already knows") applies to time zones too.
 */

const DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric', month: '2-digit', day: '2-digit',
});

/**
 * `YYYY-MM-DD` in Asia/Kolkata for an ISO instant. Two invoices fall in the same
 * billing day iff this matches.
 *
 * en-CA formats dates as YYYY-MM-DD, which is exactly the key shape we want and
 * keeps ordering correct.
 */
export function billingDayOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return DAY_FORMATTER.format(d);
}

/** The billing day of right now — the day an invoice created this instant counts to. */
export function todayBillingDay(): string {
  return billingDayOf(new Date().toISOString());
}

/**
 * How many invoices fall on one billing day. Consumes only the two fields a
 * document must carry for this to work (`eventTime`), so it can be run on the
 * server over a stored shop document without importing the client's state types.
 */
export function countInvoicesOnDay(
  invoices: readonly { eventTime?: string | undefined }[],
  day: string,
): number {
  let n = 0;
  for (const inv of invoices) {
    if (inv.eventTime !== undefined && billingDayOf(inv.eventTime) === day) n += 1;
  }
  return n;
}