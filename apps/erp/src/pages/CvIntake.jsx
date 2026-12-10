import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Tabs, fmtDateTime, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, Lookup, clean, orderLabel, searchOrders } from '../components/common';

/** Step 4 — CVs arrive by e-mail (.eml/.mbox upload or IMAP sync) or direct upload; details are extracted for review. */
export default function CvIntake() {
  const toast = useToast();
  const [q, setQ] = useState({ status: 'Needs review', q: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/cv/intake?${qs}`), [qs]);
  const mailbox = useLoad(() => api.get('/cv/mailbox'), []);
  useRealtime(['cv:changed'], rows.reload);
  const [busy, setBusy] = useState(''); const [open, setOpen] = useState(null); const [result, setResult] = useState(null);
  const send = async (kind, files) => {
    if (!files?.length) return;
    const fd = new FormData(); for (const f of files) fd.append('files', f);
    setBusy(kind);
    try { const r = await api.upload(`/cv/intake/${kind}`, fd); setResult(Array.isArray(r) ? { created: r.length, duplicates: 0, errors: [] } : r); rows.reload(); } catch (e) { toast.error(e); } finally { setBusy(''); }
  };
  const sync = async () => { setBusy('sync'); try { setResult(await api.post('/cv/mailbox/sync')); rows.reload(); } catch (e) { toast.error(e); } finally { setBusy(''); } };
  return (
    <>
      <PageHeader title="CV intake" subtitle="Step 4 · Upload e-mails or CV files. Name, passport, phone and trade are extracted for you to check." />
      <div className="mb-4 grid gap-3 md:grid-cols-3">
        <UploadCard title="E-mails with CVs" hint=".eml or .mbox exported from Outlook, Gmail, Thunderbird…" accept=".eml,.mbox,.mbx" busy={busy === 'email'} onFiles={(f) => send('email', f)} />
        <UploadCard title="CV files" hint="PDF, Word or images – up to 10 at a time" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" busy={busy === 'files'} onFiles={(f) => send('files', f)} />
        <Card><CardBody>
          <div className="font-bold">Mailbox</div>
          {mailbox.data?.configured ? <><p className="mb-3 text-sm text-muted">{mailbox.data.host} · {mailbox.data.mailbox}</p><Button loading={busy === 'sync'} onClick={sync}>Check mailbox now</Button></>
            : <p className="text-sm text-muted">Not connected. An administrator can set the IMAP_* values in the server's .env to read CVs straight from the recruitment mailbox.</p>}
        </CardBody></Card>
      </div>
      {result && <div className="mb-4 rounded-2xl border border-ok/30 bg-ok-l p-3 text-sm">{result.messages !== undefined && `${result.messages} message(s) read · `}<b>{result.created} CV(s) added</b>{result.duplicates ? ` · ${result.duplicates} duplicate(s) skipped` : ''}{result.errors?.length ? <ul className="mt-1 text-bad">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul> : null}</div>}
      <Tabs value={q.status} onChange={(status) => setQ({ ...q, status, page: 1 })} tabs={[['Needs review', 'To review'], ['Reviewed', 'Reviewed'], ['Candidate created', 'Candidate created'], ['Ignored', 'Ignored'], ['', 'All']]} />
      <Card className="mb-4"><CardBody><Input label="Search" placeholder="Name, passport, file or sender" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} /></CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={setOpen} empty="No CVs here" columns={[
        { key: 'fullName', label: 'Name', render: (i) => <span><b>{i.fullName || '(no name found)'}</b><div className="text-xs text-muted">{i.filename}</div></span> },
        { key: 'passportNo', label: 'Passport', render: (i) => i.passportNo || '—' },
        { key: 'position', label: 'Trade', hideMobile: true, render: (i) => i.position || '—' },
        { key: 'from', label: 'From', hideMobile: true, render: (i) => i.emailFrom || i.source },
        { key: 'receivedAt', label: 'Received', render: (i) => fmtDateTime(i.receivedAt) },
        { key: 'status', label: 'Status', render: (i) => i.candidates?.[0] ? <Link onClick={(e) => e.stopPropagation()} to={`/candidates/${i.candidates[0].id}`}><Badge tone="green">{i.candidates[0].code}</Badge></Link> : <Badge tone={i.status === 'Needs review' ? 'amber' : 'gray'}>{i.status}</Badge> },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {open && <ReviewCv item={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); rows.reload(); }} />}
    </>
  );
}
function UploadCard({ title, hint, accept, busy, onFiles }) {
  return (
    <Card><CardBody>
      <div className="font-bold">{title}</div><p className="mb-3 text-sm text-muted">{hint}</p>
      <label className={`inline-flex cursor-pointer items-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white ${busy ? 'opacity-60' : ''}`}>{busy ? 'Uploading…' : 'Choose files'}
        <input type="file" multiple accept={accept} className="sr-only" disabled={busy} onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} /></label>
    </CardBody></Card>
  );
}
function ReviewCv({ item, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState({ fullName: item.fullName || '', passportNo: item.passportNo || '', nationality: item.nationality || '', position: item.position || '', experience: item.experience || '', extractedEmail: item.extractedEmail || '', extractedPhone: item.extractedPhone || '', agency: item.agency || '' });
  const [order, setOrder] = useState(null); const [country, setCountry] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const done = item.status === 'Candidate created';
  const saveOnly = async (status) => { try { await api.put(`/cv/intake/${item.id}`, clean({ ...v, status })); toast(status === 'Ignored' ? 'CV ignored' : 'Saved'); onSaved(); } catch (e) { setErr(e); } };
  const create = async () => {
    setBusy(true); setErr(null);
    try {
      await api.put(`/cv/intake/${item.id}`, clean({ ...v, status: 'Reviewed' }));
      const c = await api.post(`/cv/intake/${item.id}/candidate`, clean({ orderId: order?.id, name: v.fullName, passport: v.passportNo, country, nationality: v.nationality, trade: v.position, experience: v.experience, phone: v.extractedPhone, email: v.extractedEmail, agency: v.agency }));
      toast(`Candidate ${c.code} created`); onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const fileId = item.documents?.[0]?.fileId;
  return (
    <Modal wide open onClose={onClose} title="Review CV" footer={done ? <Button onClick={onClose}>Close</Button> : <><Button variant="ghost" onClick={() => saveOnly('Ignored')}>Ignore</Button><Button variant="secondary" onClick={() => saveOnly('Reviewed')}>Save</Button><Button loading={busy} disabled={!order || !country || !v.fullName} onClick={create}>Create candidate</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span><b>{item.filename}</b>{item.emailSubject && <span className="text-muted"> · “{item.emailSubject}”</span>}</span>{fileId && <Button size="sm" variant="secondary" onClick={() => api.openFile(fileId).catch(toast.error)}>Open CV</Button>}</div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Input label="Full name" required className="col-span-2" value={v.fullName} onChange={set('fullName')} disabled={done} />
          <Input label="Passport" value={v.passportNo} onChange={set('passportNo')} disabled={done} />
          <Input label="Nationality" value={v.nationality} onChange={set('nationality')} disabled={done} />
          <Input label="Trade / position" value={v.position} onChange={set('position')} disabled={done} />
          <Input label="Experience" value={v.experience} onChange={set('experience')} disabled={done} />
          <Input label="Phone" value={v.extractedPhone} onChange={set('extractedPhone')} disabled={done} />
          <Input label="E-mail" value={v.extractedEmail} onChange={set('extractedEmail')} disabled={done} />
          <Input label="Agency" value={v.agency} onChange={set('agency')} disabled={done} />
        </div>
        {!done && <div className="rounded-2xl border border-line bg-surface-2 p-3"><div className="mb-2 text-sm font-bold">Create a candidate for an order</div><div className="grid gap-3 md:grid-cols-3">
          <Lookup label="Order" required className="md:col-span-2" value={order} onChange={(o) => { setOrder(o); if (o?.raw?.country) setCountry(o.raw.country); }} search={searchOrders} render={orderLabel} />
          <CountrySelect label="Source country" required value={country} onChange={(e) => setCountry(e.target.value)} />
        </div></div>}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
