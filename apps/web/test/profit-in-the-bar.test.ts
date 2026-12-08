/**
 * The P&L chart draws the profit inside the revenue.
 *
 * A busy day and a good day are not the same day, and two charts side by side
 * made a shopkeeper compare heights across a gap to tell them apart. One bar
 * answers it: the column is what the day earned, the orange at its foot is what
 * the shop kept. What has to hold is that the orange is never taller than the
 * bar, never drawn when the day lost money, and never appears without saying
 * what it is.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ColumnChart } from '../src/components/Charts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const SPLIT = { part: 'Profit', rest: 'Cost of goods' };
const days = [
  { key: 'a', label: '01', value: 100000n, part: 25000n },
  { key: 'b', label: '02', value: 40000n, part: 20000n },
  { key: 'c', label: '03', value: 60000n, part: -5000n },
];

const draw = (props: Record<string, unknown>) =>
  act(() => { root.render(createElement(ColumnChart as never, props)); });

const text = () => host.textContent ?? '';
const orange = () => [...host.querySelectorAll('div')]
  .filter((d) => (d as HTMLElement).style.background === 'var(--chart-profit)') as HTMLElement[];

describe('a column with its profit inside it', () => {
  it('gives the profit its share of the bar, not of the chart', () => {
    draw({ data: days, split: SPLIT });
    const bars = orange();
    // Two days made money; the third lost and gets no orange at all.
    expect(bars).toHaveLength(2);
    // A quarter of the first day's revenue, half of the second — measured
    // against each bar's own height, which is what "part of this day" means.
    expect(bars[0]!.style.height).toBe('25%');
    expect(bars[1]!.style.height).toBe('50%');
  });

  it('draws nothing orange on a day that lost money', () => {
    draw({ data: [days[2]], split: SPLIT });
    expect(orange()).toHaveLength(0);
  });

  it('says what the two colours are', () => {
    draw({ data: days, split: SPLIT });
    expect(text()).toContain('Profit');
    expect(text()).toContain('Cost of goods');
  });

  it('is one plain column, with no legend, when nothing is split', () => {
    draw({ data: days.map(({ key, label, value }) => ({ key, label, value })) });
    expect(orange()).toHaveLength(0);
    expect(text()).not.toContain('Cost of goods');
  });

  it('ignores a part it was given but not asked to name', () => {
    // No `split` means no second series: a bar cut in two with nothing to say
    // what the pieces are would be worse than one bar.
    draw({ data: days });
    expect(orange()).toHaveLength(0);
  });

  it('reads out the day, its revenue and what was kept', () => {
    draw({ data: days, split: SPLIT });
    const column = [...host.querySelectorAll('div')]
      .filter((d) => (d as HTMLElement).style.justifyContent === 'flex-end')[1]!;
    act(() => { column.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(text()).toContain('₹400.00');
    expect(text()).toContain('₹200.00 profit');
    expect(text()).toContain('50.0%');
  });

  it('says a loss in words, since it cannot say it in orange', () => {
    draw({ data: [days[2]], split: SPLIT });
    const column = [...host.querySelectorAll('div')]
      .filter((d) => (d as HTMLElement).style.justifyContent === 'flex-end')[0]!;
    act(() => { column.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    expect(text()).toContain('₹50.00 lost');
  });
});
