import { useEffect, useState } from 'react';
import { objectUrl, type B2Key } from '../lib/b2';
import { IconImage } from './Icons';

/**
 * Renders a B2 object as an <img>. Serves cached-from-memory, then IndexedDB,
 * then fetches from B2 — so a fresh session that lost its cache still shows the
 * image, exactly as long as the object key survives in the data model.
 *
 * While loading, or when there is no key, renders a placeholder slot instead of
 * nothing — every image slot has a body, so rows don't shift when the upload
 * lands and empty slots are visible rather than holes.
 *
 * PSB: styling props are passed through; the image is always a cover crop so
 * product cards and the logo frame line up without layout shift.
 */
export function B2Image({
  keyId, alt, style, className,
}: {
  readonly keyId: B2Key | null; readonly alt: string;
  readonly style?: React.CSSProperties; readonly className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    if (keyId === '' || keyId === null) { setSrc(null); return; }
    objectUrl(keyId).then((u) => {
      if (!alive) return;
      url = u;
      setSrc(u);
    });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [keyId]);

  if (src === null) {
    return (
      <div
        className={className}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          color: 'var(--faint)', background: 'var(--surface-alt)',
          border: '1.5px dashed var(--border)', boxSizing: 'border-box',
          ...style,
        }}
      >
        <IconImage />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      style={{ objectFit: 'cover', display: 'block', flexShrink: 0, ...style }}
    />
  );
}