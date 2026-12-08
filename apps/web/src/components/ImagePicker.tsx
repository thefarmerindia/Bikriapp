import { useRef, useState } from 'react';
import { uploadToB2, type B2Key } from '../lib/b2';
import { B2Image } from './B2Image';
import { IconPlus, IconTrash } from './Icons';

/**
 * Click-to-upload image field used by both item cards and the shop logo.
 * Selecting a file PUTs it straight to B2 and reports the object key back; the
 * enclosing form saves that key into the item/settings record. The B2 key is
 * the source of truth — it survives session resets, and the image re-fetches
 * from B2 whenever the local cache is empty.
 *
 * Until the upload lands, a local preview shows what was chosen.
 */
export function ImagePicker({
  label, value, onPicked, onClear, shape = 'square',
}: {
  readonly label: string;
  readonly value: B2Key | null;
  readonly onPicked: (key: B2Key) => void;
  readonly onClear: () => void;
  readonly shape?: 'square' | 'wide';
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  /**
   * Which folder in the bucket. Signatures are kept apart from product photos
   * because they are a different kind of thing to hold: one is a picture of a
   * packet, the other is a person's name in their own hand.
   */
  const usedFor = () => {
    const l = label.toLowerCase();
    if (l.includes('logo')) return 'web/logos';
    if (l.includes('signature')) return 'web/signatures';
    return 'web/products';
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    // Preview immediately, upload in the background — the shop shouldn't wait
    // on a slow bucket before it sees what it picked.
    setPreview(URL.createObjectURL(f));
    try {
      const key = await uploadToB2(f, usedFor());
      setBusy(true);
      onPicked(key);
      setPreview(null);
    } catch (e) {
      setPreview(null);
      setErr(e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flexGrow: 1, minWidth: 0 }}>
      <span style={{ fontSize: 11, color: 'var(--faint)', fontWeight: 500, letterSpacing: '0.03em' }}>{label}</span>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <div
          onClick={() => fileRef.current?.click()}
          style={{
            width: shape === 'wide' ? 130 : 72, height: shape === 'wide' ? 60 : 72,
            borderRadius: 'var(--r-ctl)', border: `1.5px dashed ${value || preview ? 'var(--border)' : 'var(--brand)'}`,
            background: 'var(--surface-alt)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 10.5, color: 'var(--faint)', textAlign: 'center', cursor: 'pointer', overflow: 'hidden', flexShrink: 0,
          }}
        >
          {preview !== null ? (
            <img src={preview} alt="preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : value !== null ? (
            <B2Image keyId={value} alt={label} style={{ width: '100%', height: '100%' }} />
          ) : (
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
              <IconPlus />
              <span>{busy ? 'Uploading…' : 'Image'}</span>
            </span>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <button type="button" onClick={() => fileRef.current?.click()} style={{
            height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', background: 'var(--brand)', color: '#fff',
            fontSize: 12, fontWeight: 600, padding: '0 12px',
          }}>
            Choose
          </button>
          {(value !== null || preview !== null) && (
            <button type="button" onClick={() => { setPreview(null); onClear(); }} style={{
              height: 'var(--h-sm)', borderRadius: 'var(--r-ctl)', border: '1px solid var(--border)',
              color: 'var(--danger)', fontSize: 12, padding: '0 12px', display: 'flex', alignItems: 'center', gap: 5,
            }}>
              <IconTrash /> Remove
            </button>
          )}
          <span style={{ fontSize: 10, color: 'var(--faint)' }}>PNG, JPG, WebP · stored on Backblaze B2</span>
        </div>
      </div>
      {err && <span style={{ fontSize: 11, color: 'var(--danger)' }}>{err}</span>}
      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }}
        onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}