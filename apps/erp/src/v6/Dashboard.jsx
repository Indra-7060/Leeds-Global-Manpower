import { useV6 } from './store';
import { fmt, num, today } from './util';
import { followUpsDue, pendingCount } from './sales';
import { PaymentReminders } from './Professional';
import { VisaDataCard } from './VisaCandidates';
import { VisaReminders } from './VisaProcessing';

const PIPELINE = ['Selected', 'Visa applied', 'Ready for QVC', 'QVC fees paid', 'QVC processing', 'Ready to print', 'Visa printed', 'Flight booked', 'Deployed'];
const Cards = ({ items }) => <div className="cards">{items.map(([l, v]) => <div key={l} className="card">{l}<b>{v}</b></div>)}</div>;

/** Operations dashboard (prototype V6.5 + V6.13 hero + V6.10 action centre). */
export function Dashboard({ role, onShow }) {
  const { db, sales: S } = useV6();
  const corp = ['Management', 'Corporate', 'Visa'].includes(role), dom = ['Management', 'Domestic'].includes(role), sales = ['Management', 'Sales'].includes(role);
  const jobs = corp ? db['Job Orders'] : [], visas = corp ? db['Visa Processing'] : [], flights = corp ? db['Flight & Deployment'] : [];
  const demand = jobs.reduce((a, r) => a + num(r.Quantity), 0), deployed = flights.filter((r) => r.Status === 'Handed over').length;
  const cards = [];
  if (corp) cards.push(['Confirmed vacancies', demand], ['Candidate files', visas.length], ['Deployed', deployed], ['Balance demand', Math.max(0, demand - deployed)]);
  if (sales) cards.push(['Sales visits', db['Sales CRM'].length]);
  if (dom) cards.push(['Domestic worker files', db['Domestic Recruitment'].length]);
  const counts = PIPELINE.map((t) => visas.filter((r) => r.Status === t).length);

  const day = today(), in30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), actions = [];
  if (['Management', 'Corporate', 'Visa'].includes(role)) for (const s of ['Selected', 'Ready for QVC', 'Ready to print', 'Visa printed', 'Flight booked']) actions.push([s, db['Visa Processing'].filter((r) => r.Status === s).length, 'Visa Processing']);
  if (S?.canApprove) actions.push(['Pending Approvals', pendingCount(db), 'Converted Clients', 'amber']); // Change #4: Management decides
  if (sales) actions.push(['Follow-ups due', followUpsDue(db, day), 'Follow-up Reminders']); // Change #4: open reminders due (sales.js)
  if (dom) actions.push(['Warranty expiring in 30 days', db['Domestic Warranty'].filter((r) => r['Expiry date'] > day && r['Expiry date'] <= in30).length, 'Domestic Warranty']);

  const companies = [...new Set(jobs.map((r) => r.Company))];
  return (
    <>
      <div className="hero13">
        <small>LEADS GLOBAL / OPERATIONS COMMAND CENTRE</small>
        <h2>Recruitment at a glance</h2>
        <p>{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · {import.meta.env.VITE_PRODUCTION === '1' ? 'Live workspace' : 'Live local workspace · Demo records'}</p>
      </div>
      <Cards items={cards} />
      {['Management', 'Corporate'].includes(role) && <PaymentReminders onShow={onShow} />}
      {['Management', 'Corporate'].includes(role) && <VisaReminders onShow={onShow} />}
      {['Management', 'Corporate'].includes(role) && <VisaDataCard onShow={onShow} />}
      {actions.length > 0 && (
        <div className="panel"><h2>Action centre</h2>
          <div className="cards">{actions.map(([k, v, p, tone]) => <button key={k} className={'card' + (tone ? ' card-' + tone : '')} onClick={() => onShow(p)}>{tone === 'amber' && <span className="clock" aria-hidden="true">🕒 </span>}{k}<b>{v}</b></button>)}</div>
        </div>
      )}
      {corp && (
        <>
          <div className="two-col" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <div className="panel"><h2>Visa processing pipeline</h2>
              {PIPELINE.map((t, i) => (
                <div key={t} style={{ margin: '12px 0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>{t}<b>{counts[i]}</b></div>
                  <div style={{ background: '#e5edf5', height: 9, borderRadius: 8, marginTop: 5 }}><div style={{ background: '#315c99', height: 9, borderRadius: 8, width: `${(100 * counts[i]) / Math.max(1, ...counts)}%` }} /></div>
                </div>
              ))}
            </div>
            <div className="panel"><h2>Company-wise demand</h2>
              {companies.map((c) => {
                const q = jobs.filter((r) => r.Company === c).reduce((a, r) => a + num(r.Quantity), 0), d = flights.filter((r) => r.Company === c && r.Status === 'Handed over').length;
                return (
                  <div key={c}>
                    <p><b>{c}</b> · {d} / {q} deployed</p>
                    <div style={{ background: '#e5edf5', height: 10, borderRadius: 8 }}><div style={{ background: '#24966c', height: 10, borderRadius: 8, width: `${Math.min(100, (100 * d) / Math.max(1, q))}%` }} /></div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="panel" style={{ marginTop: 16 }}><h2>Flight schedule</h2>
            <table><thead><tr><th>Company</th><th>Agency</th><th>Flight</th><th>Arrival</th><th>Status</th></tr></thead>
              <tbody>{flights.filter((r) => r.Status !== 'Handed over').map((r) => <tr key={r.id}>{[r.Company, r.Agency, r['Flight number'], r.Arrival, r.Status].map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody></table>
          </div>
        </>
      )}
      {sales && <div className="panel" style={{ marginTop: 16 }}><h2>Recent sales visits</h2>{db['Sales CRM'].slice(-5).reverse().map((r) => <p key={r.id}>{r.Company} · {r['Visit date']} · {r.Outcome}</p>)}</div>}
      {dom && <div className="panel" style={{ marginTop: 16 }}><h2>Domestic recruitment progress</h2>{[...new Set(db['Domestic Recruitment'].map((r) => r.Status))].map((t) => <p key={t}>{t}: <b>{db['Domestic Recruitment'].filter((r) => r.Status === t).length}</b></p>)}</div>}
    </>
  );
}

/** Weekly Report (the prototype's first finance dashboard). */
export function WeeklyReport({ role }) {
  const { db } = useV6();
  const finance = ['Management', 'Finance'].includes(role), corporate = ['Management', 'Corporate'].includes(role), domestic = ['Management', 'Domestic'].includes(role), sales = ['Management', 'Sales'].includes(role);
  const cards = [];
  if (sales) cards.push(['Sales visits', db['Sales CRM'].length]);
  if (corporate) cards.push(['Confirmed demand', db['Job Orders'].reduce((s, r) => s + num(r.Quantity), 0)], ['Ready for QVC', db['Visa Processing'].filter((r) => r.Status === 'Ready for QVC').length], ['Ready to print', db['Visa Processing'].filter((r) => r.Status === 'Ready to print').length], ['Handed over', db['Flight & Deployment'].filter((r) => r.Status === 'Handed over').length]);
  if (domestic) cards.push(['Domestic files', db['Domestic Recruitment'].length]);
  const groups = {};
  if (finance) {
    for (const r of db['Flight & Deployment'].filter((x) => x.Status === 'Handed over')) {
      const k = r.Company + '|' + r.Agency, g = (groups[k] ??= { company: r.Company, agency: r.Agency, count: 0, revenue: 0, paid: 0 });
      const candidate = db['Visa Processing'].find((v) => v['Candidate ID'] === r['Candidate ID']);
      const term = db['Financial Terms'].find((t) => t.Company === r.Company && t.Agency === r.Agency && t['Order ID'] === candidate?.['Order ID']);
      g.count++; g.revenue += num(term?.['Revenue per deployment']);
    }
    for (const r of db.Payments) { const k = r.Company + '|' + r.Agency, g = (groups[k] ??= { company: r.Company, agency: r.Agency, count: 0, revenue: 0, paid: 0 }); g.paid += num(r.Amount); }
    const gs = Object.values(groups), rev = gs.reduce((s, g) => s + g.revenue, 0), paid = gs.reduce((s, g) => s + g.paid, 0);
    const cost = db['Financial Terms'].reduce((s, r) => s + num(r['Initial investment']), 0) + db.Expenses.filter((r) => r.Approval === 'Approved').reduce((s, r) => s + num(r.Amount), 0)
      + db['Flight & Deployment'].reduce((s, r) => s + num(r['Ticket cost']), 0)
      + db['Visa Processing'].reduce((s, r) => s + (r['QVC payer'] === 'Leads' && r['QVC status'] === 'Paid' ? 497 : 0) + (r['Visa payer'] === 'Leads' && r['Visa payment'] === 'Paid' ? 360 : 0), 0);
    cards.push(['Revenue earned', 'QR ' + fmt(rev)], ['Collected', 'QR ' + fmt(paid)], ['Net receivable', 'QR ' + fmt(rev - paid)], ['Recorded project costs', 'QR ' + fmt(cost)], ['Project surplus', 'QR ' + fmt(rev - cost)]);
  }
  return (
    <>
      <Cards items={cards} />
      {finance && (
        <div className="panel"><h2>Agency collection summary — all recorded dates</h2>
          <table><thead><tr><th>Company</th><th>Agency</th><th>Handed over</th><th>Revenue</th><th>Collected</th><th>Net balance</th></tr></thead>
            <tbody>{Object.values(groups).map((g) => <tr key={g.company + g.agency}><td>{g.company}</td><td>{g.agency}</td><td>{g.count}</td><td>{fmt(g.revenue)}</td><td>{fmt(g.paid)}</td><td>{fmt(g.revenue - g.paid)}</td></tr>)}</tbody></table>
          <small className="note">Weekly date filtering and opening balances are not implemented in this version. Costs include recorded tickets, approved expenses, initial investment and Leads-paid processing fees; avoid entering these twice.</small>
        </div>
      )}
      <p className="note">Use the sidebar to open registers. Changes are saved locally in this browser when supported.</p>
    </>
  );
}
