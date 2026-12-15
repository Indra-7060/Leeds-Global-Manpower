import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, Textarea, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, Lookup, clean, money, searchCompanies, useOrderMeta } from '../components/common';

export default function Orders() {
  const nav = useNavigate(); const toast = useToast(); const meta = useOrderMeta();
  const [q, setQ] = useState({ q: '', status: '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/orders?${qs}`), [qs]);
  useRealtime(['order:changed', 'candidate:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Orders" subtitle="Step 3 · Manpower orders. Every order belongs to a company." actions={<><Button onClick={() => setAdding(true)}>+ New order</Button></>} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" className="sm:col-span-2" placeholder="Order, trade or company" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Status" placeholder="Any" options={meta.data?.statuses || []} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(o) => nav(`/orders/${o.id}`)} empty="No orders" sort={q.sort} onSort={(sort) => setQ({ ...q, sort, page: 1 })} columns={[
        { key: 'code', label: 'Order', sort: 'code', render: (o) => <b className="text-primary">{o.code}</b> },
        { key: 'client', label: 'Company', sort: 'company', render: (o) => o.client.name },
        { key: 'trade', label: 'Trade', sort: 'trade', render: (o) => `${o.qty} × ${o.trade}` },
        { key: 'country', label: 'Source' },
        { key: 'status', label: 'Status', sort: 'status' },
        { key: 'cands', label: 'Candidates', sort: 'candidates', align: 'right', render: (o) => `${o._count.candidates}/${o.qty}` },
        { key: 'lead', label: 'Lead', hideMobile: true, render: (o) => o.lead?.code || '—' },
        { key: 'date', label: 'Date', sort: 'date', hideMobile: true, render: (o) => fmtDate(o.orderDate || o.createdAt) },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <OrderForm onClose={() => setAdding(false)} onSaved={(o) => { setAdding(false); toast(o.orders?.length > 1 ? `${o.orders.length} orders created: ${o.orders.map((x) => x.code).join(', ')}` : `Order ${o.code} created`); nav(o.orders?.length > 1 ? `/companies/${o.clientId}` : `/orders/${o.id}`); }} />}
    </>
  );
}

export function OrderForm({ order, company, onClose, onSaved }) {
  const { can } = useAuth(); const fin = can('erp.finance'); const meta = useOrderMeta();
  const agencies = useLoad(() => api.get('/agencies'), []);
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const [co, setCo] = useState(company || (order ? { id: order.clientId, label: order.client?.name } : null));
  const [v, setV] = useState({
    trade: order?.trade || '', qty: order?.qty ?? '', country: order?.country || '', status: order?.status || '', agencyId: order?.agencyId || '', workCountry: order?.workCountry || 'Qatar', jobLocation: order?.jobLocation || '', gender: order?.gender || '', ageRange: order?.ageRange || '',
    experience: order?.experience || '', salary: order?.salary ?? '', foodAllowance: order?.foodAllowance ?? '', accommodation: order?.accommodation || '', transport: order?.transport || '', otherAllowances: order?.otherAllowances || '', contractYears: order?.contractYears ?? '',
    workingHours: order?.workingHours || '', interviewMode: order?.interviewMode || '', interviewRequirements: order?.interviewRequirements || '', ratePerHead: order?.ratePerHead ?? '', revenueTrigger: order?.revenueTrigger || 'ARRIVED',
    qvcFee: order?.qvcFee ?? '', visaFee: order?.visaFee ?? '', qvcPayer: order?.qvcPayer || '', visaPayer: order?.visaPayer || '', orderDate: iso(order?.orderDate), notes: order?.notes || '',
  });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  // the message sits at the bottom of a long form: bring it into view so Save never looks like it did nothing
  useEffect(() => { if (err) setTimeout(() => document.querySelector('[role=dialog] [role=alert]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30); }, [err]);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  // new order: one line per trade (25 Mason, 25 Steel Fixer, 100 Labour…) – each line becomes its own order with the same terms
  const [lines, setLines] = useState([{ trade: '', qty: '' }]);
  const setLine = (i, k) => (e) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: e.target.value } : l)));
  const total = lines.reduce((t, l) => t + (Number(l.qty) || 0), 0);
  const addCompany = async (name) => { try { return await api.post('/companies', { name }); } catch (e) { setErr(e); return null; } };
  const f = err?.fields || {};
  const save = async () => {
    setErr(null);
    if (!co) { setErr(new Error('Choose the company from the list – or press “+ Add new company” under the company box if it is not there yet.')); return; }
    const filled = lines.filter((l) => l.trade.trim() || l.qty);
    if (!order && (!filled.length || filled.some((l) => !l.trade.trim() || !(Number(l.qty) >= 1)))) { setErr(new Error('Enter a trade and a quantity (1 or more) on every trade line.')); return; }
    setBusy(true);
    const { trade: _t, qty: _q, ...rest } = v;
    const body = clean(order ? { ...v, clientId: co.id } : { ...rest, clientId: co.id });
    if (!order) body.lines = filled.map((l) => ({ trade: l.trade.trim(), qty: Number(l.qty) }));
    if (!fin) for (const k of ['ratePerHead', 'revenueTrigger', 'qvcFee', 'visaFee', 'qvcPayer', 'visaPayer']) delete body[k];
    try { onSaved(order ? await api.put(`/orders/${order.id}`, body) : await api.post('/orders', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const payers = [['', '—'], ['CLIENT', 'Client'], ['LEADS_GLOBAL', 'Leads Global'], ['CANDIDATE', 'Candidate']];
  return (
    <Modal wide open onClose={onClose} title={order ? `Edit ${order.code}` : 'New order'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>{order || lines.length < 2 ? 'Save' : `Save ${lines.length} orders`}</Button></>}>
      <div className="flex flex-col gap-4">
        {order ? <div className="text-sm"><span className="text-muted">Company:</span> <b>{co?.label}</b></div> : <Lookup label="Company (choose first)" required value={co} onChange={setCo} search={searchCompanies} error={f.clientId} onCreate={addCompany} createLabel="Add new company" placeholder="Type the company name" />}
        {!order && (
          <div className="rounded-2xl border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="text-sm font-bold">Trades and quantity <span className="font-normal text-muted">· one order is created per trade</span></div><div className="text-sm">Total <b>{total}</b> manpower</div></div>
            <div className="flex flex-col gap-2">{lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
                <Input label={i ? undefined : 'Trade / position'} aria-label={`Trade ${i + 1}`} required placeholder="e.g. Mason" value={l.trade} onChange={setLine(i, 'trade')} error={i ? undefined : f.trade} />
                <Input label={i ? undefined : 'Quantity'} aria-label={`Quantity ${i + 1}`} required type="number" min="1" value={l.qty} onChange={setLine(i, 'qty')} error={i ? undefined : f.qty} />
                <Button variant="ghost" size="sm" aria-label={`Remove trade ${i + 1}`} disabled={lines.length === 1} title={lines.length === 1 ? 'An order needs at least one trade' : undefined} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</Button>
              </div>))}</div>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => setLines([...lines, { trade: '', qty: '' }])}>+ Add another trade</Button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {order && <Input label="Trade / position" required className="col-span-2" value={v.trade} onChange={set('trade')} error={f.trade} />}
          {order && <Input label="Quantity" type="number" min="1" required value={v.qty} onChange={set('qty')} error={f.qty} />}
          <CountrySelect label="Source country" required value={v.country} onChange={set('country')} error={f.country} />
          {order && <Select label="Status" options={meta.data?.statuses || []} value={v.status} onChange={set('status')} />}
          <Select label="Overseas agency" placeholder="—" options={(agencies.data || []).map((a) => [a.id, a.name])} value={v.agencyId} onChange={set('agencyId')} />
          <Input label="Work country" value={v.workCountry} onChange={set('workCountry')} />
          <Input label="Job location" value={v.jobLocation} onChange={set('jobLocation')} />
          <Select label="Gender" placeholder="Any" options={['Male', 'Female']} value={v.gender} onChange={set('gender')} />
          <Input label="Age range" placeholder="21-40" value={v.ageRange} onChange={set('ageRange')} />
          <Input label="Experience" className="col-span-2" value={v.experience} onChange={set('experience')} />
          <Input label="Salary (QAR)" type="number" min="0" value={v.salary} onChange={set('salary')} />
          <Input label="Food allowance" type="number" min="0" value={v.foodAllowance} onChange={set('foodAllowance')} />
          <Input label="Accommodation" value={v.accommodation} onChange={set('accommodation')} />
          <Input label="Transport" value={v.transport} onChange={set('transport')} />
          <Input label="Other allowances" value={v.otherAllowances} onChange={set('otherAllowances')} />
          <Input label="Contract (years)" type="number" min="0" step="0.5" value={v.contractYears} onChange={set('contractYears')} />
          <Input label="Working hours" value={v.workingHours} onChange={set('workingHours')} />
          <Select label="Interview mode" placeholder="—" options={[['ONLINE', 'Online'], ['DIRECT', 'Direct (overseas)'], ['CV_ONLY', 'CV selection only']]} value={v.interviewMode} onChange={set('interviewMode')} />
          <Input label="Order date" type="date" value={v.orderDate} onChange={set('orderDate')} />
          <Textarea label="Interview requirements" className="col-span-2 md:col-span-4" value={v.interviewRequirements} onChange={set('interviewRequirements')} />
        </div>
        {fin && <div className="rounded-2xl border border-gold/30 bg-gold-l/40 p-3"><div className="mb-2 text-sm font-bold">Commercial (finance users only)</div><div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Input label="Rate per head (QAR)" type="number" min="0" value={v.ratePerHead} onChange={set('ratePerHead')} />
          <Select label="Revenue earned when" options={[['SELECTED', 'Candidate selected'], ['ARRIVED', 'Candidate arrived'], ['DEPLOYED', 'Candidate deployed']]} value={v.revenueTrigger} onChange={set('revenueTrigger')} />
          <Input label="QVC fee" type="number" min="0" value={v.qvcFee} onChange={set('qvcFee')} />
          <Select label="QVC paid by" options={payers} value={v.qvcPayer} onChange={set('qvcPayer')} />
          <Input label="Visa fee" type="number" min="0" value={v.visaFee} onChange={set('visaFee')} />
          <Select label="Visa paid by" options={payers} value={v.visaPayer} onChange={set('visaPayer')} />
        </div></div>}
        <Textarea label="Notes" value={v.notes} onChange={set('notes')} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
export { money };
