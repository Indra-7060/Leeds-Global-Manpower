import { useEffect, useId, useRef, useState } from 'react';

/**
 * Client change — Sales CRM → Daily Visits → "Next action": a searchable dropdown with the client's suggestions. The user may
 * pick one or type their own next action; whatever is in the box is saved in the same "Next action" field as before.
 */
export const NEXT_ACTIONS = [
  'Share Company Profile',
  'Collect Manpower Requirements',
  'Discuss Recruitment Terms & Rates',
  'Schedule Meeting with HR / Management',
  'Follow-up for Job Order',
  'Follow-up for Agreement Signing',
];

const Chevron = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
);

export function NextAction({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false); // filter only after the user types; opening shows every suggestion
  const [active, setActive] = useState(-1);
  const box = useRef(null), input = useRef(null);
  const listId = useId();

  const q = (value || '').trim().toLowerCase();
  const shown = typed && q ? NEXT_ACTIONS.filter((s) => s.toLowerCase().includes(q)) : NEXT_ACTIONS;

  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const show = () => { setTyped(false); setActive(-1); setOpen(true); };
  const pick = (s) => { onChange(s); setOpen(false); setTyped(false); input.current?.focus(); };
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(); else setActive((i) => Math.min(i + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && open && active >= 0 && shown[active]) { e.preventDefault(); pick(shown[active]); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); } // closes the list, not the form
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className="na-box" ref={box}>
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Select or type next action"
        maxLength={300}
        value={value || ''}
        onClick={() => !open && show()}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setActive(-1); setOpen(true); }}
        onKeyDown={key}
      />
      <button type="button" className="na-toggle" tabIndex={-1} aria-label="Show next action suggestions"
        onClick={(e) => { e.preventDefault(); if (open) setOpen(false); else { show(); input.current?.focus(); } }}><Chevron /></button>
      {open && (
        <ul className="na-list" id={listId} role="listbox">
          {shown.map((s, i) => (
            <li key={s} role="option" aria-selected={s === value} className={`${i === active ? 'na-active' : ''}${s === value ? ' na-chosen' : ''}`}
              onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); pick(s); }} onMouseEnter={() => setActive(i)}>{s}</li>
          ))}
          {!shown.length && <li className="na-custom" aria-disabled="true">No matching suggestion — your text will be saved as the next action</li>}
        </ul>
      )}
    </div>
  );
}
