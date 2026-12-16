'use strict';
/**
 * Minimal, dependency-free .xlsx writer (OOXML in a ZIP built with node:zlib).
 * Produces a formatted report sheet: government header, table, totals, remarks and signature block.
 */
const zlib = require('node:zlib');
const { fmtDate } = require('./reports');

const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colLetter = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

// ---- ZIP writer ----
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

// ---- styles ----
// xf indexes used below
const S = { DEFAULT: 0, HEAD: 1, TITLE: 2, TH: 3, TEXT: 4, INT: 5, MONEY: 6, TOT_LABEL: 7, TOT_INT: 8, TOT_MONEY: 9, BOLD: 10, CENTER: 11, SIGLINE: 12, WRAP: 13, SUB_TEXT: 14, SUB_INT: 15, SUB_MONEY: 16, SIGCAP: 17 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;₱&quot;#,##0.00"/></numFmts>
<fonts count="4">
<font><sz val="10"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="13"/><color rgb="FF14532D"/><name val="Calibri"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF14532D"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FF94A3B8"/></left><right style="thin"><color rgb="FF94A3B8"/></right><top style="thin"><color rgb="FF94A3B8"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FF000000"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="18">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="3" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="3" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const HEADER_LINES = [
  'REPUBLIC OF THE PHILIPPINES', 'DEPARTMENT OF AGRARIAN REFORM', 'DAR REGION I', 'GENERAL SERVICES UNIT (GSU)', 'INVENTORY MANAGEMENT REPORT'
];

function build(report, meta) {
  const cols = report.columns;
  const n = cols.length;
  const rows = []; // each: { cells: [{v,t,s}], h?: height }
  const merges = [];
  const cell = (v, s = S.DEFAULT, t) => ({ v, s, t: t || (typeof v === 'number' ? 'n' : 's') });
  const pushRow = (cells, h) => { rows.push({ cells, h }); return rows.length; };
  const mergeRow = (text, s, h) => {
    const r = pushRow([cell(text, s)], h);
    if (n > 1) merges.push(`A${r}:${colLetter(n - 1)}${r}`);
  };

  HEADER_LINES.forEach((t, i) => mergeRow(t, i === 4 ? S.TITLE : S.HEAD, i === 4 ? 20 : undefined));
  pushRow([]);
  mergeRow(report.title.toUpperCase(), S.TITLE, 20);
  report.filters.forEach((f) => mergeRow(f, S.HEAD));
  pushRow([]);
  pushRow([cell('Date generated:', S.BOLD), cell(meta.generatedText, S.DEFAULT)]);
  pushRow([cell('Prepared by:', S.BOLD), cell(meta.preparedBy || '', S.DEFAULT)]);
  pushRow([]);

  // table header
  pushRow(cols.map((c) => cell(c.label, S.TH)), 30);

  const typeStyle = { text: S.TEXT, date: S.CENTER, int: S.INT, money: S.MONEY };
  const subStyle = { text: S.SUB_TEXT, date: S.SUB_TEXT, int: S.SUB_INT, money: S.SUB_MONEY };
  for (const r of report.rows) {
    pushRow(cols.map((c) => {
      const v = r[c.key];
      const st = (r._sub ? subStyle : typeStyle)[c.type];
      if (c.type === 'int' || c.type === 'money') return v == null || v === '' ? cell('', st) : cell(Number(v), st);
      if (c.type === 'date') return cell(v ? fmtDate(v) : '', st);
      return cell(v == null ? '' : String(v), st);
    }));
  }
  if (!report.rows.length) {
    const r = pushRow([cell('No records found for the selected filters.', S.CENTER)]);
    merges.push(`A${r}:${colLetter(n - 1)}${r}`);
  }
  if (report.totals) {
    const tv = report.totals.values;
    const first = cols.findIndex((c) => c.key in tv);
    const cells = [];
    for (let i = 0; i < n; i++) {
      const c = cols[i];
      if (i === 0) cells.push(cell(first > 0 ? 'TOTAL' : '', S.TOT_LABEL));
      else if (c.key in tv) cells.push(cell(Number(tv[c.key]), c.type === 'money' ? S.TOT_MONEY : S.TOT_INT));
      else cells.push(cell('', S.TOT_LABEL));
    }
    const r = pushRow(cells);
    if (first > 1) merges.push(`A${r}:${colLetter(first - 1)}${r}`);
  }
  pushRow([cell('Total records:', S.BOLD), cell(report.count, S.DEFAULT)]);
  pushRow([]);
  pushRow([cell('Remarks:', S.BOLD)]);
  const rr = pushRow([cell(meta.remarks || 'None.', S.WRAP)], meta.remarks ? Math.max(15, Math.ceil(meta.remarks.length / 110) * 14) : undefined);
  merges.push(`A${rr}:${colLetter(n - 1)}${rr}`);
  pushRow([]); pushRow([]);

  // signature block (three signatories across the sheet)
  const sig = [
    ['Prepared by:', meta.preparedBy, meta.preparedPosition],
    ['Noted by:', meta.notedBy, meta.notedPosition]
  ];
  const span = Math.max(1, Math.floor(n / 3));
  const lblRow = [], nameRow = [], posRow = [];
  let sigCols = [];
  sig.forEach((s, k) => sigCols.push(k === 0 ? 0 : n - span));
  const blank = () => Array.from({ length: n }, () => cell('', S.DEFAULT));
  const L = blank(), N = blank(), P = blank();
  sig.forEach((s, k) => {
    const c = sigCols[k];
    L[c] = cell(s[0], S.BOLD);
    N[c] = cell(s[1] || '', S.SIGLINE);
    P[c] = cell(s[2] || '', S.SIGCAP);
  });
  const rL = pushRow(L); pushRow([], 26); const rN = pushRow(N); const rP = pushRow(P);
  sigCols.forEach((c) => {
    if (span > 1) { merges.push(`${colLetter(c)}${rN}:${colLetter(c + span - 1)}${rN}`); merges.push(`${colLetter(c)}${rP}:${colLetter(c + span - 1)}${rP}`); }
  });
  void rL; void lblRow; void nameRow; void posRow;

  // column widths: scale weights to ~120 characters wide
  const totalW = cols.reduce((s, c) => s + c.w, 0);
  const widths = cols.map((c) => Math.max(8, Math.round((c.w / totalW) * 125)));

  let sheetData = '';
  rows.forEach((row, ri) => {
    const r = ri + 1;
    let cs = '';
    row.cells.forEach((c, ci) => {
      const ref = colLetter(ci) + r;
      if (c.t === 'n') cs += `<c r="${ref}" s="${c.s}"><v>${c.v}</v></c>`;
      else if (c.v === '' || c.v == null) cs += `<c r="${ref}" s="${c.s}"/>`;
      else cs += `<c r="${ref}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
    });
    sheetData += `<row r="${r}"${row.h ? ` ht="${row.h}" customHeight="1"` : ''}>${cs}</row>`;
  });

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${sheetData}</sheetData>
<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${n > 6 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const sheetName = esc(report.title.replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31));
  return zip([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    { name: 'xl/worksheets/sheet1.xml', data: sheet }
  ]);
}

module.exports = { build, zip, esc, colLetter };
