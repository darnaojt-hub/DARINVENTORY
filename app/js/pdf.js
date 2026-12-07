// Dependency-free PDF writer for report tables (Helvetica, A4, auto landscape, wrapped cells, repeated headers)
const clean = (s) => String(s ?? '')
  .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...')
  .replace(/₱/g, 'PHP ').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
const pdfStr = (s) => clean(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const GREEN = [0.078, 0.325, 0.176], SOFT = [0.863, 0.988, 0.906], GRID = [0.58, 0.64, 0.72];

export function buildPdf(rep, meta, fmt, logo) {
  const landscape = rep.columns.length > 6;
  const W = landscape ? 841.89 : 595.28, H = landscape ? 595.28 : 841.89, M = 36;
  const g = document.createElement('canvas').getContext('2d');
  const measure = (t, size, bold) => { g.font = `${bold ? 'bold ' : ''}${size}px Arial, Helvetica, sans-serif`; return g.measureText(clean(t)).width; };

  const pages = [];
  let ops, y;
  const newPage = () => { ops = []; pages.push(ops); y = M; };
  const col = (c, stroke) => `${c.join(' ')} ${stroke ? 'RG' : 'rg'}`;
  const text = (x, top, str, size = 8, bold = false, align = 'l', color = [0, 0, 0]) => {
    const w = measure(str, size, bold);
    const px = align === 'c' ? x - w / 2 : align === 'r' ? x - w : x;
    ops.push(`${col(color)} BT /${bold ? 'F2' : 'F1'} ${size} Tf ${px.toFixed(2)} ${(H - top).toFixed(2)} Td (${pdfStr(str)}) Tj ET`);
  };
  const rect = (x, top, w, h, fill, stroke = GRID) => {
    if (fill) ops.push(`${col(fill)} ${x.toFixed(2)} ${(H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    if (stroke) ops.push(`${col(stroke, true)} 0.5 w ${x.toFixed(2)} ${(H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  };
  const hline = (x1, x2, top, w = 0.8, color = [0, 0, 0]) => ops.push(`${col(color, true)} ${w} w ${x1.toFixed(2)} ${(H - top).toFixed(2)} m ${x2.toFixed(2)} ${(H - top).toFixed(2)} l S`);

  function wrap(str, width, size, bold, maxLines) {
    const words = clean(str).split(/\s+/).filter(Boolean);
    const lines = []; let cur = '';
    const push = () => { if (cur) lines.push(cur); cur = ''; };
    for (let w of words) {
      while (measure(w, size, bold) > width) {            // break very long words
        let n = w.length; while (n > 1 && measure(w.slice(0, n), size, bold) > width) n--;
        if (cur) push();
        lines.push(w.slice(0, n)); w = w.slice(n);
      }
      const t = cur ? cur + ' ' + w : w;
      if (measure(t, size, bold) <= width) cur = t; else { push(); cur = w; }
    }
    push();
    if (lines.length > maxLines) { lines.length = maxLines; let l = lines[maxLines - 1]; while (l.length && measure(l + '...', size, bold) > width) l = l.slice(0, -1); lines[maxLines - 1] = l + '...'; }
    return lines.length ? lines : [''];
  }

  // ---- column geometry
  const avail = W - 2 * M, totalW = rep.columns.reduce((s, c) => s + c.w, 0);
  const widths = rep.columns.map((c) => (c.w / totalW) * avail);
  const xs = widths.reduce((a, w, i) => (a.push(i ? a[i - 1] + widths[i - 1] : M), a), []);
  const SIZE = landscape ? 8 : 7.5, LH = SIZE + 2.5, PAD = 3;
  const align = (c) => (c.type === 'int' || c.type === 'money' ? 'r' : c.type === 'date' ? 'c' : 'l');
  const cell = (c, v) => (v == null || v === '' ? '' : c.type === 'money' ? fmt.money(v) : c.type === 'int' ? fmt.int(v) : c.type === 'date' ? fmt.date(v) : String(v));

  function drawRow(cells, { header = false, fill = null, bold = false }) {
    const wrapped = cells.map((t, i) => wrap(t, widths[i] - 2 * PAD, SIZE, bold || header, header ? 3 : 4));
    const h = Math.max(...wrapped.map((l) => l.length)) * LH + 2 * PAD - 1;
    if (y + h > H - M - 14) { newPage(); runningHeader(); drawRow(rep.columns.map((c) => c.label), { header: true }); }
    const top = y;
    cells.forEach((_, i) => {
      rect(xs[i], top, widths[i], h, header ? GREEN : fill);
      const c = rep.columns[i], a = header ? 'c' : align(c);
      wrapped[i].forEach((ln, k) => {
        const tx = a === 'l' ? xs[i] + PAD : a === 'r' ? xs[i] + widths[i] - PAD : xs[i] + widths[i] / 2;
        text(tx, top + PAD + SIZE + k * LH - 1, ln, SIZE, bold || header, a, header ? [1, 1, 1] : [0, 0, 0]);
      });
    });
    y += h;
  }
  const runningHeader = () => { text(M, M + 8, rep.title, 8, true, 'l', GREEN); hline(M, W - M, M + 13, 0.5, GRID); y = M + 20; };

  // ---- page 1: official header
  newPage();
  if (logo) ops.push(`q 58 0 0 58 ${M} ${(H - M - 58).toFixed(2)} cm /Im1 Do Q`);
  const head = ['REPUBLIC OF THE PHILIPPINES', 'DEPARTMENT OF AGRARIAN REFORM', 'DAR REGION I'];
  head.forEach((t) => { text(W / 2, y + 9, t, 9, false, 'c'); y += 12; });
  text(W / 2, y + 11, 'GENERAL SERVICES UNIT (GSU)', 11, true, 'c', GREEN); y += 15;
  text(W / 2, y + 10, 'INVENTORY MANAGEMENT REPORT', 10, true, 'c'); y += 14;
  hline(M, W - M, y, 1.6, GREEN); hline(M, W - M, y + 3, 0.5, GREEN); y += 16;
  text(W / 2, y + 10, rep.title.toUpperCase(), 13, true, 'c'); y += 17;
  rep.filters.forEach((f) => { text(W / 2, y + 8, f, 8.5, false, 'c', [0.2, 0.25, 0.33]); y += 11; });
  y += 8;
  text(M, y + 8, 'Date generated:', 8.5, true); text(M + 72, y + 8, meta.generatedText, 8.5); y += 12;
  text(M, y + 8, 'Prepared by:', 8.5, true); text(M + 72, y + 8, meta.preparedBy || '', 8.5); y += 18;

  // ---- table
  drawRow(rep.columns.map((c) => c.label), { header: true });
  if (!rep.rows.length) { rect(M, y, avail, 22, null); text(W / 2, y + 14, 'No records found for the selected filters.', 8.5, false, 'c'); y += 22; }
  rep.rows.forEach((r) => drawRow(rep.columns.map((c) => cell(c, r[c.key])), { fill: r._sub ? SOFT : null, bold: !!r._sub }));
  if (rep.totals) {
    const tv = rep.totals.values;
    const first = rep.columns.findIndex((c) => c.key in tv);
    drawRow(rep.columns.map((c, i) => (i === 0 ? 'TOTAL' : c.key in tv ? cell(c, tv[c.key]) : '')), { fill: SOFT, bold: true });
    void first;
  }
  y += 12;
  const need = 170;
  if (y + need > H - M) { newPage(); runningHeader(); }
  text(M, y + 8, 'Total records:', 8.5, true); text(M + 66, y + 8, String(rep.count), 8.5); y += 16;
  text(M, y + 8, 'Remarks:', 8.5, true); y += 12;
  wrap(meta.remarks || 'None.', avail, 8.5, false, 6).forEach((ln) => { text(M, y + 8, ln, 8.5); y += 11; });
  y += 26;

  // ---- signature block
  const sigW = 210;
  [[M, 'Prepared by:', meta.preparedBy, meta.preparedPosition], [W - M - sigW, 'Noted by:', meta.notedBy, meta.notedPosition]].forEach(([x, lbl, name, pos]) => {
    text(x, y + 8, lbl, 8.5, true);
    hline(x, x + sigW, y + 44, 0.8);
    text(x + sigW / 2, y + 55, name || '', 9, true, 'c');
    text(x + sigW / 2, y + 66, pos || (name ? '' : 'Name and signature'), 8, false, 'c', [0.3, 0.35, 0.4]);
  });

  // ---- footers
  pages.forEach((p, i) => {
    ops = p;
    hline(M, W - M, H - M + 2, 0.4, GRID);
    text(M, H - M + 12, 'DAR-IMS - GSU Inventory Management System', 7, false, 'l', [0.4, 0.45, 0.5]);
    text(W - M, H - M + 12, `Page ${i + 1} of ${pages.length}`, 7, false, 'r', [0.4, 0.45, 0.5]);
  });

  // ---- assemble file
  let out = '%PDF-1.4\n';
  const off = [];
  const obj = (n, body) => { off[n] = out.length; out += `${n} 0 obj\n${body}\nendobj\n`; };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  pages.forEach((p, i) => {
    const content = p.join('\n');
    obj(5 + i * 2, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${logo ? ` /XObject << /Im1 ${5 + pages.length * 2} 0 R >>` : ''} >> /Contents ${6 + i * 2} 0 R >>`);
    obj(6 + i * 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  if (logo) obj(5 + pages.length * 2, `<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.data.length} >>\nstream\n${logo.data}\nendstream`);
  const n = 4 + pages.length * 2 + (logo ? 1 : 0);
  const xref = out.length;
  out += `xref\n0 ${n + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= n; i++) out += `${String(off[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${n + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  return new Blob([bytes], { type: 'application/pdf' });
}
