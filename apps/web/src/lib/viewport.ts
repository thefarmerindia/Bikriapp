import { useEffect, useState } from 'react';

/**
 * Where the desktop layout stops fitting.
 *
 * Billing alone spends 832px on its two side panels before the product grid
 * gets a pixel, and Manage pairs a list with a 400px editor. Below this width
 * those layouts do not shrink, they overflow — so the screens change shape
 * instead.
 *
 * 820px, not 768: a landscape phone and a small window are the same problem,
 * and a tablet held upright (768) is better served by the phone layout than by
 * a desktop one squeezed to nothing.
 */
export const NARROW = '(max-width: 820px)';

/**
 * Is this a phone-shaped window?
 *
 * One source of truth, read by whole screens rather than by each panel: two
 * panels measuring themselves separately is how a layout ends up half in one
 * shape and half in the other.
 *
 * Answers false where `matchMedia` is missing — a test renderer, an old
 * WebView — because the desktop layout is the one that works everywhere, just
 * not comfortably.
 */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matches(NARROW));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW);
    const onChange = () => setNarrow(mq.matches);
    onChange();
    // `addListener` is the deprecated name; Safari before 14 has only that one,
    // and a shop's second-hand iPad is exactly that Safari.
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  return narrow;
}

function matches(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}
