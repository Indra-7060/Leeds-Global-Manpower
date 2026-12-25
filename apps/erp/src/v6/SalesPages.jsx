import { useState } from 'react';
import { useToast } from '@lgm/shared';
import { useV6 } from './store';
import { today, val } from './util';
import { ApprovalBadge, TEAM_STATUSES, fmtWhen, visitOf } from './sales';
import { Dialog, ViewRecord } from './Register';

/** Management decision on a conversion request (Approve, or Reject with a required reason). */
export function useDecide() {
  const { salesCall } = useV6();
  const toast = useToast();
  return async (r, decision) => {
    let reason = '';
    if (decision === 'Rejected') {
      reason = window.prompt(`Reason for rejecting ${r.Company}`) ?? null;
      if (reason === null) return false;
      if (!reason.trim()) { window.alert('Enter a reason for the rejection.'); return false; }
    } else if (!window.confirm(`Approve ${r.Company}? It becomes a recruitment client (an existing client with the same name is linked, not duplicated).`)) return false;
    const res = await salesCall(`conversions/${r.id}/decide`, { decision, reason });
    if (res) toast(decision === 'Approved' ? `${r.Company} approved${res.clientCreated ? ' — recruitment client created' : ' — linked to the existing recruitment client'}` : `${r.Company} rejected`);
    return !!res;
  };
}

/** Change #4 — Management: Pending Approvals list (Converted Clients requests waiting for a decision). */
export function PendingApprovals() {
  const { db } = useV6();
  const decideFor = useDecide();
  const [detail, setDetail] = useState(null);
  const rows = db['Converted Clients'].filter((r) => (r.Approval || 'Pending') === 'Pending');
  const mobileOf = (r) => val(visitOf(db, r) ?? {}, 'Mobile') || val(db['Sales Contacts'].find((c) => c.Company === r.Company && c.Contact === r.Contact) ?? {}, 'Mobile');
  const act = async (r, d) => { if (await decideFor(r, d)) setDetail(null); };
  return (
    <div className="panel pending-panel" id="pending-approvals">
      <h2 style={{ marginTop: 0 }}><span className="clock" aria-hidden="true">🕒</span> Pending approvals <span className="nbadge">{rows.length}</span></h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Company</th><th>Sales executive</th><th>Contact person</th><th>Mobile</th><th>Expected quantity</th><th>Submitted</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.Company}</td><td>{r.Executive}</td><td>{r.Contact}</td><td>{mobileOf(r)}</td><td>{r.Requirement}</td>
                <td>{r['Submitted at'] ? fmtWhen(r['Submitted at']) : r['Conversion date']}{r['Submitted by'] ? <small className="appr-reason">by {r['Submitted by']}</small> : null}</td>
                <td><ApprovalBadge value="Pending" /></td>
                <td><button onClick={() => setDetail(r)}>View details</button> <button className="primary" onClick={() => act(r, 'Approved')}>Approve</button> <button className="danger" onClick={() => act(r, 'Rejected')}>Reject</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="note" style={{ textAlign: 'center' }}>No conversion requests are waiting for approval.</p>}
      <Dialog open={!!detail} onClose={() => setDetail(null)}>
        {detail && <ConversionDetail row={detail} onClose={() => setDetail(null)} onDecide={(d) => act(detail, d)} />}
      </Dialog>
    </div>
  );
}

/** The request with its full visit (feedback, visiting cards) so Management can decide. */
function ConversionDetail({ row, onClose, onDecide }) {
  const { db } = useV6();
  const visit = visitOf(db, row);
  const [showVisit, setShowVisit] = useState(true);
  const buttons = <><button className="primary" onClick={() => onDecide('Approved')}>Approve</button><button className="danger" onClick={() => onDecide('Rejected')}>Reject</button></>;
  return showVisit && visit
    ? <ViewRecord page="Sales CRM" row={visit} onClose={onClose} actions={<><button onClick={() => setShowVisit(false)}>Request details</button>{buttons}</>} />
    : <ViewRecord page="Converted Clients" row={row} onClose={onClose} onOpen={visit ? () => setShowVisit(true) : undefined} actions={buttons} />;
}

/**
 * Change #4 — Sales Team from the sales executive accounts (no manual registration): daily target and Active / Inactive per
 * account, performance counted by user id on the server. Executives see only their own row, read-only.
 */
export function SalesTeam() {
  const { db, sales: S, salesCall } = useV6();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [edit, setEdit] = useState(null);
  const rows = (S?.team ?? []).filter((r) => !status || r.status === status);
  const ranged = range.from || range.to;
  const inRange = (uid) => db['Sales CRM'].filter((v) => Number(v['Executive ID']) === uid && (!range.from || v['Visit date'] >= range.from) && (!range.to || (v['Visit date'] && v['Visit date'] <= range.to))).length;
  const save = async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await salesCall('save', { page: 'Sales Team', id: edit.teamId ?? undefined, data: { 'User ID': edit.userId, 'Daily visit target': String(f.get('target') ?? '').trim(), Status: f.get('status') } });
    if (ok) { toast('Sales Team updated'); setEdit(null); }
  };
  return (
    <div className="panel">
      <div className="toolbar" id="filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{TEAM_STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
        <label className="range">Visits from <input type="date" value={range.from} max={today()} onChange={(e) => setRange((x) => ({ ...x, from: e.target.value }))} /> to <input type="date" value={range.to} onChange={(e) => setRange((x) => ({ ...x, to: e.target.value }))} /></label>
        {(status || ranged) && <button onClick={() => { setStatus(''); setRange({ from: '', to: '' }); }}>Clear filters</button>}
      </div>
      <h2 style={{ marginTop: 8 }}>Team performance</h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Executive</th><th>Status</th><th>Daily target</th><th>Visits today</th><th>Today vs target</th><th>This month</th><th>Total visits</th>{ranged && <th>Visits in range</th>}<th>Green flags</th><th>Pending approval</th><th>Converted clients</th><th>Open follow-ups</th>{S?.canManageTeam && <th>Actions</th>}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td>{r.name}</td><td><span className={'appr ' + (r.status === 'Active' ? 'appr-approved' : 'appr-inactive')}>{r.status}</span></td><td>{r.target || '—'}</td><td>{r.today}</td><td>{r.achieved === null ? '—' : r.achieved + '%'}</td>
                <td>{r.month}</td><td>{r.total}</td>{ranged && <td>{inRange(r.userId)}</td>}<td>{r.green}</td><td>{r.pending}</td><td>{r.converted}</td><td>{r.open}</td>
                {S?.canManageTeam && <td><button onClick={() => setEdit(r)}>Edit</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="note" style={{ textAlign: 'center' }}>No sales executive accounts found.</p>}
      <small className="note">Executives are the active sales executive accounts (reserved slots are not listed). Inactive executives are not offered when assigning visits. Converted clients count approved conversions.</small>
      <Dialog open={!!edit} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={save}>
            <h2>Edit Sales Team — {edit.name}</h2>
            <div className="fields">
              <label>Executive<input value={edit.name} readOnly /></label>
              <label>Daily visit target<input name="target" type="number" min="0" step="1" defaultValue={edit.target || ''} /></label>
              <label>Status<select name="status" defaultValue={edit.status}>{TEAM_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></label>
            </div>
            <div className="toolbar"><button className="primary" type="submit">Save record</button><button type="button" onClick={() => setEdit(null)}>Cancel</button></div>
          </form>
        )}
      </Dialog>
    </div>
  );
}
