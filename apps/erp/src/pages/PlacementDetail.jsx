import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Button, DL, ErrorBox, Loading, PageHeader, fmtDate, fmtMoney, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section } from '../components/common';
import { FeeForm, FeeStatus, HistorySection, PlacementDocuments, PlacementForm, PlacementStage, ReceiptForm, ReceiptsTable, StageDialog, useCorpMeta } from '../components/CorporateForms';

/** One corporate placement: details, stage, documents, placement fee & receipts (finance only), archive / delete, history. */
export default function PlacementDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can, moneyOpen } = useAuth(); const meta = useCorpMeta();
  const p = useLoad(() => api.get(`/corporate/placements/${id}`), [id]);
  useRealtime(['corporate:placement:changed', 'corporate:fee:changed'], p.reload);
  const [modal, setModal] = useState(null); // edit | stage | fee | receipt | archive
  if (p.error) return <ErrorBox error={p.error} />;
  if (!p.data) return <Loading />;
  const x = p.data; const admin = can('erp.admin'); const fin = moneyOpen('corporate_fees'); const locked = !!x.archivedAt;
  const close = () => setModal(null);
  const saved = (msg) => () => { close(); toast(msg); p.reload(); };
  const canDelete = admin && !x.hasFee && x.documents.length === 0;
  const del = async () => {
    if (!window.confirm(`Delete placement ${x.code} (${x.candidateName})? This cannot be undone.`)) return;
    try { await api.del(`/corporate/placements/${x.id}`); toast(`Placement ${x.code} deleted`); nav('/corporate/placements'); } catch (e) { toast.error(e); }
  };
  const removeFee = async () => {
    if (!window.confirm(`Remove the placement fee of ${x.code}? (Only possible while it has no receipts.)`)) return;
    try { await api.del(`/corporate/placements/${x.id}/fee`); toast('Placement fee removed'); p.reload(); } catch (e) { toast.error(e); }
  };
  const fee = x.fee; const s = fee?.summary;
  return (
    <>
      <PageHeader back={<Link to="/corporate/placements" className="mb-1 inline-block text-sm font-semibold text-primary">← Corporate placements</Link>} title={`${x.code} · ${x.candidateName}`}
        subtitle={<>{x.vacancy.client.name} · <Link to={`/corporate/vacancies/${x.vacancy.id}`} className="text-primary underline">{x.vacancy.code} {x.vacancy.title}</Link></>}
        actions={<>
          {!locked && <Button onClick={() => setModal('stage')}>Change stage</Button>}
          {!locked && <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>}
          {!locked && admin && <Button variant="ghost" onClick={() => setModal('archive')}>Archive</Button>}
          {canDelete && <Button variant="ghost" onClick={del}>Delete</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: x.code }} canRestore={admin} onRestore={() => api.post(`/corporate/placements/${x.id}/restore`).then(() => { toast('Placement restored'); p.reload(); }).catch(toast.error)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="lg:col-span-2">
          <div className="mb-3"><PlacementStage stage={x.stage} /></div>
          <DL items={[['Candidate', x.candidateName], ['Source', x.source], ['Country (overseas)', x.country], ['Offer date', fmtDate(x.offerDate)], ['Confirmed joining date', fmtDate(x.joiningDate)], ['Added', fmtDate(x.createdAt)], ['Notes', x.notes]]} />
        </Section>
        <Section title="Workflow">
          <p className="text-sm text-muted">{x.source === 'Overseas' ? 'Overseas: CV review, interview, offer, visa & travel, arrival, confirmed joining.' : 'Local Qatar: shortlist, interview, offer, confirmed joining.'}</p>
          <p className="mt-2 text-sm text-muted">Stage “Joined” needs the confirmed joining date — the placement-fee clock starts from it.</p>
          {!admin && (x.hasFee || x.documents.length > 0) && <p className="mt-2 text-xs text-muted">Placements with a fee or documents cannot be deleted; an administrator can archive them.</p>}
        </Section>
      </div>

      {fin && <Section title="Placement fee" className="mt-4" actions={!locked && <>
        <Button size="sm" variant={fee ? 'secondary' : 'primary'} onClick={() => setModal('fee')}>{fee ? 'Edit fee' : 'Set fee'}</Button>
        {fee && x.joiningDate && s.outstanding > 0 && <Button size="sm" onClick={() => setModal('receipt')}>+ Receipt</Button>}
        {fee && fee.payments.length === 0 && <Button size="sm" variant="ghost" onClick={removeFee}>Remove fee</Button>}
      </>}>
        {!fee ? <p className="text-sm text-muted">No fee set yet. Half or one month of basic salary (or a custom fee), due 1 or 3 months after confirmed joining.</p> : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2"><FeeStatus status={s.status} />{s.due && <span className="text-sm text-muted">Due {fmtDate(s.due)}</span>}</div>
            <DL items={[
              ['Basic salary', fmtMoney(fee.basicSalary)], ['Fee basis', meta.data?.feeBasis?.[fee.basis] || fee.basis], ['Fee', fmtMoney(fee.feeAmount)],
              ['Credit note', Number(fee.creditNote) ? `${fmtMoney(fee.creditNote)}${fee.creditReason ? ` · ${fee.creditReason}` : ''}` : '—'],
              ['Payment due', `${fee.dueMonths} calendar month(s) after confirmed joining`], ['Invoice', fee.invoiceNo ? `${fee.invoiceNo} (${fee.invoiceDate ? fmtDate(fee.invoiceDate) : 'no date'})` : '—'],
              ['Accrued', fmtMoney(s.accrued)], ['Invoiced', fmtMoney(s.invoiced)], ['Collected', fmtMoney(s.collected)], ['Outstanding', fmtMoney(s.outstanding)], ['Contract wording / notes', fee.note],
            ]} />
            {!x.joiningDate && <p className="mt-3 rounded-xl bg-warn-l px-3 py-2 text-sm text-warn">Joining is not confirmed yet — no fee can be received before the candidate joins.</p>}
            <h3 className="mb-2 mt-4 text-sm font-bold">Receipts</h3>
            <ReceiptsTable payments={fee.payments} />
            <p className="mt-2 text-xs text-muted">Receipts cannot be deleted or cancelled here (pending client decision A2).</p>
          </>
        )}
      </Section>}

      <PlacementDocuments placement={x} categories={meta.data?.docCategories || []} onChanged={p.reload} />
      <HistorySection url={`/corporate/placements/${x.id}/history`} deps={[x.updatedAt, x.archivedAt, x.documents.length, fee?.payments?.length, fee?.feeAmount]} />

      {modal === 'edit' && <PlacementForm placement={x} onClose={close} onSaved={saved('Placement saved')} />}
      {modal === 'stage' && <StageDialog placement={x} stages={meta.data?.placementStages || []} onClose={close} onSaved={saved('Stage changed')} />}
      {modal === 'fee' && <FeeForm placement={x} fee={fee} onClose={close} onSaved={saved('Placement fee saved')} />}
      {modal === 'receipt' && <ReceiptForm fee={fee} code={x.code} outstanding={s.outstanding} onClose={close} onSaved={(r) => { close(); toast(`Receipt ${r.receiptNo} recorded`); p.reload(); }} />}
      {modal === 'archive' && <ArchiveDialog kind="placement" name={`${x.code} ${x.candidateName}`} onClose={close} onArchive={async (reason) => { await api.post(`/corporate/placements/${x.id}/archive`, { reason }); close(); toast('Placement archived'); p.reload(); }} />}
    </>
  );
}
