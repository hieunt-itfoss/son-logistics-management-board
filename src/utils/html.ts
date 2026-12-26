/** Escaping, clickable entity names/amounts and small shared cells. */
import { hasPermission } from '../middleware/auth';
import type { Role } from '../types';
import { fmtNum, type CcyMap } from './finance';
import { fmtDay } from './dates';
import type { LedgerLot, PayStatus, Rating } from './ledger';
import { overdueDays, payStatus, remainingByCcy } from './ledger';

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JSON safe to inline inside a <script> element. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export interface Links {
  kh(id: string, name: string): string;
  hang(id: string, name: string): string;
  cty(id: string, name: string): string;
  xe(id: string, label: string): string;
  dauMuc(name: string): string;
  money(amount: number, tte: string): string;
  moneyMap(m: CcyMap, sep?: string): string;
}

/** Links only render for roles that may open history pages; others get plain text. */
export function makeLinks(role: Role): Links {
  const open = hasPermission(role, 'doi-tac');
  const link = (href: string, text: string) =>
    open ? `<a href="${esc(href)}" class="htql-link">${text}</a>` : text;
  const named = (base: string, id: string, name: string) =>
    !name ? '—' : id ? link(`${base}/${encodeURIComponent(id)}`, esc(name)) : esc(name);
  const money = (amount: number, tte: string) => {
    const text = `${fmtNum(amount)}&nbsp;<span class="htql-ccy">${esc(tte)}</span>`;
    return amount ? link(`/lich-su/so-tien?so=${amount}&tte=${encodeURIComponent(tte)}`, text) : text;
  };
  return {
    kh: (id, name) => named('/doi-tac/khach-hang', id, name),
    hang: (id, name) => named('/doi-tac/hang', id, name),
    cty: (id, name) => named('/doi-tac/cty-vt', id, name),
    xe: (id, label) => named('/lich-su/xe', id, label),
    dauMuc: (name) => (name ? link(`/lich-su/dau-muc/${encodeURIComponent(name)}`, esc(name)) : '—'),
    money,
    moneyMap: (m, sep = '<br>') => {
      const parts = Object.entries(m).filter(([, v]) => Math.abs(v) > 0.005);
      return parts.length ? parts.map(([t, v]) => money(v, t)).join(sep) : '0';
    },
  };
}

/** Per-currency amounts without links, e.g. for totals. */
export function ccyLines(m: CcyMap, sep = '<br>'): string {
  const parts = Object.entries(m).filter(([, v]) => Math.abs(v) > 0.005);
  return parts.length
    ? parts.map(([t, v]) => `${fmtNum(v)}&nbsp;<span class="htql-ccy">${esc(t)}</span>`).join(sep)
    : '0';
}

export function chip(text: string, tone: 'success' | 'warning' | 'error' | 'primary' | 'neutral'): string {
  return `<span class="htql-tag htql-tag-${tone}">${text}</span>`;
}

const PAY_LABEL: Record<PayStatus, [string, 'success' | 'warning' | 'error' | 'neutral']> = {
  none: ['—', 'neutral'],
  chua: ['Chưa thu', 'error'],
  mot_phan: ['Thu một phần', 'warning'],
  du: ['Đã thu đủ', 'success'],
};

/** Payment status column: state plus what is still owed. */
export function payCell(lot: LedgerLot): string {
  const status = payStatus(lot);
  if (status === 'none') return '—';
  const [label, tone] = PAY_LABEL[status];
  const rest = status === 'du' ? '' : `<div class="htql-sub">còn ${ccyLines(remainingByCcy(lot), ', ')}</div>`;
  return `${chip(label, tone)}${rest}`;
}

/** Payment deadline: days left or days overdue for slips that still have debt. */
export function dueCell(lot: LedgerLot): string {
  const status = payStatus(lot);
  if (status === 'none' || status === 'du') return '—';
  const over = overdueDays(lot);
  const tag =
    over > 0
      ? chip(`Quá hạn ${over} ngày`, over > 60 ? 'error' : 'warning')
      : chip(over === 0 ? 'Đến hạn hôm nay' : `Còn ${-over} ngày`, 'neutral');
  return `${tag}<div class="htql-sub">${fmtDay(lot.dueDate)}</div>`;
}

export function ratingChip(r: Rating): string {
  if (r === 'canhbao') return chip('Cảnh báo', 'error');
  if (r === 'binhthuong') return chip('Bình thường', 'warning');
  return chip('Tốt', 'success');
}
