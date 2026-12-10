import { useState } from 'react';
import { Button, ErrorBox, Modal, Textarea } from './ui';
import { fmtDateTime } from './format';

/** Archive confirmation (admin only): a reason is required; open work linked to the record is listed if the server refuses. */
export function ArchiveDialog({ kind, name, onArchive, onClose }) {
  const [reason, setReason] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!window.confirm(`Archive ${kind} “${name}”? It will be hidden from lists and cannot receive new work until restored. Nothing linked to it is deleted.`)) return;
    setBusy(true); setErr(null);
    try { await onArchive(reason.trim()); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const blockers = err?.details?.blockers;
  return (
    <Modal open onClose={onClose} title={`Archive ${kind}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={go}>Archive</Button></>}>
      <p className="mb-3 text-sm">Archiving <b>{name}</b> hides it from lists and search and stops new work being added. All linked records (history, documents, finance) are kept and remain visible.</p>
      <Textarea label="Reason" required maxLength={190} value={reason} onChange={(e) => setReason(e.target.value)} error={err?.fields?.reason} />
      <div className="mt-3">{blockers?.length ? <div role="alert" className="rounded-xl border border-bad/20 bg-bad-l px-4 py-3 text-sm text-bad"><b>Cannot archive yet:</b><ul className="ml-4 list-disc">{blockers.map((b) => <li key={b}>{b}</li>)}</ul></div> : <ErrorBox error={err} />}</div>
    </Modal>
  );
}
/** Banner shown on an archived record, with Restore for administrators. */
export function ArchivedBanner({ record, canRestore, onRestore }) {
  const [busy, setBusy] = useState(false);
  if (!record?.archivedAt) return null;
  const restore = async () => { if (!window.confirm(`Restore “${record.name}” from the archive?`)) return; setBusy(true); try { await onRestore(); } finally { setBusy(false); } };
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/30 bg-warn-l px-4 py-3 text-sm">
      <span><b>Archived</b> {fmtDateTime(record.archivedAt)}{record.archivedBy && ` by ${record.archivedBy}`}{record.archiveReason && ` · ${record.archiveReason}`}. No new work can be added.</span>
      {canRestore && <Button size="sm" variant="secondary" loading={busy} onClick={restore}>Restore</Button>}
    </div>
  );
}
