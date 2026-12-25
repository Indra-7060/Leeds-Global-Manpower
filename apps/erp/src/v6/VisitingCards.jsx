import { useEffect, useRef, useState } from 'react';
import { useV6 } from './store';

/**
 * Change #1 — "Upload Visiting Card" (upload box redesigned: drag & drop, Browse Files / Take Photo, Preview / Replace / Remove) on Sales CRM → Daily Visits. Up to 6 JPG / JPEG / PNG images, taken with the camera or
 * chosen from the gallery / computer, with a preview and Replace / Remove for each. Images are saved in the app's existing
 * private storage when the visit is saved (POST /v6/cards) and shown again when the visit is reopened (GET /v6/cards/:id,
 * read with the signed-in session, so no file link is ever public).
 */
export const CARDS = 'Visiting card files';
export const MAX_CARDS = 6;
const MAX_MB = 10;
const OK_TYPE = /^image\/(jpeg|png)$/;
const OK_NAME = /\.(jpe?g|png)$/i;
const ACCEPT = '.jpg,.jpeg,.png,image/jpeg,image/png';

let seq = 0;
/** Cards already saved on the entry → editor items (their images load from the server). */
export const cardsOf = (row) => (Array.isArray(row?.[CARDS]) ? row[CARDS] : []).map((c) => ({ key: ++seq, id: c.id, name: c.name }));

/** Uploads new images, then returns the entry's card list ({ id, name }) in the order shown. */
export async function saveCards(api, items) {
  const fresh = items.filter((c) => c.file);
  let stored = [];
  if (fresh.length) {
    const fd = new FormData();
    fresh.forEach((c) => fd.append('files', c.file, c.file.name));
    stored = (await api.upload('/v6/cards', fd)).items;
  }
  let i = 0;
  return items.map((c) => (c.file ? stored[i++] : { id: c.id, name: c.name }));
}

/**
 * The same upload box serves two places: visiting cards (images, up to 6) and, on Job Orders, "Upload Agency Documents"
 * (PDF / JPG / PNG, up to 10, saved through /v6/agency-docs with the agency's id).
 */
const KINDS = {
  cards: { title: 'Upload Visiting Card', max: MAX_CARDS, okType: OK_TYPE, okName: OK_NAME, accept: ACCEPT, get: '/v6/cards/', types: `JPG, JPEG or PNG · up to ${MAX_MB} MB per image`, noun: 'image', many: 'visiting cards', bad: 'only JPG, JPEG or PNG images can be uploaded.' },
  agency: { title: 'Upload Agency Documents', max: 10, okType: /^(application\/pdf|image\/(jpeg|png))$/, okName: /\.(pdf|jpe?g|png)$/i, accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png', get: '/v6/agency-docs/', types: `PDF, JPG, JPEG or PNG · up to ${MAX_MB} MB per file`, noun: 'file', many: 'agency documents', bad: 'only PDF, JPG, JPEG or PNG files can be uploaded.' },
  certificate: { title: 'Upload Qualification Certificate', max: 5, okType: /^(application\/pdf|image\/(jpeg|png))$/, okName: /\.(pdf|jpe?g|png)$/i, accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png', get: '/v6/certificates/', types: `PDF, JPG, JPEG or PNG · up to ${MAX_MB} MB per file`, noun: 'file', many: 'certificates', bad: 'only PDF, JPG, JPEG or PNG files can be uploaded.' },
};
const isPdf = (c) => /pdf/.test(c.mime || c.file?.type || '') || /\.pdf$/i.test(c.name || '');

/** Local Requirements: qualification certificates on an entry → editor items, and their upload on save (/v6/certificates). */
export const certificatesOf = (row) => (Array.isArray(row?.['Qualification certificates']) ? row['Qualification certificates'] : []).map((c) => ({ key: ++seq, id: c.id, name: c.name, mime: c.mime }));
export async function saveCertificates(api, items) {
  const fresh = items.filter((c) => c.file);
  let stored = [];
  if (fresh.length) {
    const fd = new FormData();
    fresh.forEach((c) => fd.append('files', c.file, c.file.name));
    stored = (await api.upload('/v6/certificates', fd)).items;
  }
  let i = 0;
  return items.map((c) => { const x = c.file ? stored[i++] : c; return { id: x.id, name: x.name, mime: x.mime }; });
}
/** Agency documents on an entry → editor items (their files load from the server). */
export const agencyDocsOf = (row) => (Array.isArray(row?.['Agency documents']) ? row['Agency documents'] : []).map((c) => ({ key: ++seq, id: c.id, name: c.name, mime: c.mime, agencyId: c.agencyId }));
/** Uploads new agency documents, then returns the list ({ id, name, mime, agencyId }) in the order shown. */
export async function saveAgencyDocs(api, items, agencyId) {
  const fresh = items.filter((c) => c.file);
  let stored = [];
  if (fresh.length) {
    const fd = new FormData();
    fresh.forEach((c) => fd.append('files', c.file, c.file.name));
    stored = (await api.upload('/v6/agency-docs', fd)).items;
  }
  let i = 0;
  return items.map((c) => { const x = c.file ? stored[i++] : c; return { id: x.id, name: x.name, mime: x.mime, agencyId: Number(agencyId) }; });
}

function check(file, k = KINDS.cards) {
  if (!k.okType.test(file.type) && !k.okName.test(file.name)) return `${file.name}: ${k.bad}`;
  if (file.size > MAX_MB * 1024 * 1024) return `${file.name}: the ${k.noun} is larger than ${MAX_MB} MB.`;
  return null;
}

/* Simple line icons (24×24, stroke = currentColor) for the upload box. */
const Icon = ({ d, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const CloudUp = (p) => <Icon {...p} d={<><path d="M16 16l-4-4-4 4" /><path d="M12 12v9" /><path d="M20.4 18.4A5 5 0 0 0 18 9h-1.3A8 8 0 1 0 3 16.3" /></>} />;
const Folder = (p) => <Icon {...p} d={<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />} />;
const Camera = (p) => <Icon {...p} d={<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>} />;
const Eye = (p) => <Icon {...p} d={<><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>} />;
const Swap = (p) => <Icon {...p} d={<><path d="M17 1l4 4-4 4" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><path d="M7 23l-4-4 4-4" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>} />;
const Trash = (p) => <Icon {...p} d={<><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></>} />;

/** Phones and tablets get "Take Photo" (opens the camera); on a computer the same button would only open the file picker. */
const canTakePhoto = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

export function VisitingCards({ items, onChange, readOnly = false, kind = 'cards', busy = false }) {
  const K = KINDS[kind];
  const { api } = useV6();
  const camera = useRef(null), picker = useRef(null), replacer = useRef(null), viewer = useRef(null);
  const [replacing, setReplacing] = useState(null);
  const [urls, setUrls] = useState({}); // item key → preview URL
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState(null); // { url, name }
  const made = useRef({});
  const photo = canTakePhoto();

  // Preview URLs: local files directly, saved cards fetched with the session (blob URL; the token never goes in a link).
  useEffect(() => {
    for (const c of items) {
      if (made.current[c.key]) continue;
      if (c.file) { made.current[c.key] = URL.createObjectURL(c.file); setUrls((u) => ({ ...u, [c.key]: made.current[c.key] })); continue; }
      made.current[c.key] = 'loading';
      api.request('GET', `${K.get}${c.id}`, undefined, { raw: true })
        .then((r) => r.blob())
        .then((b) => { const url = URL.createObjectURL(b); made.current[c.key] = url; setUrls((u) => ({ ...u, [c.key]: url })); })
        .catch(() => { made.current[c.key] = 'error'; setUrls((u) => ({ ...u, [c.key]: 'error' })); });
    }
  }, [items, api]);
  useEffect(() => () => Object.values(made.current).forEach((u) => u.startsWith?.('blob:') && URL.revokeObjectURL(u)), []);
  useEffect(() => { if (preview && viewer.current && !viewer.current.open) viewer.current.showModal(); }, [preview]);

  const add = (list) => {
    const files = [...list];
    if (!files.length) return;
    const bad = files.map((f) => check(f, K)).filter(Boolean);
    if (bad.length) { window.alert(bad.join('\n')); return; }
    const room = K.max - items.length;
    if (files.length > room) window.alert(`Up to ${K.max} ${K.many} can be uploaded. ${room > 0 ? `Only the first ${room} ${K.noun}(s) were added.` : ''}`);
    if (room > 0) onChange([...items, ...files.slice(0, room).map((file) => ({ key: ++seq, file, name: file.name }))]);
  };
  const replace = (file) => {
    const bad = check(file, K);
    if (bad) { window.alert(bad); return; }
    onChange(items.map((c) => (c.key === replacing ? { key: ++seq, file, name: file.name } : c)));
  };
  const full = items.length >= K.max;

  // Drag & drop on the whole box (desktop).
  const drag = {
    onDragEnter: (e) => { e.preventDefault(); if (!full) setDragging(true); },
    onDragOver: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = full ? 'none' : 'copy'; },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop: (e) => {
      e.preventDefault(); setDragging(false);
      if (full) { window.alert(`Up to ${K.max} ${K.many} can be uploaded.`); return; }
      add(e.dataTransfer.files);
    },
  };

  return (
    <div className="v6-cards" style={{ gridColumn: '1/-1' }}>
      {!readOnly && <div className={`vc-drop${dragging ? ' vc-over' : ''}${full ? ' vc-full' : ''}`} {...drag}>
        <div className="vc-icon"><CloudUp size={30} /></div>
        <div className="vc-title">{K.title}</div>
        <div className="vc-sub">{busy ? 'Uploading…' : dragging ? `Drop the ${K.noun} here` : full ? `Maximum of ${K.max} ${K.noun}s reached — remove one to add another` : `Drag & drop or select ${K.noun === 'image' ? 'an image' : 'files'}`}</div>
        <div className="vc-actions">
          <button type="button" className="primary vc-btn" disabled={full} onClick={() => picker.current.click()}><Folder /> Browse Files</button>
          {photo && <button type="button" className="vc-btn vc-secondary" disabled={full} onClick={() => camera.current.click()}><Camera /> Take Photo</button>}
        </div>
        <div className="vc-meta">
          <span>{K.types}</span>
          <span className={`vc-count${items.length ? ' vc-has' : ''}`}>{items.length}/{K.max}</span>
        </div>
      </div>}
      {readOnly && <small style={{ color: '#65778b' }}>{kind === 'cards' ? 'Visiting cards' : kind === 'certificate' ? 'Qualification certificates' : 'Agency documents'} ({items.length})</small>}
      <input ref={camera} type="file" accept="image/jpeg,image/png" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <input ref={picker} type="file" accept={K.accept} multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <input ref={replacer} type="file" accept={K.accept} hidden onChange={(e) => { if (e.target.files[0]) replace(e.target.files[0]); e.target.value = ''; }} />
      {items.length > 0 && (
        <div className="vc-grid">
          {items.map((c) => {
            const url = urls[c.key];
            const ready = url && url !== 'error' && url !== 'loading';
            return (
              <figure key={c.key} className="vc-thumb">
                <button type="button" className="vc-img" disabled={!ready} title="Preview" onClick={() => setPreview({ url, name: c.name, pdf: isPdf(c) })}>
                  {ready ? (isPdf(c) ? <span className="vc-pdf">PDF</span> : <img src={url} alt={c.name} />) : <small>{url === 'error' ? 'File not available' : 'Loading…'}</small>}
                </button>
                <figcaption title={c.name}>{c.name}{kind === 'agency' && <small className={`vc-status${c.file ? ' vc-pending' : ''}`}>{c.file ? (busy ? 'Uploading…' : 'Ready — uploads on save') : 'Uploaded'}</small>}</figcaption>
                <div className="vc-tools" style={readOnly ? { gridTemplateColumns: '1fr' } : undefined}>
                  <button type="button" title="Preview" aria-label={`Preview ${c.name}`} disabled={!ready} onClick={() => setPreview({ url, name: c.name, pdf: isPdf(c) })}><Eye size={15} /><span>Preview</span></button>
                  {!readOnly && <><button type="button" title="Replace" aria-label={`Replace ${c.name}`} onClick={() => { setReplacing(c.key); replacer.current.click(); }}><Swap size={15} /><span>Replace</span></button>
                  <button type="button" title="Remove" aria-label={`Remove ${c.name}`} className="vc-del" onClick={() => onChange(items.filter((x) => x.key !== c.key))}><Trash size={15} /><span>Remove</span></button></>}
                </div>
              </figure>
            );
          })}
        </div>
      )}
      {preview && (
        <dialog ref={viewer} className="vc-viewer" onCancel={(e) => e.stopPropagation()} onClose={(e) => { e.stopPropagation(); setPreview(null); }} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) e.currentTarget.close(); }}>
          <div className="vc-viewer-head"><span title={preview.name}>{preview.name}</span><button type="button" onClick={() => viewer.current.close()}>Close</button></div>
          {preview.pdf ? <iframe title={preview.name} src={preview.url} className="jod-pdf" /> : <img src={preview.url} alt={preview.name} />}
        </dialog>
      )}
    </div>
  );
}
