import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, DataTable, ErrorBox, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section } from './common';
import { DemandLetterForm, DemandStatusBadge, SignedBadge } from './DemandLetterForm';

/**
 * "Demand letters" block for the company and order pages: that company's / order's letters (archived ones are hidden)
 * and "+ Demand letter" pre-filled with the company (and order).
 */
export function DemandLetterSection({ company, order, canAdd = true, className = 'mt-4' }) {
  const nav = useNavigate(); const toast = useToast();
  const filter = order ? `orderId=${order.id}` : `clientId=${company.id}`;
  const rows = useLoad(() => api.get(`/demand-letters?${filter}&pageSize=50`), [filter]);
  useRealtime(['demand:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  const total = rows.data?.total ?? 0;
  return (
    <Section title={`Demand letters${rows.data ? ` (${total})` : ''}`} className={className}
      actions={<>{canAdd && <Button size="sm" onClick={() => setAdding(true)}>+ Demand letter</Button>}<Button size="sm" variant="secondary" onClick={() => nav(`/demand-letters?${filter}`)}>Open register</Button></>}>
      <ErrorBox error={rows.error} />
      {rows.data && <DataTable rows={rows.data.items} onRowClick={(d) => nav(`/demand-letters/${d.id}`)} empty="No demand letters yet" columns={[
        { key: 'code', label: 'Reference', render: (d) => <b className="text-primary">{d.code}</b> },
        { key: 'letterDate', label: 'Letter date', render: (d) => fmtDate(d.letterDate) },
        ...(order ? [] : [{ key: 'order', label: 'Order', render: (d) => d.order?.code || '—' }]),
        { key: 'trades', label: 'Trades', render: (d) => d.trades || '—' },
        { key: 'signed', label: 'Signed', render: (d) => <SignedBadge signed={d.signed} /> },
        { key: 'status', label: 'Status', render: (d) => <DemandStatusBadge status={d.status} /> },
      ]} />}
      {total > (rows.data?.items.length ?? 0) && <p className="mt-2 text-xs text-muted">Showing the latest {rows.data.items.length} – open the register for all.</p>}
      {adding && <DemandLetterForm company={company} order={order} onClose={() => setAdding(false)} onSaved={(d) => { setAdding(false); toast(`Demand letter ${d.code} added`); nav(`/demand-letters/${d.id}`); }} />}
    </Section>
  );
}
