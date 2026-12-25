import { JOB_ORDER_HIDDEN, SCHEMAS } from './schema';
import { isAge } from './AgeRange';

/**
 * Job Order form parts shared by the Add form and the Edit dialog (client change #11):
 * - "Terms & Conditions": one checkbox; when ticked, the first trade's terms are used for every trade of the order
 *   (trade, quantity, nationality, agency and approval details stay each line's own). Saved on every line as "Apply terms to all".
 * - Agency: chosen per trade in the trade row's dropdown (prototype V6.14), filtered by that trade's nationality and saved with
 *   its Agencies id ("Agency ID"). Agency documents already saved on a line are kept and shown in View.
 */
export const TERMS_FLAG = 'Apply terms to all';
export const AGENCY_ID = 'Agency ID';
export const AGENCY_DOCS = 'Agency documents';
const PAGE = 'Job Orders';
const NOT_TERMS = ['Company', 'Division', 'Order ID', 'Sponsor ID', 'Documents', 'Trade', 'Quantity', 'Agency', 'Nationality', 'Approval number', 'Approval date'];
/** The terms copied between trades: the trade fields shown on the form, less each line's own identifiers. */
export const TERMS = SCHEMAS[PAGE].filter((h) => !NOT_TERMS.includes(h) && !JOB_ORDER_HIDDEN.includes(h));

const norm = (v) => String(v ?? '').trim();
/** Terms of `from` to put on `to`; an older age-range text is never copied onto another line (its own value stays). */
export const termsFrom = (from, to) => Object.fromEntries(TERMS.map((h) => [h, h === 'Age range' && from[h] && !isAge(from[h]) ? to[h] ?? '' : from[h] ?? '']));
/** Lines whose own terms are filled in and differ from the first line's (they would be overwritten). */
export const differing = (first, others) => others.filter((o) => TERMS.some((h) => norm(o[h]) && norm(o[h]) !== norm(termsFrom(first, o)[h])));

export function TermsBox({ checked, onChange, note }) {
  return (
    <section className="tnc">
      <h3>Terms &amp; Conditions</h3>
      <label className={`tnc-box${checked ? ' on' : ''}`}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <b>Apply the above terms and conditions to all trades.</b>
          <small>The details entered above will be considered as the terms and conditions for this job order.</small>
          {note && <small className="tnc-note">{note}</small>}
        </span>
      </label>
    </section>
  );
}

/**
 * The trade row's Agency dropdown (prototype V6.14): overseas agencies that recruit from the trade's nationality.
 * The saved name is kept as an option so an older line still shows its agency.
 */
export const agencyChoices = (db, nationality, current = '') => {
  const list = db.Agencies.filter((a) => a.Division !== 'Domestic' && (!nationality || a.Country === nationality)).map((a) => a.Agency);
  return [...new Set([...(current ? [current] : []), ...list])];
};
/** True when the agency name recruits from the nationality (or the nationality is not chosen yet). */
export const agencyFits = (db, name, nationality) => !name || db.Agencies.some((a) => a.Division !== 'Domestic' && a.Agency === name && (!nationality || a.Country === nationality));
/** The Agencies id behind a chosen name and nationality (stored as "Agency ID"); '' when there is no single match. */
export const agencyIdFor = (db, name, nationality) => {
  const m = name ? db.Agencies.filter((a) => a.Division !== 'Domestic' && a.Agency === name && (!nationality || a.Country === nationality)) : [];
  return m.length === 1 ? m[0].id : '';
};
