import { format, type Paise } from '@myshop/domain';

/** ₹1,23,456.00 — lakh grouping, never thousands. */
export const money = (p: Paise): string => format(p);
export const amount = (p: Paise): string => format(p, { symbol: false });

/** Splits the paise off so it can be set smaller in the big total. */
export function splitAmount(p: Paise): { whole: string; fraction: string } {
  const text = format(p, { symbol: false });
  const dot = text.lastIndexOf('.');
  return { whole: text.slice(0, dot), fraction: text.slice(dot) };
}
