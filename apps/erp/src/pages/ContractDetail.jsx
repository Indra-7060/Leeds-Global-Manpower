import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, DL, DataTable, ErrorBox, Loading, PageHeader, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section } from '../components/common';
import { ContractForm, ExpiryBadge, NO_VIEW, UploadVersion, fmtSize } from '../components/ContractParts';

/** One contract: metadata, every file version (download / upload new version / ZIP), archive / restore and the audit history. */
export default function ContractDetail() {
  const { can } = useAuth();
  if (!can('erp.contracts.view')) return <><PageHeader title="Contract" back={<Link to="/" className="mb-1 inline-block text-sm font-semibold text-primary">← Dashboard</Link>} /><ErrorBox error={NO_VIEW} /></>;
  return <Contract />;
}

function Contract() {
  const { id } = useParams(); const toast = useToast();
  const c = useLoad(() => api.get(`/contracts/${id}`), [id]);
  useRealtime(['contract:changed'], c.reload);
  const [modal, setModal] = useState(null); const [busy, setBusy] = useState('');
  if (c.error) return <><Link to="/contracts" className="mb-3 inline-block text-sm font-semibold text-primary">← Contracts</Link><ErrorBox error={c.error} /></>;
  if (!c.data) return <Loading />;
  const x = c.data; const manage = x.canManage;
  const download = async (key, url, name) => { setBusy(key); try { await api.download(url, name); c.reload(); } catch (e) { toast.error(e); } finally { setBusy(''); } };
  const owner = x.client ? <Link className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link> : x.domesticCase ? <Link className="text-primary" to={`/domestic/${x.domesticCase.id}`}>{x.domesticCase.customer || x.domesticCase.code} ({x.domesticCase.code})</Link> : '—';
  return (
    <>
      <PageHeader back={<Link to="/contracts" className="mb-1 inline-block text-sm font-semibold text-primary">← Contracts</Link>} title={`${x.code} · ${x.title}`} subtitle={<>{x.divisionLabel} · {owner}</>}
        actions={<>
          {manage && <Button onClick={() => setModal('upload')}>Upload new version</Button>}
          {x.versions.length > 0 && <Button safe variant="secondary" loading={busy === 'zip'} onClick={() => download('zip', `/contracts/zip?contract=${x.id}`, `${x.code}.zip`)}>Download all (ZIP)</Button>}
          {manage && <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>}
          {manage && !x.archivedAt && <Button variant="ghost" onClick={() => setModal('archive')}>Archive</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: x.code }} canRestore={manage} onRestore={() => api.post(`/contracts/${x.id}/restore`).then(() => { toast('Contract restored'); c.reload(); }).catch(toast.error)} />
      <Section title="Contract details">
        <div className="mb-3 flex flex-wrap items-center gap-2"><Badge tone="teal">{x.divisionLabel}</Badge><Badge>{x.ownerKind}</Badge><ExpiryBadge band={x.band} />
          {x.daysLeft !== null && <span className="text-sm text-muted">{x.daysLeft < 0 ? `expired ${-x.daysLeft} day(s) ago` : `${x.daysLeft} day(s) left`}</span>}</div>
        <DL items={[['Company / Sponsor', owner], ['Agreement type', x.agreementType], ['Signed date', fmtDate(x.signedDate)], ['Effective date', fmtDate(x.effectiveDate)], ['Expiry date', fmtDate(x.expiryDate)],
          ['Linked order', x.order ? <Link className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code} · {x.order.qty} × {x.order.trade}</Link> : ''],
          ['Billing terms', x.billingTerms && <span className="whitespace-pre-wrap">{x.billingTerms}</span>], ['Warranty terms', x.warrantyTerms && <span className="whitespace-pre-wrap">{x.warrantyTerms}</span>],
          ['Notes', x.notes && <span className="whitespace-pre-wrap">{x.notes}</span>], ['Created', `${fmtDateTime(x.createdAt)}${x.createdBy ? ` by ${x.createdBy}` : ''}`], x.updatedAt && ['Last updated', fmtDateTime(x.updatedAt)]]} />
      </Section>
      <Section title={`Files (${x.versions.length} version${x.versions.length === 1 ? '' : 's'})`} className="mt-4" actions={manage && <Button size="sm" variant="secondary" onClick={() => setModal('upload')}>+ New version</Button>}>
        <DataTable rows={x.versions} empty="No file uploaded yet" columns={[
          { key: 'version', label: 'Version', render: (v) => <><b>v{v.version}</b>{v.version === x.versions[0]?.version && <div><Badge tone="green">Latest</Badge></div>}</> },
          { key: 'filename', label: 'File', render: (v) => <>{v.filename}<div className="text-xs text-muted">{fmtSize(v.size)}</div></> },
          { key: 'uploaded', label: 'Uploaded', render: (v) => <>{fmtDateTime(v.uploadedAt)}{v.uploadedBy && <div className="text-xs text-muted">{v.uploadedBy}</div>}</> },
          { key: 'note', label: 'Note', hideMobile: true, render: (v) => v.note || '—' },
          { key: 'sha', label: 'SHA-256', hideMobile: true, render: (v) => <code className="text-xs text-muted" title={v.sha256}>{v.sha256.slice(0, 12)}…</code> },
          { key: 'dl', label: '', align: 'right', render: (v) => <Button safe size="sm" variant="secondary" loading={busy === `v${v.id}`} onClick={() => download(`v${v.id}`, `/contracts/versions/${v.id}/download`, v.filename)}>⇩ Download</Button> },
        ]} />
        <p className="mt-3 text-xs text-muted">Files are stored encrypted and never overwritten; each download is checksum-verified and written to the audit log. Virus scanning is not installed in this build.</p>
      </Section>
      <Section title="History" className="mt-4">
        {x.history.length ? <ul className="divide-y divide-line text-sm">{x.history.map((h) => (
          <li key={h.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4"><span className="shrink-0 text-muted sm:w-40">{fmtDateTime(h.at)}</span><span className="min-w-0 flex-1">{h.text}</span><span className="shrink-0 text-xs text-muted">{h.user || '—'}{h.app ? ` · ${h.app}` : ''}</span></li>))}</ul>
          : <p className="text-sm text-muted">No history yet.</p>}
      </Section>
      {modal === 'edit' && <ContractForm contract={x} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Contract saved'); c.reload(); }} />}
      {modal === 'upload' && <UploadVersion contract={x} onClose={() => setModal(null)} onSaved={(v) => { setModal(null); toast(`Uploaded ${v.label}`); c.reload(); }} />}
      {modal === 'archive' && <ArchiveDialog kind="contract" name={`${x.code} · ${x.title}`} onClose={() => setModal(null)} onArchive={async (reason) => { await api.post(`/contracts/${x.id}/archive`, { reason }); setModal(null); toast('Contract archived (files kept)'); c.reload(); }} />}
    </>
  );
}
