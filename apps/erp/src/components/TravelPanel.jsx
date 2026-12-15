import { useState } from 'react';
import { Badge, Button, DL, ErrorBox, Input, Loading, Modal, Select, fmtDate, fmtDateTime, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, Section, StageBadge, StepBadge } from './common';

/**
 * Tickets & arrival (air tickets / flights / arrivals). Shared by the Tickets board and the candidate page.
 * API: /tickets/candidates/:id/travel (GET / POST create / PUT save / DELETE admin), /advance, /history.
 */
let metaPromise = null;
const loadMeta = () => (metaPromise ??= api.get('/tickets/meta').catch((e) => { metaPromise = null; throw e; }));
export const useTicketMeta = () => useLoad(loadMeta, []);

const STEP_TONE = { Pending: 'amber', 'Request Booking': 'blue', 'Flight Details Shared': 'teal', 'Arrival Notice': 'green' };
export const TicketStepBadge = ({ step }) => (step ? <Badge tone={STEP_TONE[step] || 'gray'}>{step}</Badge> : <Badge tone="gray">No travel record</Badge>);
const iso = (d) => (d ? String(d).slice(0, 10) : '');

/** Alert badges (Next.js reminders + V4 14-day departure alert). */
export function AlertBadges({ ids, meta, short }) {
  if (!ids?.length) return <span className="text-xs text-ok">Complete</span>;
  const label = Object.fromEntries((meta?.alerts || []).map((a) => [a.id, a.action]));
  const SHORT = { 'ticket-responsibility': 'Who books?', 'ticket-request': 'Request ticket', 'ticket-date': 'Flight date missing', driver: 'Driver missing', 'no-arrival': 'No arrival yet' };
  return <span className="flex flex-wrap gap-1">{ids.map((id) => <Badge key={id} tone={id === 'no-arrival' ? 'red' : 'amber'}><span title={label[id]}>{short ? SHORT[id] || id : label[id] || id}</span></Badge>)}</span>;
}

/** Confirmed "next step" (Next.js AdvanceButton). */
export function AdvanceButton({ row, onDone, size = 'sm' }) {
  const toast = useToast(); const [busy, setBusy] = useState(false);
  const t = row.travel; const next = row.nextStep;
  if (!t || !next) return null;
  const go = async (e) => {
    e?.stopPropagation();
    if (!confirm(`Move the ticket status of ${row.code} from "${t.step}" to "${next}"?`)) return;
    setBusy(true);
    try { await api.post(`/tickets/candidates/${row.id}/travel/advance`, { from: t.step }); toast(`${row.code}: ${next}`); onDone?.(); } catch (err) { toast.error(err); onDone?.(); } finally { setBusy(false); }
  };
  return <Button size={size} variant="secondary" loading={busy} onClick={go}>→ {next}</Button>;
}

/** Create / edit form. Without `candidate` it first asks for a candidate (Visa Printed onward, no record yet). */
export function TravelForm({ candidate, travel, flightDate, onClose, onSaved }) {
  const meta = useTicketMeta();
  const [who, setWho] = useState(candidate ? { id: candidate.id, label: `${candidate.code} · ${candidate.name}` } : null);
  const [v, setV] = useState({
    ticketBy: travel?.ticketBy || '', airline: travel?.airline || '', flightNo: travel?.flightNo || '', flight: travel?.flight || '', pnr: travel?.pnr || '', route: travel?.route || '',
    departureDate: iso(flightDate) /* the candidate's flight date (Next.js saves it there) */, arrivalDate: iso(travel?.arrivalDate), driverName: travel?.driverName || '', driverPhone: travel?.driverPhone || '', step: travel?.step || 'Pending',
  });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  // keep a flight date the candidate already has (e.g. from the tracker) instead of clearing it
  const pick = (w) => { setWho(w); if (w?.raw?.flightDate && !v.departureDate) setV((s) => ({ ...s, departureDate: iso(w.raw.flightDate) })); };
  const f = err?.fields || {};
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { ...v, departureDate: v.departureDate || null, arrivalDate: v.arrivalDate || null };
    try {
      const out = travel ? await api.put(`/tickets/candidates/${who.id}/travel`, body) : await api.post(`/tickets/candidates/${who.id}/travel`, body);
      onSaved(out, who);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const search = (q) => api.get(`/tickets/eligible?q=${encodeURIComponent(q)}`);
  return (
    <Modal wide open onClose={onClose} title={travel ? `Edit travel record · ${candidate?.code ?? ''}` : 'Add travel record'}
      footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!meta.data} title={meta.data ? undefined : 'Loading the form…'} onClick={save}>Save</Button></>}>
      {!meta.data ? (meta.error ? <ErrorBox error={meta.error} /> : <Loading />) : (
        <div className="flex flex-col gap-4">
          {candidate ? <div className="text-sm"><span className="text-muted">Candidate:</span> <b>{candidate.code} · {candidate.name}</b></div>
            : <Lookup label="Candidate" required value={who} onChange={pick} search={search} render={(x) => `${x.code} · ${x.name} · ${x.client?.name ?? ''} (${x.status})`}
              placeholder="Name, code or passport" error={f.candidateId} />}
          {!candidate && <p className="-mt-2 text-xs text-muted">Only candidates from Visa Printed onward without a travel record are listed.</p>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Select label="Ticket by" placeholder="Not confirmed" options={meta.data.ticketBy} value={v.ticketBy} onChange={set('ticketBy')} error={f.ticketBy} />
            <Select label="Ticket status" required options={meta.data.steps} value={v.step} onChange={set('step')} error={f.step} />
            <Input label="Airline" maxLength={80} value={v.airline} onChange={set('airline')} error={f.airline} />
            <Input label="Flight number" maxLength={20} placeholder="QR 641" value={v.flightNo} onChange={set('flightNo')} error={f.flightNo} />
            <Input label="Flight details" className="col-span-2" maxLength={191} value={v.flight} onChange={set('flight')} error={f.flight} />
            <Input label="PNR" maxLength={20} value={v.pnr} onChange={set('pnr')} error={f.pnr} />
            <Input label="Route" maxLength={80} placeholder="KTM → DOH" value={v.route} onChange={set('route')} error={f.route} />
            <Input label="Flight / departure date" type="date" hint="Saved on the candidate record." value={v.departureDate} onChange={set('departureDate')} error={f.departureDate} />
            <Input label="Arrival date" type="date" value={v.arrivalDate} onChange={set('arrivalDate')} error={f.arrivalDate} />
            <Input label="Pickup driver name" maxLength={191} value={v.driverName} onChange={set('driverName')} error={f.driverName} />
            <Input label="Pickup driver phone" maxLength={191} value={v.driverPhone} onChange={set('driverPhone')} error={f.driverPhone} />
          </div>
          <ErrorBox error={err} />
        </div>
      )}
    </Modal>
  );
}

/** Upload a ticket copy through the existing candidate documents endpoint (category TICKET, versioned). */
export function TicketUpload({ candidateId, onClose, onSaved }) {
  const [file, setFile] = useState(null); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('category', 'TICKET'); fd.append('file', file);
    try { await api.upload(`/candidates/${candidateId}/documents`, fd); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Upload ticket copy" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Upload</Button></>}>
      <div className="flex flex-col gap-3">
        <Input label="Ticket file (PDF or image)" required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} />
        <p className="text-xs text-muted">Saved as the candidate's "Ticket" document. A new upload becomes the current version; older versions are kept.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function History({ candidateId, stamp }) {
  const h = useLoad(() => api.get(`/tickets/candidates/${candidateId}/travel/history`), [candidateId, stamp]);
  if (h.error) return <ErrorBox error={h.error} />;
  if (!h.data) return <Loading />;
  if (!h.data.length) return <p className="text-sm text-muted">No ticket activity yet.</p>;
  return (
    <ol className="relative ml-2 border-l border-line">
      {h.data.map((x) => <li key={x.id} className="mb-2 ml-4"><span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full bg-primary" />
        <div className="text-sm">{x.text}</div><div className="text-xs text-muted">{fmtDateTime(x.at)} · {x.user?.name || (x.app ? x.app : 'Next.js app')}</div></li>)}
    </ol>
  );
}

/** Same header layout as Section, without the card frame (used inside a modal). */
const Bare = ({ actions, children }) => <div>{actions && <div className="mb-3 flex flex-wrap justify-end gap-2">{actions}</div>}{children}</div>;

/** Travel & arrival panel for one candidate (candidate page and the Tickets board). `bare` drops the card frame (inside a modal). */
export function TravelPanel({ candidateId, onUploadTicket, onChanged, title = 'Travel & arrival', className, bare, reloadKey }) {
  const Frame = bare ? Bare : Section;
  const toast = useToast(); const meta = useTicketMeta();
  const d = useLoad(() => api.get(`/tickets/candidates/${candidateId}/travel`), [candidateId, reloadKey]);
  useRealtime(['tickets:changed', 'candidate:changed'], (p) => (!p?.id || String(p.id) === String(candidateId)) && d.reload());
  const [form, setForm] = useState(false); const [upload, setUpload] = useState(false); const [hist, setHist] = useState(false); const [stamp, setStamp] = useState(0);
  const changed = () => { d.reload(); setStamp((s) => s + 1); onChanged?.(); };
  if (d.error) return <Frame title={title} className={className}><ErrorBox error={d.error} /></Frame>;
  if (!d.data) return <Frame title={title} className={className}><Loading /></Frame>;
  const x = d.data; const t = x.travel;
  const del = async () => {
    const reason = prompt(`Delete the travel record of ${x.code}? The candidate, flight date and ticket documents are kept.\n\nReason (optional):`);
    if (reason === null) return;
    try { await api.del(`/tickets/candidates/${x.id}/travel`, { reason }); toast('Travel record deleted'); changed(); } catch (e) { toast.error(e); }
  };
  const trackerTicket = x.process?.ticketDate && iso(x.process.ticketDate) !== iso(x.flightDate);
  const uploadTicket = onUploadTicket || (() => setUpload(true));
  const current = x.ticketDocuments.find((k) => k.isCurrent);
  return (
    <Frame title={title} className={className} actions={<>
      {x.eligible && <Button size="sm" variant={t ? 'secondary' : 'primary'} onClick={() => setForm(true)}>{t ? 'Edit' : '+ Add travel record'}</Button>}
      <AdvanceButton row={x} onDone={changed} />
      <Button size="sm" variant="secondary" onClick={uploadTicket}>Upload ticket</Button>
      {t && x.canDelete && <Button size="sm" variant="ghost" onClick={del}>Delete</Button>}
    </>}>
      <div className="mb-3 flex flex-wrap items-center gap-2"><TicketStepBadge step={t?.step} /><StageBadge stage={x.status} /><AlertBadges ids={x.alerts} meta={meta.data} /></div>
      {!x.eligible && <p className="mb-3 rounded-xl bg-surface-2 p-3 text-sm text-ink-2">{x.code} is at {x.status}; travel records start once the visa is printed.</p>}
      <DL items={[
        ['Ticket by', t ? t.ticketBy || 'Not confirmed' : '—'], ['Airline', t?.airline], ['Flight number', t?.flightNo], ['Flight details', t?.flight], ['PNR', t?.pnr], ['Route', t?.route],
        ['Flight / departure date', fmtDate(x.flightDate)], ['Arrival date', fmtDate(t?.arrivalDate)],
        ['Pickup driver', t?.driverName ? `${t.driverName} ${t.driverPhone || ''}` : 'Not provided'],
        ['Ticket copy', current ? <button key="f" className="text-left text-primary underline" onClick={() => api.openFile(current.file.id).catch(toast.error)}>{current.file.originalName} (v{current.version})</button> : 'Not uploaded'],
      ]} />
      <div className="mt-4 rounded-2xl border border-line bg-surface-2 p-3 text-sm">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Nine-step tracker (read-only here)</div>
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>Ticket: <StepBadge status={x.process?.ticketStatus} /> {fmtDate(x.process?.ticketDate)}</span>
          <span>Arrival: <StepBadge status={x.process?.arrivalStatus} /> {fmtDate(x.process?.arrivalDate)}</span>
        </div>
        {trackerTicket && <p className="mt-1 text-xs text-warn">The tracker's ticket date differs from the flight date. Saving the tracker copies its ticket date into the flight date.</p>}
      </div>
      <div className="mt-3"><Button size="sm" variant="ghost" onClick={() => setHist(!hist)}>{hist ? 'Hide' : 'Show'} history</Button></div>
      {hist && <div className="mt-2"><History candidateId={x.id} stamp={stamp} /></div>}
      {form && <TravelForm candidate={x} travel={t} flightDate={x.flightDate} onClose={() => setForm(false)} onSaved={() => { setForm(false); toast('Travel record saved'); changed(); }} />}
      {upload && <TicketUpload candidateId={x.id} onClose={() => setUpload(false)} onSaved={() => { setUpload(false); toast('Ticket uploaded'); changed(); }} />}
    </Frame>
  );
}
