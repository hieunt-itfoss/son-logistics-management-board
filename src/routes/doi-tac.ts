/** Đối tác: lists, history pages and printable debt reports for customers, suppliers and carriers. */
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import {
  btnPrimary,
  btnDanger,
  btnSecondary,
  modalShell,
  modalFooterSplit,
  formGroup,
  input,
  searchSelect,
  textarea,
  searchField,
  tableActions,
} from '../utils/ui';
import { addCcy, fmtNum, type CcyMap } from '../utils/finance';
import { ccyLines, chip, esc, makeLinks, ratingChip, type Links } from '../utils/html';
import { inRange, rangeFor } from '../utils/date-range';
import { daysBetween, fmtDay, todayStr } from '../utils/dates';
import { breakdownTable, historyView, loadSlips, lotTable, payableTable, slipTable, type Stat } from '../utils/history';
import {
  hasDebt,
  loadCarrierLedger,
  loadLedger,
  payableRemaining,
  rating,
  remainingByCcy,
  remainingOf,
  summarize,
  summarizeByCustomer,
  summarizeCustomer,
  type CarrierLedger,
  type DebtSummary,
  type Ledger,
  type LedgerLot,
} from '../utils/ledger';
import { STORAGE_FEE_PLN, billedThrough, unbilledDays } from '../utils/storage-fee';
import { DAU_MUC_PHI_KHO } from '../utils/dau-muc';
import { khongDau } from '../utils';

export const doiTacRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Ctx = Context<{ Bindings: Env; Variables: AppVariables }>;


const SORTS = [
  { value: 'abc', label: 'Tên A → Z' },
  { value: 'noPLN', label: 'Nợ nhiều nhất (PLN)' },
  { value: 'noEUR', label: 'Nợ nhiều nhất (EUR)' },
  { value: 'dauMuc', label: 'Đầu mục vận tải' },
  { value: 'noLau', label: 'Nợ lâu nhất' },
];

interface KhachRow {
  id: string; ma_kh: string; ten: string; nip: string; dia_chi: string; sdt: string; han_tt: number;
  ghi_chu: string; danh_gia_manual: string; bang_gia_ds: string; tien_te: string | null;
}

interface CtyRow {
  id: string; ten: string; ten_ngan: string | null; nip: string | null; dia_chi: string | null;
  sdt: string | null; email: string | null; ghi_chu: string | null; xe_count: number;
}

interface PartnerDebt {
  id: string;
  name: string;
  dauMuc: string;
  net: CcyMap;
  oldestDays: number;
  lastPayment: string;
}

/** The đầu mục holding most of a partner's open debt, or of its slips when nothing is owed. */
function mainDauMuc(entries: { dauMuc: string; open: boolean }[]): string {
  const pool = entries.some((e) => e.open) ? entries.filter((e) => e.open) : entries;
  const count = new Map<string, number>();
  for (const e of pool) count.set(e.dauMuc, (count.get(e.dauMuc) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

function sortPartners<T extends PartnerDebt>(rows: T[], sort: string): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, 'vi');
  return [...rows].sort((a, b) => {
    if (sort === 'noPLN') return (b.net.PLN || 0) - (a.net.PLN || 0) || byName(a, b);
    if (sort === 'noEUR') return (b.net.EUR || 0) - (a.net.EUR || 0) || byName(a, b);
    if (sort === 'dauMuc') return (a.dauMuc || '~').localeCompare(b.dauMuc || '~', 'vi') || byName(a, b);
    if (sort === 'noLau') return b.oldestDays - a.oldestDays || byName(a, b);
    return byName(a, b);
  });
}

function matches(search: string, ...values: (string | null | undefined)[]): boolean {
  if (!search) return true;
  return khongDau(values.join(' ')).includes(khongDau(search));
}

async function customerRows(db: D1Database, ledger: Ledger, search: string, sort: string) {
  const { results } = await db.prepare('SELECT * FROM khach_hang').all<KhachRow>();
  const summaries = summarizeByCustomer(ledger);
  const lotsByKh = new Map<string, LedgerLot[]>();
  for (const l of ledger.lots) (lotsByKh.get(l.khId) ?? lotsByKh.set(l.khId, []).get(l.khId)!).push(l);
  const today = todayStr();
  const billed = billedThrough(ledger);

  const rows = results
    .filter((k) => matches(search, k.ten, k.ma_kh, k.nip, k.sdt))
    .map((kh) => {
      const lots = lotsByKh.get(kh.id) || [];
      const sum: DebtSummary = summaries.get(kh.id) || summarize([], []);
      let stock = 0;
      let phiKho = 0;
      const owedVT: CcyMap = {};
      const owedTH: CcyMap = {};
      const owedFee: CcyMap = {};
      for (const l of lots) {
        if (remainingOf(l, 'vantai') > 0) addCcy(owedVT, l.tteVT, remainingOf(l, 'vantai'));
        if (l.dauMuc === DAU_MUC_PHI_KHO && remainingOf(l, 'vantai') > 0) addCcy(owedFee, l.tteVT, remainingOf(l, 'vantai'));
        if (remainingOf(l, 'tienhang') > 0) addCcy(owedTH, l.tteTH, remainingOf(l, 'tienhang'));
        const left = l.soKien - l.daTra;
        if (left <= 0) continue;
        stock += left;
        phiKho += left * STORAGE_FEE_PLN * unbilledDays(l, billed, today);
      }
      return {
        id: kh.id,
        name: kh.ten,
        kh,
        sum,
        owedVT,
        owedTH,
        owedFee,
        stock,
        phiKho,
        dauMuc: mainDauMuc(lots.filter((l) => l.dauMuc !== DAU_MUC_PHI_KHO).map((l) => ({ dauMuc: l.dauMuc, open: hasDebt(l) }))),
        net: sum.net,
        oldestDays: sum.oldestDebtDays,
        lastPayment: sum.lastPayment,
      };
    });
  return sortPartners(rows, sort);
}

async function carrierRows(db: D1Database, carrier: CarrierLedger, search: string, sort: string) {
  const { results } = await db
    .prepare('SELECT cvt.*, (SELECT COUNT(*) FROM xe x WHERE x.cty_vt_id = cvt.id) AS xe_count FROM cty_van_tai cvt')
    .all<CtyRow>();
  const paidTrips = await db
    .prepare("SELECT cty_vt_id AS id, MAX(ngay_thanh_toan) AS ngay FROM chuyen_xe WHERE da_thanh_toan = 1 AND cty_vt_id <> '' GROUP BY cty_vt_id")
    .all<{ id: string; ngay: string }>();
  const today = todayStr();
  const rows = results
    .filter((r) => matches(search, r.ten, r.ten_ngan, r.nip, r.sdt, r.dia_chi))
    .map((cty) => {
      const items = carrier.items.filter((p) => p.ctyId === cty.id);
      const total: CcyMap = {};
      const paid: CcyMap = {};
      const net: CcyMap = {};
      let oldest = '';
      for (const p of items) {
        addCcy(total, p.tte, p.amount);
        addCcy(paid, p.tte, p.paid);
        const left = payableRemaining(p);
        if (left <= 0) continue;
        addCcy(net, p.tte, left);
        if (p.ngay && (!oldest || p.ngay < oldest)) oldest = p.ngay;
      }
      const lastPayment = [
        ...carrier.payments.filter((p) => p.ctyId === cty.id).map((p) => p.ngay),
        paidTrips.results.find((t) => t.id === cty.id)?.ngay || '',
      ].sort().pop() || '';
      return {
        id: cty.id,
        name: cty.ten_ngan || cty.ten,
        cty,
        total,
        paid,
        net,
        dauMuc: mainDauMuc(items.map((p) => ({ dauMuc: p.dauMuc, open: payableRemaining(p) > 0 }))),
        oldestDays: oldest ? Math.max(0, daysBetween(oldest, today)) : 0,
        lastPayment,
      };
    });
  return sortPartners(rows, sort);
}

function subTabPills(sub: string, khCount: number, hangCount: number, ctyCount: number): string {
  const pill = (key: string, label: string, count: number) =>
    `<a href="/doi-tac?sub=${key}" class="htql-pill${sub === key ? ' htql-pill-active' : ''}">${label} (${count})</a>`;
  return `<div class="htql-pills mb-2">${pill('khach', 'Khách', khCount)}${pill('hang', 'Hãng', hangCount)}${pill('cty', 'Công ty VT', ctyCount)}</div>`;
}

function listToolbar(sub: string, sort: string, search: string, buttons: string, sortable: boolean, sorts = SORTS): string {
  return `<div class="flex flex-wrap items-center gap-2 mb-2">
    ${buttons}
    <form method="GET" action="/doi-tac" class="flex flex-wrap items-center gap-2 ml-auto">
      <input type="hidden" name="sub" value="${sub}">
      ${sortable ? searchSelect({ name: 'sort', onchange: 'this.form.submit()', class: 'w-[13rem] shrink-0', value: sort, placeholder: 'Sắp xếp', options: sorts }) : ''}
      ${searchField({ value: esc(search), placeholder: 'Tìm tên, mã, SĐT...', auto: true })}
    </form>
  </div>`;
}

const printLink = (query: string, label: string) =>
  `<a href="/doi-tac/in-cong-no?${query}" target="_blank" class="btn-outline border-bordergray text-link dark:text-darklink text-sm">${label}</a>`;

function listTable(name: string, head: string[], rows: string[], totals: string): string {
  const th = head.map((h) => `<th${h.startsWith('#') ? ' class="htql-num"' : ''}>${h.replace(/^#/, '')}</th>`).join('');
  return `<div class="card"><div class="card-body"><div class="overflow-x-auto"><table class="htql-table min-w-full w-full text-sm" data-table="${name}">
    <thead><tr>${th}</tr></thead>
    <tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="htql-dt-empty">Không có dữ liệu</td></tr>`}${totals}</tbody>
  </table></div></div></div>`;
}

async function renderKhachList(db: D1Database, sort: string, search: string, links: Links): Promise<string> {
  const ledger = await loadLedger(db);
  const list = await customerRows(db, ledger, search, sort);
  const tNet: CcyMap = {};
  const tVT: CcyMap = {};
  const tTH: CcyMap = {};
  const tCredit: CcyMap = {};
  let tPhiKho = 0;

  const rows = list.map((r) => {
    const { kh, sum } = r;
    // Accrued storage fees are not debt until they are billed.
    const total = r.net;
    for (const [t, v] of Object.entries(total)) addCcy(tNet, t, v);
    for (const [t, v] of Object.entries(r.owedVT)) addCcy(tVT, t, v);
    for (const [t, v] of Object.entries(r.owedTH)) addCcy(tTH, t, v);
    for (const [t, v] of Object.entries(sum.credit)) addCcy(tCredit, t, v);
    tPhiKho += r.phiKho;
    // The reconciliation text lists billed storage fees on their own line.
    const noVT: CcyMap = { ...r.owedVT };
    for (const [t, v] of Object.entries(r.owedFee)) {
      noVT[t] = (noVT[t] || 0) - v;
      if (Math.abs(noVT[t]) < 0.001) delete noVT[t];
    }
    const dsData = { ten: kh.ten, ma: kh.ma_kh, sdt: kh.sdt || '', noVT, noKho: r.owedFee, noTH: r.owedTH, ung: sum.credit, tong: total };
    const owes = Object.values(total).some((v) => v > 0);
    return `<tr>
      <td><input type="checkbox" class="kh-check rounded border-bordergray" value="${esc(kh.id)}" data-ds="${esc(JSON.stringify(dsData))}"></td>
      <td class="font-mono">${esc(kh.ma_kh)}</td>
      <td class="whitespace-nowrap">${links.kh(kh.id, kh.ten)}</td>
      <td class="whitespace-nowrap">${links.dauMuc(r.dauMuc)}</td>
      <td>${ratingChip(rating(kh.danh_gia_manual, sum.maxOverdue))}</td>
      <td class="htql-num font-semibold ${owes ? 'text-error' : ''}" data-sort="${total.PLN || 0}">${ccyLines(total)}</td>
      <td class="htql-num">${ccyLines(r.owedVT)}</td>
      <td class="htql-num">${ccyLines(r.owedTH)}</td>
      <td class="htql-num">${ccyLines(sum.credit)}</td>
      <td class="htql-num">${r.oldestDays ? `${r.oldestDays} ngày` : '—'}</td>
      <td>${sum.maxOverdue > 0 ? chip(`${sum.maxOverdue} ngày`, sum.maxOverdue > 60 ? 'error' : 'warning') : '—'}</td>
      <td data-sort="${r.lastPayment}">${r.lastPayment ? fmtDay(r.lastPayment) : '—'}</td>
      <td class="htql-num">${r.stock || '0'}</td>
      <td class="htql-num">${r.phiKho ? `${fmtNum(r.phiKho)} PLN` : ''}</td>
      <td class="htql-num">${kh.han_tt || 30}d</td>
      <td class="htql-num">${esc(kh.bang_gia_ds)}</td>
      <td>${esc(kh.nip)}</td>
      <td>${tableActions(`openKhModal('${esc(kh.id)}')`)}</td>
    </tr>`;
  });
  const totals = `<tr class="htql-dt-totals font-semibold"><td></td><td colspan="4">Tổng ${list.length} khách</td><td class="htql-num text-error">${ccyLines(tNet)}</td><td class="htql-num">${ccyLines(tVT)}</td><td class="htql-num">${ccyLines(tTH)}</td><td class="htql-num">${ccyLines(tCredit)}</td><td colspan="4"></td><td class="htql-num">${tPhiKho ? `${fmtNum(tPhiKho)} PLN` : ''}</td><td colspan="4"></td></tr>`;

  return `${listToolbar('khach', sort, search, `${btnPrimary('Khách mới', { icon: 'solar:add-circle-linear', onclick: 'openKhModal()' })}
      ${printLink(`loai=khach&q=${encodeURIComponent(search)}&sort=${encodeURIComponent(sort)}`, 'In công nợ danh sách')}`, true)}
    ${listTable('doi-tac-khach', ['<input type="checkbox" id="khSelectAll" class="rounded border-bordergray" title="Chọn tất cả">', 'Mã', 'Tên', 'Đầu mục', 'Đánh giá', '#Tổng nợ', '#Nợ VT', '#Nợ TH', '#Tiền ứng', '#Nợ lâu nhất', 'Quá hạn', 'TT gần nhất', '#Tồn kho', '#Phí kho chưa tính', '#Hạn', '#Đơn giá', 'NIP', ''], rows, totals)}
    ${bulkBar('kh', 'khách', `<button type="button" onclick="khBulkDoiSoat('copy')" class="htql-pill">Copy đối soát</button>
      <button type="button" onclick="khBulkDoiSoat('print')" class="htql-pill">In đồng loạt</button>
      <button type="button" onclick="khBulkViber()" class="htql-pill">Mở Viber</button>`)}
    ${KH_BULK_SCRIPT}
    ${bulkScript('kh', 'khách', '/doi-tac/api/khach-hang/')}`;
}

async function renderHangList(db: D1Database, search: string, links: Links): Promise<string> {
  const [hang, ledger] = await Promise.all([
    db.prepare("SELECT * FROM hang WHERE id <> 'H-NONE' ORDER BY ten").all<{ id: string; ten: string; nuoc: string | null; dia_chi: string | null }>(),
    loadLedger(db),
  ]);
  const total: CcyMap = {};
  const list = hang.results.filter((h) => matches(search, h.ten, h.nuoc));
  const rows = list.map((h) => {
    const lots = ledger.lots.filter((l) => l.hangId === h.id);
    const bought: CcyMap = {};
    for (const l of lots) if (l.th > 0) addCcy(bought, l.tteTH, l.th);
    for (const [t, v] of Object.entries(bought)) addCcy(total, t, v);
    return `<tr>
      <td><input type="checkbox" class="hang-check rounded border-bordergray" value="${esc(h.id)}"></td>
      <td class="font-mono text-bodytext">${esc(h.id)}</td>
      <td class="whitespace-nowrap">${links.hang(h.id, h.ten)}</td>
      <td>${esc(h.nuoc)}</td>
      <td>${esc(h.dia_chi)}</td>
      <td class="htql-num">${lots.length}</td>
      <td class="htql-num">${ccyLines(bought)}</td>
      <td>${tableActions(`openHangModal('${esc(h.id)}')`)}</td>
    </tr>`;
  });
  const totals = `<tr class="htql-dt-totals font-semibold"><td></td><td colspan="5">Tổng tiền hàng qua ${list.length} hãng</td><td class="htql-num">${ccyLines(total)}</td><td></td></tr>`;
  return `${listToolbar('hang', 'abc', search, btnPrimary('Hãng mới', { icon: 'solar:add-circle-linear', onclick: 'openHangModal()' }), false)}
    ${listTable('doi-tac-hang', ['<input type="checkbox" id="hangSelectAll" class="rounded border-bordergray" title="Chọn tất cả">', 'Mã', 'Tên', 'Nước', 'Địa chỉ', '#Phiếu', '#Tổng tiền hàng', ''], rows, totals)}
    ${bulkBar('hang', 'hãng', '')}
    ${bulkScript('hang', 'hãng', '/doi-tac/api/hang/')}`;
}

const DEBT_SORTS = ['noPLN', 'noEUR', 'noLau'];

async function renderCtyList(db: D1Database, sort: string, search: string, links: Links, canCost: boolean): Promise<string> {
  const carrier = await loadCarrierLedger(db);
  // Sorting by what we owe would reveal the ranking of hidden amounts.
  const order = !canCost && DEBT_SORTS.includes(sort) ? 'abc' : sort;
  const list = await carrierRows(db, carrier, search, order);
  const tTotal: CcyMap = {};
  const tPaid: CcyMap = {};
  const tNet: CcyMap = {};
  const rows = list.map((r) => {
    for (const [t, v] of Object.entries(r.total)) addCcy(tTotal, t, v);
    for (const [t, v] of Object.entries(r.paid)) addCcy(tPaid, t, v);
    for (const [t, v] of Object.entries(r.net)) addCcy(tNet, t, v);
    const owes = Object.values(r.net).some((v) => v > 0);
    return `<tr>
      <td><input type="checkbox" class="cty-check rounded border-bordergray" value="${esc(r.id)}"></td>
      <td class="font-mono text-bodytext">${esc(r.id)}</td>
      <td>${links.cty(r.id, r.name)}${r.cty.ten_ngan ? `<div class="htql-sub">${esc(r.cty.ten)}</div>` : ''}</td>
      <td class="whitespace-nowrap">${links.dauMuc(r.dauMuc)}</td>
      ${canCost ? `<td class="htql-num">${ccyLines(r.total)}</td>
      <td class="htql-num text-success">${ccyLines(r.paid)}</td>
      <td class="htql-num font-semibold ${owes ? 'text-error' : ''}" data-sort="${r.net.PLN || 0}">${ccyLines(r.net)}</td>
      <td class="htql-num">${r.oldestDays ? `${r.oldestDays} ngày` : '—'}</td>` : ''}
      <td data-sort="${r.lastPayment}">${r.lastPayment ? fmtDay(r.lastPayment) : '—'}</td>
      <td class="htql-num">${r.cty.xe_count}</td>
      <td>${esc(r.cty.nip)}</td>
      <td>${esc(r.cty.sdt)}</td>
      <td>${tableActions(`openCtyModal('${esc(r.id)}')`)}</td>
    </tr>`;
  });
  const totals = `<tr class="htql-dt-totals font-semibold"><td></td><td colspan="3">Tổng ${list.length} công ty</td>${canCost ? `<td class="htql-num">${ccyLines(tTotal)}</td><td class="htql-num text-success">${ccyLines(tPaid)}</td><td class="htql-num text-error">${ccyLines(tNet)}</td><td colspan="6"></td>` : '<td colspan="5"></td>'}</tr>`;
  return `${listToolbar('cty', order, search, `${btnPrimary('Cty VT mới', { icon: 'solar:add-circle-linear', onclick: 'openCtyModal()' })}
      ${canCost ? printLink(`loai=cty&q=${encodeURIComponent(search)}&sort=${encodeURIComponent(order)}`, 'In công nợ danh sách') : ''}`, true, canCost ? SORTS : SORTS.filter((s) => !DEBT_SORTS.includes(s.value)))}
    ${listTable('doi-tac-cty', ['<input type="checkbox" id="ctySelectAll" class="rounded border-bordergray" title="Chọn tất cả">', 'Mã', 'Tên', 'Đầu mục', ...(canCost ? ['#Phải trả', '#Đã trả', '#Còn nợ', '#Nợ lâu nhất'] : []), 'TT gần nhất', '#Xe', 'NIP', 'SĐT', ''], rows, totals)}
    ${bulkBar('cty', 'cty', '')}
    ${bulkScript('cty', 'cty', '/doi-tac/api/cty-vt/')}`;
}

function bulkBar(prefix: string, noun: string, extra: string): string {
  return `<div id="${prefix}BulkBar" class="hidden htql-bulkbar flex flex-wrap items-center gap-2 py-2">
    <span id="${prefix}BulkCount" class="font-semibold">0 ${noun} đã chọn:</span>
    ${extra}
    <button type="button" onclick="${prefix}BulkDelete()" class="htql-pill text-error">Xoá</button>
    <button type="button" onclick="${prefix}ClearSel()" class="htql-pill ml-auto">Bỏ chọn</button>
  </div>`;
}

function bulkScript(prefix: string, noun: string, api: string): string {
  return `<script>
  (function(){
    function selected(){ return Array.from(document.querySelectorAll('.${prefix}-check:checked')); }
    function updateBar(){
      var s=selected(), bar=document.getElementById('${prefix}BulkBar');
      bar.classList.toggle('hidden', !s.length);
      document.getElementById('${prefix}BulkCount').textContent=s.length+' ${noun} đã chọn:';
    }
    document.addEventListener('change',function(e){
      if(e.target.id==='${prefix}SelectAll') document.querySelectorAll('.${prefix}-check').forEach(function(cb){cb.checked=e.target.checked;});
      if(e.target.id==='${prefix}SelectAll' || e.target.classList.contains('${prefix}-check')) updateBar();
    });
    window.${prefix}ClearSel=function(){ document.querySelectorAll('.${prefix}-check,#${prefix}SelectAll').forEach(function(cb){cb.checked=false;}); updateBar(); };
    window.${prefix}BulkDelete=async function(){
      var s=selected(); if(!s.length||!(await htqlConfirm('Xoá '+s.length+' ${noun} đã chọn?',{danger:true}))) return;
      Promise.all(s.map(function(cb){
        return fetch('${api}'+encodeURIComponent(cb.value),{method:'DELETE'}).then(function(r){
          return r.ok ? {ok:true} : r.text().then(function(t){return {ok:false,id:cb.value,err:t};});
        });
      })).then(async function(results){
        var fail=results.filter(function(x){return !x.ok;});
        if(fail.length) await htqlAlert('Không xoá được '+fail.length+' ${noun}:\\n'+fail.map(function(x){return x.id+': '+x.err;}).join('\\n'));
        if(fail.length < results.length) location.reload();
      });
    };
  })();
  </script>`;
}

const KH_BULK_SCRIPT = `<script>
(function(){
      function selected(){ return Array.from(document.querySelectorAll('.kh-check:checked')); }
      function fmtM(m){ var e=Object.entries(m||{}).filter(function(x){return Math.abs(x[1])>0.001;}); return e.length? e.map(function(x){return Math.round(x[1]).toLocaleString('vi-VN')+' '+x[0];}).join(' · '):'0'; }
      function dsText(d){
        var L=[];
        L.push('ĐỐI SOÁT CÔNG NỢ');
        L.push('Khách: '+d.ten+(d.ma?' ('+d.ma+')':''));
        if(Object.keys(d.noVT||{}).length) L.push('- Nợ vận tải: '+fmtM(d.noVT));
        if(Object.keys(d.noKho||{}).length) L.push('- Phí lưu kho: '+fmtM(d.noKho));
        if(Object.keys(d.noTH||{}).length) L.push('- Nợ tiền hàng: '+fmtM(d.noTH));
        if(Object.values(d.ung||{}).some(function(v){return v>0.001;})) L.push('- Tiền ứng (trừ): '+fmtM(d.ung));
        L.push('=> TỔNG: '+fmtM(d.tong));
        return L.join('\\n');
      }
      window.khBulkDoiSoat=function(mode){
        var s=selected(); if(!s.length)return;
        var blocks=s.map(function(cb){ return dsText(JSON.parse(cb.dataset.ds)); });
        var all=blocks.join('\\n\\n──────────\\n\\n');
        if(mode==='copy'){
          navigator.clipboard.writeText(all).then(function(){ htqlAlert('Đã copy đối soát '+s.length+' khách'); },function(){ htqlPrompt('Copy thủ công:',all); });
        } else {
          var w=window.open('','_blank');
          w.document.write('<pre style="font:14px/1.5 monospace;padding:20px;white-space:pre-wrap">'+all.replace(/</g,'&lt;')+'</pre>');
          w.document.close(); w.focus(); w.print();
        }
      };
      window.khBulkViber=function(){
        var s=selected(); if(!s.length)return;
        s.forEach(function(cb){
          var d=JSON.parse(cb.dataset.ds);
          if(!d.sdt){ return; }
          var sdt=String(d.sdt).replace(/[^0-9+]/g,'');
          window.open('viber://chat?number='+encodeURIComponent(sdt),'_blank');
        });
        var noSdt=s.filter(function(cb){return !JSON.parse(cb.dataset.ds).sdt;}).length;
        if(noSdt) htqlAlert(noSdt+' khách chưa có SĐT, đã bỏ qua.');
      };
})();
</script>`;

function partnerModals(): string {
  return `${modalShell({
      id: 'khModal',
      title: 'Khách hàng mới',
      titleId: 'khModalTitle',
      size: 'lg',
      body: `<form id="khForm" method="POST" action="/doi-tac/api/khach-hang" class="space-y-4">
          <input type="hidden" name="id" id="kh_id">
          ${formGroup('Mã KH', input({ name: 'ma_kh', id: 'kh_ma', required: true, placeholder: 'VD: KH001' }), { required: true })}
          ${formGroup('Tên', input({ name: 'ten', id: 'kh_ten', required: true }), { required: true })}
          <div class="grid grid-cols-2 gap-4">
            ${formGroup('NIP', input({ name: 'nip', id: 'kh_nip' }))}
            ${formGroup('Hạn TT (ngày)', input({ type: 'number', name: 'han_tt', id: 'kh_han', value: '30' }))}
          </div>
          ${formGroup('Địa chỉ', input({ name: 'dia_chi', id: 'kh_dc' }))}
          ${formGroup('SĐT', input({ name: 'sdt', id: 'kh_sdt' }))}
          <div class="grid grid-cols-2 gap-4">
            ${formGroup('Đánh giá', searchSelect({
              name: 'danh_gia', id: 'kh_dg', emptyLabel: 'Mặc định', placeholder: 'Đánh giá',
              options: [
                { value: 'binhthuong', label: '🟡 Bình thường' },
                { value: 'canhbao', label: '🔴 Cảnh báo' },
              ],
            }))}
            ${formGroup('Tiền tệ', searchSelect({
              name: 'tien_te', id: 'kh_tiente', value: 'PLN', placeholder: 'Tiền tệ',
              options: [
                { value: 'PLN', label: 'PLN' },
                { value: 'EUR', label: 'EUR' },
                { value: 'USD', label: 'USD' },
              ],
            }))}
          </div>
          ${formGroup('Bảng giá riêng (đơn giá/kiện)', input({ name: 'bang_gia_ds', id: 'kh_banggia', placeholder: 'VD: 17, 30, 45' }))}
          ${formGroup('Ghi chú', textarea({ name: 'ghi_chu', id: 'kh_ghichu', rows: '2' }))}
        </form>`,
      footer: modalFooterSplit(
        `<span id="khDelBtn" class="hidden">${btnDanger('Xoá', { onclick: 'deleteKh()' })}</span>`,
        `${btnSecondary('Hủy', { onclick: 'closeKhModal()' })}<button type="submit" form="khForm" class="btn cursor-pointer">✓ Lưu</button>`,
      ),
    })}

    ${modalShell({
      id: 'hangModal',
      title: '+ Hãng mới',
      titleId: 'hangModalTitle',
      size: 'lg',
      body: `<form id="hangForm" method="POST" action="/doi-tac/api/hang" class="space-y-4">
          <input type="hidden" name="id" id="hang_id">
          ${formGroup('Tên hãng', input({ name: 'ten', id: 'hang_ten', required: true }), { required: true })}
          ${formGroup('Nước', input({ name: 'nuoc', id: 'hang_nuoc' }))}
          ${formGroup('Địa chỉ', input({ name: 'dia_chi', id: 'hang_dc' }))}
        </form>`,
      footer: modalFooterSplit(
        `<span id="hangDelBtn" class="hidden">${btnDanger('Xoá', { onclick: 'deleteHang()' })}</span>`,
        `${btnSecondary('Hủy', { onclick: 'closeHangModal()' })}<button type="submit" form="hangForm" class="btn cursor-pointer">✓ Lưu</button>`,
      ),
    })}

    ${modalShell({
      id: 'ctyModal',
      title: '+ Cty VT mới',
      titleId: 'ctyModalTitle',
      size: 'xl',
      body: `<form id="ctyForm" method="POST" action="/doi-tac/api/cty-vt" class="space-y-4">
          <input type="hidden" name="id" id="cty_id">
          <div class="grid grid-cols-2 gap-4">
            ${formGroup('Tên ngắn', input({ name: 'ten_ngan', id: 'cty_ten_ngan', placeholder: 'VD: SonLog' }))}
            ${formGroup('Tên đầy đủ', input({ name: 'ten', id: 'cty_ten', required: true, placeholder: 'Tên pháp lý đầy đủ' }), { required: true })}
          </div>
          <div class="grid grid-cols-2 gap-4">
            ${formGroup('NIP', input({ name: 'nip', id: 'cty_nip', placeholder: 'Mã số thuế' }))}
            ${formGroup('Email', input({ type: 'email', name: 'email', id: 'cty_email' }))}
          </div>
          ${formGroup('Địa chỉ', input({ name: 'dia_chi', id: 'cty_dc' }))}
          ${formGroup('SĐT', input({ name: 'sdt', id: 'cty_sdt' }))}
          ${formGroup('Ghi chú (tuyến hay chạy...)', textarea({ name: 'ghi_chu', id: 'cty_ghichu', rows: '2' }))}
        </form>`,
      footer: modalFooterSplit(
        `<span id="ctyDelBtn" class="hidden">${btnDanger('Xoá', { onclick: 'deleteCty()' })}</span>`,
        `${btnSecondary('Hủy', { onclick: 'closeCtyModal()' })}<button type="submit" form="ctyForm" class="btn cursor-pointer">✓ Lưu</button>`,
      ),
    })}

    <script>
    // ── KH Modal ──
    function openKhModal(id) {
      const m = document.getElementById('khModal');
      if (!m) return;
      if (id) {
        document.getElementById('khModalTitle').textContent = 'Sửa khách hàng';
        document.getElementById('khDelBtn').classList.remove('hidden');
        // Fetch KH data and populate
        fetch('/doi-tac/api/khach-hang/' + id).then(r => r.json()).then(d => {
          document.getElementById('kh_id').value = d.id;
          document.getElementById('kh_ma').value = d.ma_kh || '';
          document.getElementById('kh_ten').value = d.ten || '';
          document.getElementById('kh_nip').value = d.nip || '';
          document.getElementById('kh_han').value = d.han_tt || 30;
          document.getElementById('kh_dc').value = d.dia_chi || '';
          document.getElementById('kh_sdt').value = d.sdt || '';
          htqlComboboxSet('kh_dg', d.danh_gia || '');
          htqlComboboxSet('kh_tiente', d.tien_te || 'PLN');
          document.getElementById('kh_banggia').value = d.bang_gia_ds || '';
          document.getElementById('kh_ghichu').value = d.ghi_chu || '';
        });
      } else {
        document.getElementById('khModalTitle').textContent = '+ Khách hàng mới';
        document.getElementById('khDelBtn').classList.add('hidden');
        document.getElementById('khForm').reset();
        document.getElementById('kh_id').value = '';
        htqlComboboxSet('kh_dg', '');
        htqlComboboxSet('kh_tiente', 'PLN');
      }
      htqlOpenModal('khModal');
    }
    function closeKhModal() { htqlCloseModal('khModal'); }
    async function deleteKh() {
      const id = document.getElementById('kh_id').value;
      if (!id || !(await htqlConfirm('Xoá khách hàng này?', { danger: true }))) return;
      fetch('/doi-tac/api/khach-hang/' + id, { method: 'DELETE' }).then(r => {
        if (r.ok) { closeKhModal(); location.reload(); }
        else { r.text().then(t => htqlAlert('Lỗi: ' + t)); }
      });
    }

    // ── Supplier (hang) Modal ──
    function openHangModal(id) {
      const m = document.getElementById('hangModal');
      if (id) {
        document.getElementById('hangModalTitle').textContent = 'Sửa hãng';
        document.getElementById('hangDelBtn').classList.remove('hidden');
        fetch('/doi-tac/api/hang/' + id).then(r => r.json()).then(d => {
          document.getElementById('hang_id').value = d.id;
          document.getElementById('hang_ten').value = d.ten || '';
          document.getElementById('hang_nuoc').value = d.nuoc || '';
          document.getElementById('hang_dc').value = d.dia_chi || '';
        });
      } else {
        document.getElementById('hangModalTitle').textContent = '+ Hãng mới';
        document.getElementById('hangDelBtn').classList.add('hidden');
        document.getElementById('hangForm').reset();
        document.getElementById('hang_id').value = '';
      }
      htqlOpenModal('hangModal');
    }
    function closeHangModal() { htqlCloseModal('hangModal'); }
    async function deleteHang() {
      const id = document.getElementById('hang_id').value;
      if (!id || !(await htqlConfirm('Xoá hãng này?', { danger: true }))) return;
      fetch('/doi-tac/api/hang/' + id, { method: 'DELETE' }).then(r => {
        if (r.ok) { closeHangModal(); location.reload(); }
        else { r.text().then(t => htqlAlert('Lỗi: ' + t)); }
      });
    }

    // ── Cty VT Modal ──
    function openCtyModal(id) {
      const m = document.getElementById('ctyModal');
      if (id) {
        document.getElementById('ctyModalTitle').textContent = 'Sửa công ty VT';
        document.getElementById('ctyDelBtn').classList.remove('hidden');
        fetch('/doi-tac/api/cty-vt/' + id).then(r => r.json()).then(d => {
          document.getElementById('cty_id').value = d.id;
          document.getElementById('cty_ten').value = d.ten || '';
          document.getElementById('cty_ten_ngan').value = d.ten_ngan || '';
          document.getElementById('cty_nip').value = d.nip || '';
          document.getElementById('cty_email').value = d.email || '';
          document.getElementById('cty_dc').value = d.dia_chi || '';
          document.getElementById('cty_sdt').value = d.sdt || '';
          document.getElementById('cty_ghichu').value = d.ghi_chu || '';
        });
      } else {
        document.getElementById('ctyModalTitle').textContent = '+ Cty VT mới';
        document.getElementById('ctyDelBtn').classList.add('hidden');
        document.getElementById('ctyForm').reset();
        document.getElementById('cty_id').value = '';
      }
      htqlOpenModal('ctyModal');
    }
    function closeCtyModal() { htqlCloseModal('ctyModal'); }
    async function deleteCty() {
      const id = document.getElementById('cty_id').value;
      if (!id || !(await htqlConfirm('Xoá công ty VT này?', { danger: true }))) return;
      fetch('/doi-tac/api/cty-vt/' + id, { method: 'DELETE' }).then(r => {
        if (r.ok) { closeCtyModal(); location.reload(); }
        else { r.text().then(t => htqlAlert('Lỗi: ' + t)); }
      });
    }

    </script>`;
}

doiTacRoutes.get('/', async (c) => {
  const user = c.get('user');
  const sub = c.req.query('sub') || 'khach';
  const sort = c.req.query('sort') || 'abc';
  const q = c.req.query('q') || '';
  const db = c.env.DB;
  const links = makeLinks(user.role);

  const [kh, hang, cty] = await Promise.all([
    db.prepare('SELECT COUNT(*) as cnt FROM khach_hang').first<{ cnt: number }>(),
    db.prepare("SELECT COUNT(*) as cnt FROM hang WHERE id <> 'H-NONE'").first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) as cnt FROM cty_van_tai').first<{ cnt: number }>(),
  ]);

  const body =
    sub === 'hang'
      ? await renderHangList(db, q, links)
      : sub === 'cty'
        ? await renderCtyList(db, sort, q, links, c.get('perms').canViewCost)
        : await renderKhachList(db, sort, q, links);

  const content = `${subTabPills(sub, kh?.cnt ?? 0, hang?.cnt ?? 0, cty?.cnt ?? 0)}${body}${partnerModals()}`;
  return c.html(layout('Đối tác', content, user, 'doi-tac', { fluid: true }));
});

// ── History pages ───────────────────────────────────────────────

function detailPage(c: Ctx, title: string, body: string) {
  return c.html(layout(`Đối tác - ${title}`, `${body}${partnerModals()}`, c.get('user'), 'doi-tac', { fluid: true }));
}

const editButton = (onclick: string) => `<button type="button" onclick="${onclick}" class="btn-outline border-bordergray text-link dark:text-darklink text-sm cursor-pointer">Sửa</button>`;

doiTacRoutes.get('/khach-hang/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const perms = c.get('perms');
  const kh = await db.prepare('SELECT * FROM khach_hang WHERE id = ?').bind(id).first<KhachRow>();
  if (!kh) return c.redirect('/doi-tac');

  const range = await rangeFor(c, 'lich-su', 'all');
  const [ledger, slips] = await Promise.all([loadLedger(db), loadSlips(db)]);
  const links = makeLinks(c.get('user').role);
  const lots = ledger.lots.filter((l) => l.khId === id);
  const sum = summarizeCustomer(ledger, id);
  const own = slips.filter((s) => s.khId === id);
  const net = sum.net;
  const owes = Object.values(net).some((v) => v > 0);

  const stats: Stat[] = [
    { label: 'Kiện', value: fmtNum(sum.soKien), hint: `${sum.soPhieu} phiếu` },
    { label: 'Phải thu', value: ccyLines(sum.due, ' · ') },
    { label: 'Đã thanh toán', value: ccyLines(sum.paid, ' · '), tone: 'success', hint: Object.keys(sum.discount).length ? `Bớt: ${ccyLines(sum.discount, ' · ')}` : undefined },
    { label: 'Còn nợ phiếu', value: ccyLines(sum.remaining, ' · '), tone: 'error' },
    { label: 'Tiền ứng', value: ccyLines(sum.credit, ' · ') },
    { label: 'Tổng nợ − tiền ứng', value: ccyLines(net, ' · '), tone: owes ? 'error' : 'success', hint: sum.maxOverdue > 0 ? `Quá hạn lâu nhất ${sum.maxOverdue} ngày` : sum.lastPayment ? `TT gần nhất ${fmtDay(sum.lastPayment)}` : undefined },
  ];

  const info = [kh.ma_kh, kh.nip, kh.dia_chi, kh.sdt].filter(Boolean).map(esc).join(' · ');
  const body = historyView({
    title: esc(kh.ten),
    subtitle: `${ratingChip(rating(kh.danh_gia_manual, sum.maxOverdue))} ${info} · Hạn TT ${kh.han_tt || 30} ngày${kh.bang_gia_ds ? ` · Đơn giá ${esc(kh.bang_gia_ds)}` : ''}${kh.ghi_chu ? ` · ${esc(kh.ghi_chu)}` : ''}`,
    actions: `${perms.canEdit ? `<a href="/thu-chi/thu/create?khach=${encodeURIComponent(id)}" class="btn bg-success hover:bg-successemphasis text-white text-sm">+ Phiếu thu</a>` : ''}
      ${perms.canCreateLo ? `<a href="/lo-hang/create?khach=${encodeURIComponent(id)}" class="btn text-sm">+ Phiếu</a>` : ''}
      <a href="/thu-chi/doi-soat/${encodeURIComponent(id)}" class="btn-outline border-bordergray text-link dark:text-darklink text-sm">Đối soát</a>
      ${printLink(`loai=khach&id=${encodeURIComponent(id)}`, 'In công nợ')}
      ${editButton(`openKhModal('${esc(id)}')`)}`,
    stats,
    url: c.req.url,
    range,
    sections: [
      breakdownTable(lots, links),
      lotTable(lots.filter((l) => inRange(l.ngay, range)), links, 'Phiếu của khách'),
      slipTable(own.filter((s) => inRange(s.ngay, range)), links),
    ],
  });
  return detailPage(c, kh.ten, body);
});

doiTacRoutes.get('/hang/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const h = await db.prepare('SELECT * FROM hang WHERE id = ?').bind(id).first<{ id: string; ten: string; nuoc: string | null; dia_chi: string | null }>();
  if (!h) return c.redirect('/doi-tac?sub=hang');

  const range = await rangeFor(c, 'lich-su', 'all');
  const ledger = await loadLedger(db);
  const links = makeLinks(c.get('user').role);
  const lots = ledger.lots.filter((l) => l.hangId === id);
  const goods: CcyMap = {};
  const rest: CcyMap = {};
  for (const l of lots) {
    if (l.th > 0) addCcy(goods, l.tteTH, l.th);
    for (const [t, v] of Object.entries(remainingByCcy(l))) addCcy(rest, t, v);
  }

  const body = historyView({
    title: esc(h.ten),
    subtitle: [h.nuoc, h.dia_chi].filter(Boolean).map(esc).join(' · '),
    actions: editButton(`openHangModal('${esc(id)}')`),
    stats: [
      { label: 'Phiếu', value: fmtNum(lots.length), hint: `${new Set(lots.map((l) => l.khId)).size} khách` },
      { label: 'Kiện', value: fmtNum(lots.reduce((s, l) => s + l.soKien, 0)) },
      { label: 'Tiền hàng', value: ccyLines(goods, ' · ') },
      { label: 'Khách còn nợ trên các phiếu', value: ccyLines(rest, ' · '), tone: 'error' },
    ],
    url: c.req.url,
    range,
    sections: [lotTable(lots.filter((l) => inRange(l.ngay, range)), links, 'Phiếu của hãng')],
  });
  return detailPage(c, h.ten, body);
});

doiTacRoutes.get('/cty-vt/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const cty = await db.prepare('SELECT * FROM cty_van_tai WHERE id = ?').bind(id).first<CtyRow>();
  if (!cty) return c.redirect('/doi-tac?sub=cty');

  const range = await rangeFor(c, 'lich-su', 'all');
  const [carrier, slips, xes] = await Promise.all([
    loadCarrierLedger(db),
    loadSlips(db),
    db.prepare('SELECT id, so_xe, bien_so, loai_xe FROM xe WHERE cty_vt_id = ?').bind(id).all<{ id: string; so_xe: string; bien_so: string; loai_xe: string | null }>(),
  ]);
  const links = makeLinks(c.get('user').role);
  const { canViewCost } = c.get('perms');
  const items = carrier.items.filter((p) => p.ctyId === id);
  const tripIds = new Set(items.filter((p) => p.kind === 'chuyen').map((p) => p.id));
  const own = slips.filter((s) => s.kind === 'chi' && (s.ctyId === id || tripIds.has(s.chuyenXeId)));
  const total: CcyMap = {};
  const paid: CcyMap = {};
  const rest: CcyMap = {};
  for (const p of items) {
    addCcy(total, p.tte, p.amount);
    addCcy(paid, p.tte, p.paid);
    addCcy(rest, p.tte, payableRemaining(p));
  }
  const info = [cty.nip ? `NIP: ${cty.nip}` : '', cty.dia_chi, cty.sdt, cty.email, cty.ghi_chu].filter(Boolean).map(esc).join(' · ');

  const body = historyView({
    title: esc(cty.ten_ngan || cty.ten),
    subtitle: `${cty.ten_ngan ? `${esc(cty.ten)} · ` : ''}${info}`,
    actions: `${canViewCost ? printLink(`loai=cty&id=${encodeURIComponent(id)}`, 'In công nợ') : ''}${editButton(`openCtyModal('${esc(id)}')`)}`,
    stats: [
      { label: 'Chuyến', value: fmtNum(tripIds.size), hint: `${xes.results.length} xe: ${xes.results.map((x) => links.xe(x.id, x.so_xe)).join(', ')}` },
      { label: 'Kiện', value: fmtNum(items.reduce((s, p) => s + p.soKien, 0)) },
      ...(canViewCost
        ? [
            { label: 'Phải trả', value: ccyLines(total, ' · ') },
            { label: 'Đã trả', value: ccyLines(paid, ' · '), tone: 'success' as const },
            { label: 'Còn nợ', value: ccyLines(rest, ' · '), tone: 'error' as const },
          ]
        : []),
    ],
    url: c.req.url,
    range,
    sections: [
      canViewCost ? payableTable(items.filter((p) => inRange(p.ngay, range)), links, new Map([[id, cty.ten_ngan || cty.ten]])) : '',
      slipTable(own.filter((s) => inRange(s.ngay, range)), links, 'Phiếu chi cho công ty'),
    ],
  });
  return detailPage(c, cty.ten, body);
});

// ── Printable debt report ───────────────────────────────────────

interface ReportBlock {
  name: string;
  info: string;
  lines: string[];
  advance: CcyMap;
  net: CcyMap;
  lastPayment: string;
}

doiTacRoutes.get('/in-cong-no', async (c) => {
  const db = c.env.DB;
  const loai = c.req.query('loai') === 'cty' ? 'cty' : 'khach';
  if (loai === 'cty' && !c.get('perms').canViewCost) return c.redirect('/doi-tac?sub=cty');
  const id = c.req.query('id') || '';
  const q = c.req.query('q') || '';
  const sort = c.req.query('sort') || 'abc';
  const blocks: ReportBlock[] = [];

  if (loai === 'khach') {
    const ledger = await loadLedger(db);
    for (const r of await customerRows(db, ledger, id ? '' : q, sort)) {
      if (id ? r.id !== id : !Object.values(r.net).some((v) => v)) continue;
      const lines = ledger.lots
        .filter((l) => l.khId === r.id && hasDebt(l))
        .sort((a, b) => a.ngay.localeCompare(b.ngay))
        .map((l) => `<tr><td>${fmtDay(l.ngay)}</td><td>${esc(l.id)}</td><td>${esc(l.dauMuc)}</td><td class="n">${l.soKien}</td><td class="n">${ccyLines(dueMap(l))}</td><td class="n">${ccyLines(remainingByCcy(l), ', ')}</td></tr>`);
      blocks.push({ name: r.name, info: [r.kh.ma_kh, r.kh.sdt].filter(Boolean).join(' · '), lines, advance: r.sum.credit, net: r.net, lastPayment: r.lastPayment });
    }
  } else {
    const carrier = await loadCarrierLedger(db);
    for (const r of await carrierRows(db, carrier, id ? '' : q, sort)) {
      if (id ? r.id !== id : !Object.values(r.net).some((v) => v)) continue;
      const lines = carrier.items
        .filter((p) => p.ctyId === r.id && payableRemaining(p) > 0)
        .sort((a, b) => a.ngay.localeCompare(b.ngay))
        .map((p) => `<tr><td>${fmtDay(p.ngay)}</td><td>${esc(p.id)}</td><td>${esc(p.dauMuc)}</td><td class="n">${p.soKien}</td><td class="n">${fmtNum(p.amount)} ${esc(p.tte)}</td><td class="n">${fmtNum(payableRemaining(p))} ${esc(p.tte)}</td></tr>`);
      blocks.push({ name: r.name, info: [r.cty.nip, r.cty.sdt].filter(Boolean).join(' · '), lines, advance: {}, net: r.net, lastPayment: r.lastPayment });
    }
  }

  const grand: CcyMap = {};
  for (const b of blocks) for (const [t, v] of Object.entries(b.net)) addCcy(grand, t, v);
  const who = loai === 'khach' ? 'khách hàng' : 'công ty vận tải';

  const sections = blocks
    .map(
      (b) => `<section>
        <h2>${esc(b.name)} <small>${esc(b.info)}</small></h2>
        <table><thead><tr><th>Ngày</th><th>Mã phiếu</th><th>Đầu mục</th><th class="n">Kiện</th><th class="n">Số tiền</th><th class="n">Còn nợ</th></tr></thead>
        <tbody>${b.lines.join('') || '<tr><td colspan="6">Không còn phiếu nợ</td></tr>'}</tbody></table>
        <p>${Object.keys(b.advance).length ? `Tiền đã ứng: <b>${ccyLines(b.advance, ', ')}</b> · ` : ''}Còn lại phải ${loai === 'khach' ? 'thu' : 'trả'}: <b>${ccyLines(b.net, ', ')}</b></p>
        <p class="last">Lần thanh toán gần nhất: ${b.lastPayment ? fmtDay(b.lastPayment) : 'chưa có'}</p>
      </section>`,
    )
    .join('');

  return c.html(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Công nợ ${who} - ${fmtDay(todayStr())}</title>
    <link rel="stylesheet" href="/assets/css/htql-controls.css">
    <style>
      body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#111}
      header{display:flex;align-items:center;gap:12px;border-bottom:2px solid #111;padding-bottom:8px}
      header img{height:40px} h1{font-size:18px;margin:0} h2{font-size:15px;margin:18px 0 6px} small{font-weight:400;color:#555}
      table{width:100%;border-collapse:collapse} th,td{border:1px solid #bbb;padding:3px 6px;text-align:left;vertical-align:top} .n{text-align:right}
      .bar{margin:12px 0;display:flex;gap:16px;align-items:center} .bar button{font:inherit;font-weight:600;padding:7px 14px;border:0;border-radius:6px;background:#5d87ff;color:#fff;cursor:pointer} .bar label{display:flex;gap:6px;align-items:center;cursor:pointer} .last{display:none;color:#555} body.show-last .last{display:block}
      section{page-break-inside:avoid} @media print{.bar{display:none}}
    </style></head><body>
    <header><img src="/assets/images/logos/logoIcon.svg" alt="SonLogistics"><div><h1>SonLogistics — Báo cáo công nợ ${who}</h1><div>Ngày in: ${fmtDay(todayStr())}</div></div></header>
    <div class="bar">
      <button type="button" onclick="window.print()">In / Lưu PDF</button>
      <label><input type="checkbox" onchange="document.body.classList.toggle('show-last', this.checked)"> Hiện lần thanh toán gần nhất</label>
    </div>
    ${sections || '<p>Không có công nợ.</p>'}
    ${blocks.length > 1 ? `<h2>Tổng cộng ${blocks.length} ${who}: ${ccyLines(grand, ', ')}</h2>` : ''}
    </body></html>`);
});

function dueMap(l: LedgerLot): CcyMap {
  const m: CcyMap = {};
  if (l.vt > 0) addCcy(m, l.tteVT, l.vt);
  if (l.th > 0) addCcy(m, l.tteTH, l.th);
  return m;
}

// ── GET /api/khach-hang/:id - KH JSON (for modal populate) ──────

doiTacRoutes.get('/api/khach-hang/:id', async (c) => {
  const id = c.req.param('id');
  const kh = await c.env.DB.prepare('SELECT * FROM khach_hang WHERE id = ?').bind(id).first();
  if (!kh) return c.json({ error: 'Not found' }, 404);
  return c.json(kh);
});

// ── GET /api/hang/:id - Supplier JSON ───────────────────────────────

doiTacRoutes.get('/api/hang/:id', async (c) => {
  const id = c.req.param('id');
  const h = await c.env.DB.prepare('SELECT * FROM hang WHERE id = ?').bind(id).first();
  if (!h) return c.json({ error: 'Not found' }, 404);
  return c.json(h);
});

// ── GET /api/cty-vt/:id - Cty VT JSON ───────────────────────────

doiTacRoutes.get('/api/cty-vt/:id', async (c) => {
  const id = c.req.param('id');
  const ct = await c.env.DB.prepare('SELECT * FROM cty_van_tai WHERE id = ?').bind(id).first();
  if (!ct) return c.json({ error: 'Not found' }, 404);
  return c.json(ct);
});

// ── POST /api/khach-hang - Create/Update KH ─────────────────────

doiTacRoutes.post('/api/khach-hang', async (c) => {
  const body = await c.req.parseBody();
  const id = String(body.id || '');
  const maKh = String(body.ma_kh || '');
  const ten = String(body.ten || '');
  const nip = String(body.nip || '');
  const hanTT = Number(body.han_tt || 30);
  const diaChi = String(body.dia_chi || '');
  const sdt = String(body.sdt || '');
  const danhGia = String(body.danh_gia || '');
  const tienTe = String(body.tien_te || 'PLN');
  const ghiChu = String(body.ghi_chu || '');
  const bangGia = String(body.bang_gia_ds || '').trim();

  const db = c.env.DB;
  const now = new Date().toISOString();

  if (id) {
    await db.prepare(
      `UPDATE khach_hang SET ten=?, nip=?, han_tt=?, dia_chi=?, sdt=?, danh_gia=?, tien_te=?, ghi_chu=?, danh_gia_manual=?, bang_gia_ds=?, updated_at=?
       WHERE id=?`
    ).bind(ten, nip, hanTT, diaChi, sdt, danhGia, tienTe, ghiChu, danhGia, bangGia, now, id).run();
  } else {
    const newId = `KH-${Date.now()}`;
    await db.prepare(
      `INSERT INTO khach_hang (id, ma_kh, ten, nip, dia_chi, sdt, han_tt, ghi_chu, danh_gia, danh_gia_manual, tien_te, bang_gia_ds, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(newId, maKh, ten, nip, diaChi, sdt, hanTT, ghiChu, danhGia, danhGia, tienTe, bangGia, now, now).run();
  }

  return c.redirect('/doi-tac?sub=khach');
});

// ── POST /api/hang - Create/Update supplier ─────────────────────────

doiTacRoutes.post('/api/hang', async (c) => {
  const body = await c.req.parseBody();
  const id = String(body.id || '');
  const ten = String(body.ten || '');
  const nuoc = String(body.nuoc || '');
  const diaChi = String(body.dia_chi || '');

  const db = c.env.DB;
  const now = new Date().toISOString();

  if (id) {
    await db.prepare(
      `UPDATE hang SET ten=?, nuoc=?, dia_chi=?, updated_at=? WHERE id=?`
    ).bind(ten, nuoc, diaChi, now, id).run();
  } else {
    const newId = `H-${Date.now()}`;
    await db.prepare(
      `INSERT INTO hang (id, ten, nuoc, dia_chi, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(newId, ten, nuoc, diaChi, now, now).run();
  }

  return c.redirect('/doi-tac?sub=hang');
});

// ── POST /api/cty-vt - Create/Update Cty VT ─────────────────────

doiTacRoutes.post('/api/cty-vt', async (c) => {
  const body = await c.req.parseBody();
  const id = String(body.id || '');
  const ten = String(body.ten || '');
  const tenNgan = String(body.ten_ngan || '');
  const nip = String(body.nip || '');
  const email = String(body.email || '');
  const diaChi = String(body.dia_chi || '');
  const sdt = String(body.sdt || '');
  const ghiChu = String(body.ghi_chu || '');

  const db = c.env.DB;
  const now = new Date().toISOString();

  if (id) {
    await db.prepare(
      `UPDATE cty_van_tai SET ten=?, ten_ngan=?, nip=?, email=?, dia_chi=?, sdt=?, ghi_chu=?, updated_at=? WHERE id=?`
    ).bind(ten, tenNgan, nip, email, diaChi, sdt, ghiChu, now, id).run();
  } else {
    const newId = `CVT-${Date.now()}`;
    await db.prepare(
      `INSERT INTO cty_van_tai (id, ten, ten_ngan, nip, email, dia_chi, sdt, ghi_chu, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(newId, ten, tenNgan, nip, email, diaChi, sdt, ghiChu, now, now).run();
  }

  return c.redirect('/doi-tac?sub=cty');
});

// ── DELETE /api/khach-hang/:id ──────────────────────────────────

doiTacRoutes.delete('/api/khach-hang/:id', async (c) => {
  const id = c.req.param('id');
  const loCount = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt FROM lo_hang WHERE khach_hang_id = ?'
  ).bind(id).first<{ cnt: number }>();

  if (loCount && loCount.cnt > 0) {
    return c.text('Không thể xoá: khách hàng còn phiếu hàng', 400);
  }
  if (await c.env.DB.prepare('SELECT 1 FROM phieu_thu WHERE khach_hang_id = ?').bind(id).first()) {
    return c.text('Không thể xoá: khách hàng còn phiếu thu', 400);
  }

  await c.env.DB.prepare('DELETE FROM khach_hang WHERE id = ?').bind(id).run();
  await c.env.DB.prepare('DELETE FROM bang_gia WHERE khach_hang_id = ?').bind(id).run();
  return c.json({ ok: true });
});

// ── DELETE /api/hang/:id ────────────────────────────────────────

doiTacRoutes.delete('/api/hang/:id', async (c) => {
  const id = c.req.param('id');
  const loCount = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt FROM lo_hang WHERE hang_id = ?'
  ).bind(id).first<{ cnt: number }>();

  if (loCount && loCount.cnt > 0) {
    return c.text('Không thể xoá: hãng còn phiếu hàng', 400);
  }

  await c.env.DB.prepare('DELETE FROM hang WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

// ── DELETE /api/cty-vt/:id ──────────────────────────────────────

doiTacRoutes.delete('/api/cty-vt/:id', async (c) => {
  const id = c.req.param('id');
  const xeCount = await c.env.DB.prepare(
    'SELECT COUNT(*) as cnt FROM xe WHERE cty_vt_id = ?'
  ).bind(id).first<{ cnt: number }>();

  if (xeCount && xeCount.cnt > 0) {
    return c.text('Không thể xoá: công ty còn xe', 400);
  }
  const used = await c.env.DB.prepare(
    'SELECT 1 FROM chuyen_xe WHERE cty_vt_id = ? UNION ALL SELECT 1 FROM lo_hang WHERE doi_tac_vt_id = ? LIMIT 1'
  ).bind(id, id).first();
  if (used) return c.text('Không thể xoá: công ty còn chuyến hoặc phiếu', 400);

  await c.env.DB.prepare('DELETE FROM cty_van_tai WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});
