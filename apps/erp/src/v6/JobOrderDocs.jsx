import { useEffect, useRef, useState } from 'react';
import { useV6 } from './store';

/**
 * Job Orders → "Upload Documents": four optional documents of an order (Computer Card, Sponsor ID, Visa Approval Copy, CR).
 * Each file is uploaded on its own to the app's private storage (POST /v6/job-order-docs, PDF / JPG / JPEG / PNG checked by
 * the server) and kept on the order's entries as { id, name, mime } under "Job order files". Files open only through
 * GET /v6/job-order-docs/:id with the signed-in session (never a public link).
 */
export const JO_DOCS = 'Job order files';
export const JO_DOC_TYPES = ['Computer Card', 'Sponsor ID', 'Visa Approval Copy', 'CR (Commercial Registration)'];
const MAX_MB = 10;
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const OK = (f) => /^(application\/pdf|image\/(jpeg|png))$/.test(f.type) || /\.(pdf|jpe?g|png)$/i.test(f.name);

/** The saved documents of an entry (only the four types, only stored files). */
export const docsOf = (row) => {
  const d = row?.[JO_DOCS] ?? {};
  return Object.fromEntries(JO_DOC_TYPES.filter((t) => d[t]?.id).map((t) => [t, { id: d[t].id, name: d[t].name, mime: d[t].mime }]));
};

const Icon = ({ d }) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const UploadIcon = () => <Icon d={<><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5" /><path d="M12 3v12" /></>} />;
const CameraIcon = () => <Icon d={<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>} />;
const FileIcon = () => <Icon d={<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></>} />;
const canTakePhoto = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/** value: { [type]: { id, name, mime } }; onChange(next) after each upload / removal; onBusy(bool) while uploading. */
/** types / endpoint / owner: the same section serves Local Requirements (five documents, /v6/requirement-docs). */
export function JobOrderDocs({ value, onChange, onBusy, readOnly = false, types = JO_DOC_TYPES, endpoint = '/v6/job-order-docs', owner = 'job order' }) {
  const { api } = useV6();
  const [state, setState] = useState({}); // type → { busy, error }
  const [view, setView] = useState(null); // { name, url, pdf }
  const pick = useRef(null), camera = useRef(null), target = useRef(null), viewer = useRef(null);
  const busy = Object.values(state).some((s) => s.busy);
  useEffect(() => { onBusy?.(busy); }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (view && viewer.current && !viewer.current.open) viewer.current.showModal(); }, [view]);
  useEffect(() => () => { if (view?.url) URL.revokeObjectURL(view.url); }, [view]);

  const choose = (type, photo) => { target.current = type; (photo ? camera : pick).current.click(); };
  const uploadFile = async (type, file) => {
    if (!OK(file)) { setState((s) => ({ ...s, [type]: { error: 'Only PDF, JPG, JPEG or PNG files can be uploaded.' } })); return; }
    if (file.size > MAX_MB * 1024 * 1024) { setState((s) => ({ ...s, [type]: { error: `The file is larger than ${MAX_MB} MB.` } })); return; }
    setState((s) => ({ ...s, [type]: { busy: true, name: file.name } }));
    try {
      const fd = new FormData();
      fd.append('type', type);
      fd.append('file', file, file.name);
      const saved = await api.upload(endpoint, fd);
      onChange({ ...value, [type]: { id: saved.id, name: saved.name, mime: saved.mime } });
      setState((s) => ({ ...s, [type]: { fresh: true } }));
    } catch (e) { setState((s) => ({ ...s, [type]: { error: e.message } })); }
  };
  const onFile = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && target.current) uploadFile(target.current, f); };
  const remove = (type) => {
    if (!window.confirm(`Remove the ${type} document from this ${owner}?`)) return;
    const next = { ...value }; delete next[type];
    onChange(next);
    setState((s) => ({ ...s, [type]: {} }));
  };
  const open = async (doc) => {
    try {
      const r = await api.request('GET', `${endpoint}/${doc.id}`, undefined, { raw: true });
      const blob = await r.blob();
      setView({ name: doc.name, url: URL.createObjectURL(blob), pdf: blob.type === 'application/pdf' || /\.pdf$/i.test(doc.name) });
    } catch (e) { window.alert(e.message); }
  };

  return (
    <div className="jod">
      <div className="jod-head"><b>Upload Documents</b><small>PDF, JPG, JPEG or PNG · up to {MAX_MB} MB each · optional</small></div>
      <div className="jod-list">
        {types.map((type) => {
          const doc = value?.[type], st = state[type] ?? {};
          const status = st.busy ? <span className="jod-st jod-busy">Uploading…</span>
            : st.error ? <span className="jod-st jod-err">{st.error}</span>
              : doc ? <span className="jod-st jod-ok">{st.fresh ? 'Uploaded — saved with the record' : 'Uploaded'}</span>
                : <span className="jod-st">Not uploaded</span>;
          return (
            <div key={type} className="jod-row">
              <div className="jod-title"><FileIcon /><span>{type}</span></div>
              <div className="jod-file">{doc && <span className="jod-name" title={doc.name}>{doc.name}</span>}{status}</div>
              <div className="jod-actions">
                {doc && <button type="button" onClick={() => open(doc)}>View</button>}
                {!readOnly && (doc
                  ? <><button type="button" disabled={st.busy} onClick={() => choose(type)}>Replace</button><button type="button" className="danger" disabled={st.busy} onClick={() => remove(type)}>Remove</button></>
                  : <><button type="button" className="primary" disabled={st.busy} onClick={() => choose(type)}><UploadIcon /> Upload File</button>
                    {canTakePhoto() && <button type="button" disabled={st.busy} onClick={() => choose(type, true)}><CameraIcon /> Take Photo</button>}</>)}
              </div>
            </div>
          );
        })}
      </div>
      <input ref={pick} type="file" accept={ACCEPT} hidden onChange={onFile} />
      <input ref={camera} type="file" accept="image/jpeg,image/png" capture="environment" hidden onChange={onFile} />
      {view && (
        <dialog ref={viewer} className="vc-viewer" onCancel={(e) => e.stopPropagation()} onClose={(e) => { e.stopPropagation(); setView(null); }} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) e.currentTarget.close(); }}>
          <div className="vc-viewer-head"><span title={view.name}>{view.name}</span><a href={view.url} target="_blank" rel="noopener noreferrer">Open in new tab</a><button type="button" onClick={() => viewer.current.close()}>Close</button></div>
          {view.pdf ? <iframe title={view.name} src={view.url} className="jod-pdf" /> : <img src={view.url} alt={view.name} />}
        </dialog>
      )}
    </div>
  );
}
