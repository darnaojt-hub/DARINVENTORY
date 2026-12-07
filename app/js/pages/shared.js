// Pieces reused by several pages
import { html, fmtInt, fmtDate, txnBadge } from '../ui.js';

export const UNITS = ['pc', 'unit', 'set', 'box', 'pack', 'ream', 'bottle', 'gallon', 'liter', 'kg', 'roll', 'pair', 'bundle', 'can', 'cartridge', 'meter'];

export function txnTable(rows, { showItem = true } = {}) {
  return html`<div class="table-wrap"><table class="data">
    <thead><tr><th>Date</th>${showItem ? html`<th>Item</th>` : ''}<th>Type</th><th class="num">Quantity</th><th class="num hide-sm">Balance</th><th class="hide-md">Details</th></tr></thead>
    <tbody>${rows.map((t) => {
      const details = [t.party, t.reference && `Ref: ${t.reference}`, t.remarks].filter(Boolean).join(' · ');
      return html`<tr><td class="nowrap">${fmtDate(t.txn_date)}</td>
        ${showItem ? html`<td class="item-name"><b>${t.name}</b><small class="code">${t.item_code}</small></td>` : ''}
        <td>${txnBadge(t.type)}</td>
        <td class="num"><span class="${t.qty_change >= 0 ? 'pos' : 'neg'}">${t.qty_change > 0 ? '+' : ''}${fmtInt(t.qty_change)}</span> <span class="muted small">${t.unit}</span></td>
        <td class="num hide-sm">${fmtInt(t.qty_before)} &rarr; ${fmtInt(t.qty_after)}</td>
        <td class="hide-md small">${details || html`<span class="muted">-</span>`}</td></tr>`;
    })}</tbody></table></div>`;
}
