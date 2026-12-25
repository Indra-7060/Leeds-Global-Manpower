import { useState } from 'react';
import { JOB_ORDER_HIDDEN, SCHEMAS } from './schema';
import { num } from './util';
import { useV6 } from './store';
import { Control } from './Register';
import { JO_DOCS, JobOrderDocs } from './JobOrderDocs';
import { AGE_FIELD, AGE_LABEL, ageError } from './AgeRange';
import { AGENCY_ID, TERMS, TERMS_FLAG, TermsBox, agencyChoices, agencyFits, agencyIdFor, differing, termsFrom } from './OrderParts';

/**
 * New job order with several trades (prototype V6.6 / V6.14 trade row, with client changes #11–#12): company details once, then
 * one section per trade — Trade, Quantity, Salary, Food, Nationality, Agency, Selection method in its row (the Agency dropdown lists
 * overseas agencies for that trade's nationality, as in the prototype) and its "Additional Trade Terms" — a "Terms & Conditions"
 * checkbox (first trade's terms used for every trade — never its agency or identifiers), then the four Job Order documents. Saving
 * adds one Job Orders entry per trade (agency saved with its Agencies id), one Agency Allocations entry per trade for that trade's
 * agency (its full quantity; identical trade + nationality + agency lines are combined so nothing is allocated twice), and the
 * client if it is new.
 */
const PAGE = 'Job Orders';
const SHARED = ['Company', 'Division', 'Order ID', 'Sponsor ID', 'Documents'];
const HEAD_INPUTS = SHARED.filter((h) => h !== 'Documents'); // client change: the four uploads below replace the generic attachment
const PRIMARY = ['Trade', 'Quantity', 'Salary', 'Food', 'Nationality', 'Agency', 'Selection method']; // prototype V6.14 trade row
const TRADE_FIELDS = SCHEMAS[PAGE].filter((h) => !SHARED.includes(h));
const EXTRA = TRADE_FIELDS.filter((h) => !PRIMARY.includes(h) && !JOB_ORDER_HIDDEN.includes(h));

let seq = 0;
const newLine = (db, from = {}) => {
  const v = Object.fromEntries(TRADE_FIELDS.map((h) => [h, from[h] ?? '']));
  if (!agencyFits(db, v.Agency, v.Nationality)) v.Agency = ''; // an imported agency that does not recruit from the nationality
  return { uid: ++seq, v };
};

export function JobOrderForm({ imported, scopeCompany, onClose }) {
  const { db, commit } = useV6();
  const [head, setHead] = useState({ Company: scopeCompany || '', Division: '', 'Order ID': '', 'Sponsor ID': '', Documents: '' });
  const [lines, setLines] = useState(() => (imported?.length ? imported.map((r) => newLine(db, r)) : [newLine(db)]));
  const [applyAll, setApplyAll] = useState(false);
  const [docs, setDocs] = useState({});
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  /** Field change; a new nationality clears an agency that does not recruit from it (prototype); terms follow while "apply to all" is ticked. */
  const change = (l, h, x) => setLines((ls) => {
    const next = ls.map((c) => {
      if (c.uid !== l.uid) return c;
      const v = { ...c.v, [h]: x };
      if (h === 'Nationality' && !agencyFits(db, v.Agency, x)) v.Agency = '';
      return { ...c, v };
    });
    return applyAll && TERMS.includes(h) && next[0].uid === l.uid ? next.map((c, i) => (i ? { ...c, v: { ...c.v, ...termsFrom(next[0].v, c.v) } } : c)) : next;
  });
  const toggleAll = (on) => {
    if (on) {
      const clash = differing(lines[0].v, lines.slice(1).map((l) => l.v));
      if (clash.length && !window.confirm(`${clash.length} other trade(s) already have their own terms. Replace them with the first trade's terms? (Each trade keeps its own agency.)`)) return;
      setLines((ls) => ls.map((c, i) => (i ? { ...c, v: { ...c.v, ...termsFrom(ls[0].v, c.v) } } : c)));
    }
    setApplyAll(on);
  };
  const addLine = () => setLines((ls) => [...ls, applyAll ? newLine(db, termsFrom(ls[0].v, {})) : newLine(db)]);
  const removeLine = (l) => { if (lines.length > 1) setLines((ls) => ls.filter((x) => x.uid !== l.uid)); };
  const total = lines.reduce((a, l) => a + num(l.v.Quantity), 0);

  const save = async (e) => {
    e.preventDefault();
    const company = head.Company.trim(), order = head['Order ID'].trim();
    if (!company || !order) { window.alert('Enter company and order ID.'); return; }
    if (uploading) { window.alert('Wait for the document upload to finish.'); return; }
    const badAge = lines.map((l) => ageError(l.v[AGE_FIELD])).find(Boolean);
    if (badAge) { window.alert(badAge); return; }
    const rows = lines.map((l) => ({ ...head, ...l.v, Company: company, 'Order ID': order }));
    if (rows.some((r) => !r.Trade || !Number.isInteger(Number(r.Quantity)) || Number(r.Quantity) <= 0)) { window.alert('Select a trade and enter a positive whole quantity for every line.'); return; }
    if (db[PAGE].some((r) => String(r.Company).toLowerCase() === company.toLowerCase() && String(r['Order ID']).toLowerCase() === order.toLowerCase())) { window.alert('This company already has this order ID. Use a new ID to avoid duplicate orders.'); return; }
    const wrong = rows.find((r) => !agencyFits(db, r.Agency, r.Nationality));
    if (wrong) { window.alert(`"${wrong.Agency}" does not recruit from ${wrong.Nationality}. Select another agency for the ${wrong.Trade} line.`); return; }
    setSaving(true);
    const common = { [TERMS_FLAG]: applyAll ? 'Yes' : '', ...(Object.keys(docs).length ? { [JO_DOCS]: docs } : {}) };
    const alloc = new Map(); // one allocation per trade + nationality + agency
    for (const r of rows) {
      if (!r.Agency) continue;
      const k = [r.Trade, r.Nationality, r.Agency].join('|');
      const cur = alloc.get(k);
      if (cur) cur['Allocated quantity'] = String(Number(cur['Allocated quantity']) + Number(r.Quantity));
      else alloc.set(k, { Company: company, Division: r.Division, 'Order ID': order, Nationality: r.Nationality, Trade: r.Trade, Agency: r.Agency, 'Allocated quantity': String(Number(r.Quantity)), Documents: '' });
    }
    const ops = [
      ...[...alloc.values()].map((data) => ({ op: 'create', register: 'Agency Allocations', data })),
      ...rows.map((r) => {
        const id = agencyIdFor(db, r.Agency, r.Nationality);
        return { op: 'create', register: PAGE, data: { ...Object.fromEntries(SCHEMAS[PAGE].map((h) => [h, r[h] ?? ''])), ...common, ...(id ? { [AGENCY_ID]: id } : {}) } };
      }),
    ];
    if (!db.Clients.some((r) => String(r.Company).toLowerCase() === company.toLowerCase() && r.Division === rows[0].Division)) ops.push({ op: 'create', register: 'Clients', data: { Company: company, Division: rows[0].Division, Contact: '', 'Sponsor ID': '', Status: 'Active', Documents: '' } });
    const ok = await commit(ops, { register: PAGE, action: 'Added multi-trade order', record: company + ' / ' + order + ' (' + rows.length + ' lines)' });
    setSaving(false);
    if (ok) onClose();
  };

  const cell = (l, i, h, extra = {}) => {
    const follows = applyAll && i > 0 && TERMS.includes(h); // follows the first trade while "apply to all" is ticked
    return (
      <label key={h} className={follows ? 'jo-follow' : undefined} title={follows ? "Uses the first trade's terms" : undefined}>{h === AGE_FIELD ? AGE_LABEL : h}
        {h === 'Quantity'
          ? <input type="number" min="1" step="1" required value={l.v.Quantity} onChange={(e) => change(l, 'Quantity', e.target.value)} />
          : <Control db={db} page={PAGE} h={h} value={l.v[h]} isNew required={h === 'Trade'} disabled={follows} onChange={(x) => change(l, h, x)}
              {...(h === 'Agency' ? { options: agencyChoices(db, l.v.Nationality), placeholder: 'Select agency' } : {})} {...extra} />}
      </label>
    );
  };
  return (
    <form onSubmit={save}>
      <h2>Add Job Orders</h2>
      <div className="fields">
        {HEAD_INPUTS.map((h) => <label key={h}>{h}<input value={head[h]} onChange={(e) => setHead((s) => ({ ...s, [h]: e.target.value }))} /></label>)}
        <div style={{ gridColumn: '1/-1' }}>
          <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'white', color: '#142740', padding: 10, border: '1px solid #cbd5e1', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <b>Trade requirements</b><button type="button" className="primary" onClick={addLine}>+ Add Trade</button>
          </div>
          <p>Enter company details once. Each trade below has its own agency and terms.</p>
          {lines.map((l, i) => (
            <section key={l.uid} className="jo-line">
              <div className="jo-primary">
                {PRIMARY.map((h) => cell(l, i, h, { style: { width: '100%' } }))}
                <button type="button" className="jo-remove" disabled={lines.length < 2} onClick={() => removeLine(l)}>Remove</button>
              </div>
              <details>
                <summary>Additional Trade Terms</summary>
                <div className="jo-extra">{EXTRA.map((h) => cell(l, i, h))}</div>
              </details>
            </section>
          ))}
          <p><b>Total manpower: {total} | Trade lines: {lines.length}</b></p>
        </div>
      </div>
      <TermsBox checked={applyAll} onChange={toggleAll} note={applyAll && lines.length > 1 ? "Other trades follow the first trade's terms (each keeps its own agency); untick to set terms for each trade." : ''} />
      <JobOrderDocs value={docs} onChange={setDocs} onBusy={setUploading} />
      <div className="toolbar"><button className="primary" type="submit" disabled={uploading || saving}>{saving ? 'Saving…' : uploading ? 'Uploading…' : 'Save record'}</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  );
}
