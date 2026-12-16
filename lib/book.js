'use strict';
/**
 * Small multi-sheet .xlsx writer used for the official forms (RSMI, stock cards, RIS).
 * A style is { f:[font,size,bold,italic,underline], h, v, w, b:[left,right,top,bottom], n } - the same shape as lib/templates/official-forms.json.
 */
const { zip, esc, colLetter } = require('./xlsx');

class Book {
  constructor() { this.sheets = []; this.fonts = new Map(); this.borders = new Map(); this.fmts = new Map(); this.xfs = new Map(); this.names = new Set(); this.style(null); }
  _id(map, xml) { if (!map.has(xml)) map.set(xml, map.size); return map.get(xml); }
  style(s) {
    s = s || { f: ['Times New Roman', 11, 0, 0, 0], b: [] };
    const [name, size, b, i, u] = s.f;
    const font = this._id(this.fonts, `<font>${b ? '<b/>' : ''}${i ? '<i/>' : ''}${u ? '<u/>' : ''}<sz val="${size}"/><name val="${esc(name)}"/></font>`);
    const side = (tag, v) => (v ? `<${tag} style="${v}"><color auto="1"/></${tag}>` : `<${tag}/>`);
    const [l, r, t, bt] = s.b || [];
    const border = this._id(this.borders, `<border>${side('left', l)}${side('right', r)}${side('top', t)}${side('bottom', bt)}<diagonal/></border>`);
    let fmt = 0;
    if (s.n && s.n !== 'General') { if (s.n === '@') fmt = 49; else { if (!this.fmts.has(s.n)) this.fmts.set(s.n, 170 + this.fmts.size); fmt = this.fmts.get(s.n); } }
    const al = [s.h && s.h !== 'general' ? `horizontal="${s.h}"` : '', s.v ? `vertical="${s.v}"` : '', s.w ? 'wrapText="1"' : '', s.shrink ? 'shrinkToFit="1"' : ''].filter(Boolean).join(' ');
    return this._id(this.xfs, `<xf numFmtId="${fmt}" fontId="${font}" fillId="0" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">${al ? `<alignment ${al}/>` : ''}</xf>`);
  }
  sheet(name, opts = {}) {
    let base = String(name).replace(/[\\/?*[\]:\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').slice(0, 31).trim() || 'Sheet';
    let n = base, k = 2;
    while (this.names.has(n.toLowerCase())) { const t = ` (${k++})`; n = base.slice(0, 31 - t.length) + t; }
    this.names.add(n.toLowerCase());
    const sh = new Sheet(this, n, opts); this.sheets.push(sh); return sh;
  }
  build() {
    const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const sheetXml = this.sheets.map((s, i) => s.xml(i === 0));          // registers the styles in use
    const titles = this.sheets.map((s, i) => (s.opts.repeat ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(s.name.replace(/'/g, "''"))}'!$${s.opts.repeat[0]}:$${s.opts.repeat[1]}</definedName>` : '')).join('');
    const list = (m) => [...m.keys()].join('');
    const styles = `${head}<styleSheet ${ns}>${this.fmts.size ? `<numFmts count="${this.fmts.size}">${[...this.fmts].map(([c, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(c)}"/>`).join('')}</numFmts>` : ''}` +
      `<fonts count="${this.fonts.size}">${list(this.fonts)}</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="${this.borders.size}">${list(this.borders)}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.size}">${list(this.xfs)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    return zip([
      { name: '[Content_Types].xml', data: `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${CT}.styles+xml"/>${this.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.worksheet+xml"/>`).join('')}</Types>` },
      { name: '_rels/.rels', data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: `${head}<workbook ${ns} xmlns:r="${rel}"><sheets>${this.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${titles ? `<definedNames>${titles}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${this.sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: styles },
      ...sheetXml.map((data, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data }))
    ]);
  }
}

class Sheet {
  constructor(book, name, opts) { this.book = book; this.name = name; this.opts = opts; this.rows = []; this.merges = []; }
  /** cells: [{ v, s, f }] where f is a formula and v its computed value. Returns the row number. */
  row(cells, h) { this.rows.push({ cells, h }); return this.rows.length; }
  merge(c1, r1, c2, r2) { if (c1 !== c2 || r1 !== r2) this.merges.push(`${colLetter(c1 - 1)}${r1}:${colLetter(c2 - 1)}${r2}`); }
  xml(active) {
    const o = this.opts;
    const body = this.rows.map((row, ri) => {
      const r = ri + 1;
      const cs = row.cells.map((c, ci) => {
        if (!c) return '';
        const ref = colLetter(ci) + r, s = this.book.style(c.s);
        if (c.f) return `<c r="${ref}" s="${s}"><f>${esc(c.f)}</f><v>${Number(c.v) || 0}</v></c>`;
        if (c.v == null || c.v === '') return `<c r="${ref}" s="${s}"/>`;
        if (typeof c.v === 'number') return `<c r="${ref}" s="${s}"><v>${c.v}</v></c>`;
        const runs = Array.isArray(c.v) ? c.v.map(([t, u]) => `<r><rPr>${c.s.f[2] ? '<b/>' : ''}${c.s.f[3] ? '<i/>' : ''}${u ? '<u/>' : ''}<sz val="${c.s.f[1]}"/><rFont val="${esc(c.s.f[0])}"/></rPr><t xml:space="preserve">${esc(t)}</t></r>`).join('') : `<t xml:space="preserve">${esc(c.v)}</t>`;
        return `<c r="${ref}" s="${s}" t="inlineStr"><is>${runs}</is></c>`;
      }).join('');
      return `<row r="${r}"${row.h ? ` ht="${row.h}" customHeight="1"` : ''}>${cs}</row>`;
    }).join('');
    const m = o.margins || [0.5, 0.5, 0.5, 0.5];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
      `<sheetViews><sheetView workbookViewId="0"${active ? ' tabSelected="1"' : ''}/></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
      `<cols>${o.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData>` +
      `${this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((x) => `<mergeCell ref="${x}"/>`).join('')}</mergeCells>` : ''}` +
      `<printOptions horizontalCentered="1"/><pageMargins left="${m[0]}" right="${m[1]}" top="${m[2]}" bottom="${m[3]}" header="0.2" footer="0.2"/>` +
      `<pageSetup paperSize="${o.paper || 9}" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }
}

module.exports = { Book };
