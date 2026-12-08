import type { MoneyAccount } from '../state/money';

/**
 * Drawer or bank. Two buttons, not a dropdown: it is chosen on almost every
 * money entry, and one tap is the difference between it being recorded and not.
 */
export function AccountPicker({ value, onChange, size = 'sm' }: {
  readonly value: MoneyAccount;
  readonly onChange: (a: MoneyAccount) => void;
  readonly size?: 'sm' | 'md';
}) {
  const h = size === 'sm' ? 'var(--h-sm)' : 36;
  return (
    <div role="radiogroup" aria-label="Paid from" style={{
      display: 'inline-flex', flexShrink: 0, border: '1px solid var(--border)', borderRadius: 'var(--r-ctl)',
      overflow: 'hidden', background: 'var(--surface)',
    }}>
      {(['CASH', 'BANK'] as const).map((a) => (
        <button
          key={a}
          role="radio"
          aria-checked={value === a}
          onClick={() => onChange(a)}
          style={{
            height: h, padding: '0 11px', fontSize: 12, fontWeight: 600,
            background: value === a ? 'var(--text)' : 'transparent',
            color: value === a ? 'var(--surface)' : 'var(--muted)',
          }}
        >
          {a === 'CASH' ? 'Cash' : 'Bank / UPI'}
        </button>
      ))}
    </div>
  );
}
