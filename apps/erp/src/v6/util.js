/** Small helpers of the V6.14 screens (same rules as the client's prototype). */
export const num = (x) => Number(x) || 0;
export const fmt = (x) => Number(x).toLocaleString('en-US');
export const val = (r, k) => (r?.[k] ?? '') === null ? '' : String(r?.[k] ?? '');
export const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Today in Qatar as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
export const wDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? new Date(s + 'T00:00:00Z') : null);
/** Adds whole calendar months (end-of-month safe), '' for an invalid date. */
export function addMonths(s, m) {
  const d = wDate(s);
  if (!d || isNaN(d)) return '';
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + m);
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, end));
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from, to) => Math.ceil((wDate(to) - wDate(from)) / 86400000);

export function downloadBlob(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const csvCell = (x) => '"' + String(x ?? '').replaceAll('"', '""') + '"';
export const toCsv = (rows, eol = '\r\n') => rows.map((r) => r.map(csvCell).join(',')).join(eol);
export const downloadCsv = (name, rows, eol) => downloadBlob(name, new Blob([toCsv(rows, eol)], { type: 'text/csv' }));
export const downloadText = (name, text) => downloadBlob(name, new Blob([text], { type: 'text/csv' }));

/** CSV parser of the prototype (quoted cells, doubled quotes, CRLF). */
export function parseCsv(t) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '"') { if (quoted && t[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if (c === '\n' && !quoted) { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Reads the first worksheet of an .xlsx file in the browser (ZIP + worksheet XML), as the prototype does. */
export async function readWorkbook(file) {
  const b = await file.arrayBuffer(), v = new DataView(b), u = new Uint8Array(b), dec = new TextDecoder();
  let e = b.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw Error('Invalid XLSX archive');
  let pos = v.getUint32(e + 16, true); const files = {};
  for (let i = 0; i < v.getUint16(e + 10, true); i++) {
    const method = v.getUint16(pos + 10, true), size = v.getUint32(pos + 20, true), nl = v.getUint16(pos + 28, true), xl = v.getUint16(pos + 30, true), cl = v.getUint16(pos + 32, true), off = v.getUint32(pos + 42, true);
    const name = dec.decode(u.slice(pos + 46, pos + 46 + nl)), start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    let data = u.slice(start, start + size);
    if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else if (method !== 0) throw Error('Unsupported ZIP compression');
    files[name] = dec.decode(data);
    pos += 46 + nl + xl + cl;
  }
  const xml = (x) => new DOMParser().parseFromString(x, 'application/xml'), nodes = (x, t) => [...x.getElementsByTagNameNS('*', t)];
  const ss = files['xl/sharedStrings.xml'] ? nodes(xml(files['xl/sharedStrings.xml']), 'si').map((n) => nodes(n, 't').map((t) => t.textContent).join('')) : [];
  const sheet = Object.keys(files).find((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k));
  if (!sheet) throw Error('No worksheet');
  return nodes(xml(files[sheet]), 'row').map((r) => {
    const a = [];
    for (const c of nodes(r, 'c')) {
      let j = 0;
      for (const ch of c.getAttribute('r').match(/^[A-Z]+/)[0]) j = j * 26 + ch.charCodeAt(0) - 64;
      const v = nodes(c, 'v')[0]?.textContent || '';
      a[j - 1] = c.getAttribute('t') === 's' ? ss[Number(v)] : c.getAttribute('t') === 'inlineStr' ? nodes(c, 't').map((t) => t.textContent).join('') : v;
    }
    return a;
  });
}

/** Writes a one-sheet uncompressed .xlsx (inline strings), as the prototype does. */
export function downloadXlsx(name, rows) {
  const enc = new TextEncoder(), xml = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const col = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Accounts" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + rows.map((r, i) => `<row r="${i + 1}">` + r.map((v, j) => `<c r="${col(j)}${i + 1}" t="inlineStr"><is><t>${xml(v)}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>',
  };
  const parts = [], central = []; let offset = 0, cs = 0;
  const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let j = 0; j < 8; j++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); } return (c ^ -1) >>> 0; };
  for (const [n, t] of Object.entries(files)) {
    const a = enc.encode(n), b = enc.encode(t), h = new Uint8Array(30), v = new DataView(h.buffer), z = crc(b);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint32(14, z, true); v.setUint32(18, b.length, true); v.setUint32(22, b.length, true); v.setUint16(26, a.length, true);
    parts.push(h, a, b);
    const ch = new Uint8Array(46), w = new DataView(ch.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint32(16, z, true); w.setUint32(20, b.length, true); w.setUint32(24, b.length, true); w.setUint16(28, a.length, true); w.setUint32(42, offset, true);
    central.push(ch, a); cs += 46 + a.length; offset += 30 + a.length + b.length;
  }
  const end = new Uint8Array(22), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, central.length / 2, true); v.setUint16(10, central.length / 2, true); v.setUint32(12, cs, true); v.setUint32(16, offset, true);
  downloadBlob(name.endsWith('.xlsx') ? name : name + '.xlsx', new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}
