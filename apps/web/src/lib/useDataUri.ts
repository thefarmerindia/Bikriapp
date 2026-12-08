import { useEffect, useState } from 'react';
import { objectDataUri, type B2Key } from './b2';

/**
 * A B2 object as a `data:` URI, once it arrives.
 *
 * Null until then, and null when there is no key — a bill renders without the
 * signature and gains it a moment later rather than waiting on a bucket, which
 * is the difference between a slow print and a print that never happens.
 */
export function useDataUri(key: B2Key | null | undefined): string | null {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (key === null || key === undefined || key === '') { setUri(null); return; }
    void objectDataUri(key).then((u) => { if (alive) setUri(u); });
    return () => { alive = false; };
  }, [key]);
  return uri;
}
