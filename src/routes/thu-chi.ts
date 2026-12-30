/** Thu / Chi: day-by-day cash book, opening balances, recoverable expenses, prints. */
import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { card, formField, input, modalShell, modalFooterInner, pageHeader, searchField, searchSelect, btnPrimary, btnSecondary } from '../utils/ui';
import { addCcy, balanceBefore, fmtNum, loadCashBook, CCYS, type CcyMap } from '../utils/finance';
import { inRange, rangeBar, rangeFor } from '../utils/date-range';
import { fmtDay, todayStr } from '../utils/dates';
import { ccyLines, chip, esc, makeLinks, scriptJson } from '../utils/html';
import { dauMucNames, loadDauMuc } from '../utils/dau-muc';
import { loadLedger, remainingOf, summarizeCustomer } from '../utils/ledger';
import { loadRecoverables, parseIds } from './thu-chi-common';
import { phieuThuRoutes } from './thu-chi-phieu-thu';
import { phieuChiRoutes } from './thu-chi-phieu-chi';
import { isLegacyFeeReceipt } from '../utils/storage-fee';

export const thuChiRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Row = Record<string, string | number | null>;

interface Slip {
  kind: 'thu' | 'chi';
  id: string;
  ngay: string;
  gio: string;
  dauMuc: string;
  tte: string;
  amount: number;
  hinhThuc: string;
  ghiChu: string;
  badge: string;
  related: string;
  search: string;
}

function actionButtons(kind: 'thu' | 'chi', id: string, canEdit: boolean): string {
  const base = `/thu-chi/${kind}`;
  const print = `<a href="${base}/print/${encodeURIComponent(id)}" target="_blank" class="htql-table-action" title="In"><iconify-icon icon="solar:printer-linear" width="15"></iconify-icon></a>`;
  if (!canEdit) return print;
  return `<div class="flex items-center">${print}
    <a href="${base}/${encodeURIComponent(id)}/edit" class="htql-table-action htql-table-action--edit" title="Sửa"><iconify-icon icon="solar:pen-2-linear" width="15"></iconify-icon></a>
    <button type="button" class="htql-table-action htql-table-action--delete" data-del="${kind}" data-id="${esc(id)}" title="Xóa"><iconify-icon icon="solar:trash-bin-trash-linear" width="15"></iconify-icon></button>
  </div>`;
}

const originalLink = (id: string | number | null | undefined) =>
  id ? `<a href="/nhap-ai/anh/${encodeURIComponent(String(id))}" target="_blank" class="htql-link">Ảnh gốc</a>` : '';

thuChiRoutes.get('/', async (c) => {
  const user = c.get('user');
  const perms = c.get('perms');
  const db = c.env.DB;
  const links = makeLinks(user.role);
  const range = await rangeFor(c, 'thu-chi', '30d');
  const loai = c.req.query('loai') || 'all';
  const dauMuc = c.req.query('dau_muc') || 'all';
  const q = (c.req.query('q') || '').trim();

  const [book, thuRes, chiRes, dmList, recoverables] = await Promise.all([
    loadCashBook(db),
    db
      .prepare(
        `SELECT pt.*, kh.ten AS kh_ten FROM phieu_thu pt LEFT JOIN khach_hang kh ON kh.id = pt.khach_hang_id`,
      )
      .all<Row>(),
    db
      .prepare(
        `SELECT pc.*, kh.ten AS kh_ten, nv.ten AS nv_ten, ct.ten AS cty_ten FROM phieu_chi pc
         LEFT JOIN khach_hang kh ON kh.id = pc.khach_hang_id
         LEFT JOIN nhan_vien nv ON nv.id = pc.nhan_vien_id
         LEFT JOIN cty_van_tai ct ON ct.id = pc.cty_vt_id`,
      )
      .all<Row>(),
    loadDauMuc(db),
    loadRecoverables(db),
  ]);

  const text = (v: string | number | null | undefined) => String(v ?? '');
  const slips: Slip[] = [];
  for (const r of thuRes.results) {
    if (!inRange(text(r.ngay), range)) continue;
    const lots = parseIds(text(r.lo_ids));
    const kh = r.khach_hang_id ? links.kh(text(r.khach_hang_id), text(r.kh_ten)) : '';
    const lotLinks = lots.map((l) => `<a href="/lo-hang/${encodeURIComponent(l)}" class="htql-link font-mono">${esc(l)}</a>`).join(', ');
    slips.push({
      kind: 'thu',
      id: text(r.id),
      ngay: text(r.ngay),
      gio: text(r.gio),
      dauMuc: text(r.dau_muc),
      tte: text(r.tien_te) || 'PLN',
      amount: Number(r.so_tien) || 0,
      hinhThuc: text(r.hinh_thuc),
      ghiChu: text(r.ghi_chu),
      badge: r.phieu_chi_id ? chip('Thu hồi', 'primary') : r.kieu_qt === 'ung' ? chip('Ứng', 'warning') : chip('Thu', 'success'),
      related: [
        kh,
        r.phieu_chi_id ? `từ ${esc(text(r.phieu_chi_id))}` : '',
        lotLinks,
        Number(r.giam_tru) ? `bớt ${fmtNum(Number(r.giam_tru))}` : '',
        r.loai_tien === 'tienhang' ? chip('Tiền hàng', 'neutral') : '',
        originalLink(r.anh_goc_id),
      ].filter(Boolean).join(' · '),
      search: [r.kh_ten, r.phieu_chi_id, ...lots].join(' '),
    });
  }
  for (const r of chiRes.results) {
    if (!inRange(text(r.ngay), range)) continue;
    const party = r.nhan_vien_id
      ? `NV ${esc(text(r.nv_ten))}`
      : r.khach_hang_id
        ? links.kh(text(r.khach_hang_id), text(r.kh_ten))
        : r.cty_vt_id
          ? links.cty(text(r.cty_vt_id), text(r.cty_ten))
          : '';
    slips.push({
      kind: 'chi',
      id: text(r.id),
      ngay: text(r.ngay),
      gio: text(r.gio),
      dauMuc: text(r.dau_muc),
      tte: text(r.tien_te) || 'PLN',
      amount: Number(r.so_tien) || 0,
      hinhThuc: text(r.hinh_thuc),
      ghiChu: text(r.ghi_chu),
      badge: chip('Chi', 'error'),
      related: [party, r.chuyen_xe_id ? `<a href="/chuyen-xe/${encodeURIComponent(text(r.chuyen_xe_id))}" class="htql-link">${esc(text(r.chuyen_xe_id))}</a>` : '', Number(r.phai_thu_ve) ? chip('Phải thu về', 'warning') : '', originalLink(r.anh_goc_id)].filter(Boolean).join(' · '),
      search: [r.kh_ten, r.nv_ten, r.cty_ten, r.chuyen_xe_id].join(' '),
    });
  }

  const needle = q.toLocaleLowerCase('vi');
  const filtered = loai !== 'all' || dauMuc !== 'all' || !!q;
  const matches = (s: Slip) =>
    (loai === 'all' || s.kind === loai) &&
    (dauMuc === 'all' || s.dauMuc === dauMuc) &&
    (!needle || `${s.id} ${s.ghiChu} ${s.search}`.toLocaleLowerCase('vi').includes(needle));

  const since = new Map(book.openings.map((o) => [o.tte, o.ngay]));
  const currencies = CCYS.filter((t) => since.has(t) || book.entries.some((e) => e.tte === t));
  const balances = (day: string, map: CcyMap) =>
    currencies
      .map((t) =>
        day < (since.get(t) || '') ? '' : `${fmtNum(map[t] || 0)}&nbsp;<span class="htql-ccy">${t}</span>`,
      )
      .filter(Boolean)
      .join('<br>') || '—';

  const byDay = new Map<string, Slip[]>();
  for (const s of slips) (byDay.get(s.ngay) ?? byDay.set(s.ngay, []).get(s.ngay)!).push(s);
  const today = todayStr();
  if (!filtered && inRange(today, range) && !byDay.has(today)) byDay.set(today, []);
  const days = [...byDay.keys()].sort().reverse();

  const rangeThu: CcyMap = {};
  const rangeChi: CcyMap = {};
  const rows: string[] = [];
  let shownSlips = 0;
  for (const day of days) {
    const all = byDay.get(day)!.sort((a, b) => a.gio.localeCompare(b.gio) || a.id.localeCompare(b.id));
    const visible = all.filter(matches);
    if (filtered && !visible.length) continue;
    shownSlips += visible.length;
    const thu: CcyMap = {};
    const chi: CcyMap = {};
    for (const s of all) addCcy(s.kind === 'thu' ? thu : chi, s.tte, s.amount);
    for (const [t, v] of Object.entries(thu)) addCcy(rangeThu, t, v);
    for (const [t, v] of Object.entries(chi)) addCcy(rangeChi, t, v);
    const start = balanceBefore(book.openings, book.entries, day);
    const end: CcyMap = { ...start };
    for (const s of all) {
      if (day < (since.get(s.tte) || '')) continue;
      end[s.tte] = (end[s.tte] || 0) + (s.kind === 'thu' ? s.amount : -s.amount);
    }
    rows.push(`<tr class="htql-dt-group-row cursor-pointer" data-group-id="${day}" data-collapsed="true" aria-expanded="false">
      <td class="whitespace-nowrap"><span class="htql-dt-group-toggle">&#9654;</span> <strong>${fmtDay(day)}</strong>${day === today ? ' ' + chip('Hôm nay', 'warning') : ''}</td>
      <td colspan="4" class="text-xs text-bodytext">${visible.length} phiếu</td>
      <td class="htql-num">${balances(day, start)}</td>
      <td class="htql-num text-success">${ccyLines(thu)}</td>
      <td class="htql-num text-error">${ccyLines(chi)}</td>
      <td class="htql-num font-semibold">${balances(day, end)}</td>
      <td colspan="3"></td>
    </tr>`);
    for (const s of visible) {
      const amount = `${fmtNum(s.amount)}&nbsp;<span class="htql-ccy">${esc(s.tte)}</span>`;
      rows.push(`<tr class="htql-dt-child-hidden" data-group="${day}">
        <td class="pl-6 whitespace-nowrap">${esc(s.gio) || '—'}</td>
        <td>${s.badge}</td>
        <td class="font-mono text-xs">${esc(s.id)}</td>
        <td>${links.dauMuc(s.dauMuc)}</td>
        <td>${s.related || '—'}</td>
        <td></td>
        <td class="htql-num text-success">${s.kind === 'thu' ? amount : ''}</td>
        <td class="htql-num text-error">${s.kind === 'chi' ? amount : ''}</td>
        <td></td>
        <td>${esc(s.hinhThuc)}</td>
        <td>${esc(s.ghiChu)}</td>
        <td>${actionButtons(s.kind, s.id, perms.canEdit)}</td>
      </tr>`);
    }
  }

  const current = balanceBefore(book.openings, book.entries, '9999-12-31');
  const openingRows = CCYS.map((t) => book.openings.find((o) => o.tte === t) || { tte: t, soDu: 0, ngay: '' });
  const openRecover = recoverables.filter((r) => r.conLai > 0);
  const recoverTotal: CcyMap = {};
  for (const r of openRecover) addCcy(recoverTotal, r.tte, r.conLai);
  const names = [...new Set([...dauMucNames(dmList, 'thu'), ...dauMucNames(dmList, 'chi')])];

  const stats = currencies
    .map((t) => {
      const o = book.openings.find((x) => x.tte === t);
      return `<div class="htql-stat"><div class="htql-stat-label">Số dư ${t}</div>
        <div class="htql-stat-num">${fmtNum(current[t] || 0)} ${t}</div>
        <div class="htql-sub">${o ? `Đầu kỳ ${fmtNum(o.soDu)} từ ${fmtDay(o.ngay)}` : 'Chưa nhập số dư đầu kỳ'}</div></div>`;
    })
    .join('');

  const table = `<div class="htql-dt"><div class="htql-dt-scroll"><table data-table="thu-chi">
    <thead><tr class="htql-dt-header-row">
      ${['Ngày / giờ', 'Loại', 'Mã', 'Đầu mục', 'Liên quan', 'Đầu ngày', 'Thu', 'Chi', 'Cuối ngày', 'HT', 'Ghi chú']
        .map((h) => `<th><div class="htql-dt-th-inner">${h}</div></th>`)
        .join('')}<th></th>
    </tr></thead>
    <tbody>
      ${rows.join('') || '<tr><td colspan="12" class="htql-dt-empty">Không có phiếu nào trong khoảng thời gian này</td></tr>'}
      <tr class="htql-dt-totals">
        <td colspan="6">Tổng ${range.label.toLocaleLowerCase('vi')} · ${shownSlips} phiếu</td>
        <td class="htql-num text-success">${ccyLines(rangeThu)}</td>
        <td class="htql-num text-error">${ccyLines(rangeChi)}</td>
        <td colspan="4"></td>
      </tr>
    </tbody></table></div></div>`;

  const openingModal = perms.canChotSo
    ? modalShell({
        id: 'openingModal',
        title: 'Số dư đầu kỳ',
        size: 'md',
        body: `<form id="openingForm" class="space-y-2">
          <p class="text-xs text-bodytext">Số dư tại đầu ngày áp dụng. Phiếu trước ngày đó đã nằm trong số dư này; số dư đầu kỳ không tính vào doanh thu.</p>
          ${openingRows
            .map(
              (o) => `<div class="grid grid-cols-[1fr_1fr] gap-2" data-ccy="${o.tte}">
                ${formField(`Số dư ${o.tte}`, input({ type: 'number', step: '0.01', name: `so_${o.tte}`, value: o.ngay ? String(o.soDu) : '' }))}
                ${formField('Ngày áp dụng', input({ type: 'date', name: `ngay_${o.tte}`, value: o.ngay || today }))}
              </div>`,
            )
            .join('')}
        </form>`,
        footer: modalFooterInner(
          btnSecondary('Huỷ', { onclick: "htqlCloseModal('openingModal')" }),
          '<button type="submit" form="openingForm" class="btn">Lưu số dư</button>',
        ),
      })
    : '';

  const content = `
    ${pageHeader('Thu / Chi', {
      actions: `
        ${perms.canEdit ? `<a href="/thu-chi/thu/create" class="btn bg-success hover:bg-successemphasis text-white">+ Phiếu thu</a>
        <a href="/thu-chi/chi/create" class="btn bg-error hover:bg-erroremphasis text-white">+ Phiếu chi</a>` : ''}
        <a href="/thu-chi/phai-thu" class="btn-outline border-bordergray text-link dark:text-darklink">Khoản phải thu về</a>
        ${perms.canChotSo ? '<button type="button" class="btn-outline border-bordergray text-link dark:text-darklink cursor-pointer" onclick="htqlOpenModal(\'openingModal\')">Số dư đầu kỳ</button>' : ''}
        ${perms.canViewLoiNhuan ? '<a href="/bao-cao#loi-nhuan" class="btn-outline border-bordergray text-link dark:text-darklink">Lợi nhuận</a>' : ''}`,
    })}
    <div class="htql-stat-row">${stats}</div>
    ${openRecover.length ? `<div class="mb-2 text-sm"><a href="/thu-chi/phai-thu" class="htql-link text-warning font-semibold">⚠ ${openRecover.length} khoản phải thu về chưa thu đủ: ${ccyLines(recoverTotal, ', ')}</a></div>` : ''}
    ${rangeBar(c.req.url, range)}
    <form method="get" action="/thu-chi" class="flex flex-wrap items-center gap-2 mb-2">
      ${searchSelect({ name: 'loai', class: 'w-[8rem] shrink-0', value: loai, options: [{ value: 'all', label: 'Thu và chi' }, { value: 'thu', label: 'Chỉ thu' }, { value: 'chi', label: 'Chỉ chi' }], onchange: 'this.form.submit()' })}
      ${searchSelect({ name: 'dau_muc', class: 'w-[12rem] shrink-0', value: dauMuc, options: [{ value: 'all', label: 'Tất cả đầu mục' }, ...names.map((d) => ({ value: d, label: d }))], onchange: 'this.form.submit()' })}
      ${searchField({ value: esc(q), placeholder: 'Tìm mã / tên / ghi chú...', auto: true })}
      ${filtered ? '<a href="/thu-chi" class="text-error text-sm hover:underline">Xóa lọc</a>' : ''}
    </form>
    <p class="htql-sub mb-1">Mỗi dòng là một ngày; bấm ▶ để mở các phiếu. Bộ lọc chỉ lọc phiếu hiển thị, không đổi số dư.</p>
    ${table}
    ${openingModal}
    <script>
    (function () {
      document.addEventListener('click', async function (e) {
        var del = e.target.closest('[data-del]');
        if (!del || !(await htqlConfirm(del.dataset.del === 'thu' ? 'Xóa phiếu thu này?' : 'Xóa phiếu chi này?', { danger: true }))) return;
        var res = await fetch('/thu-chi/api/phieu-' + del.dataset.del + '/' + encodeURIComponent(del.dataset.id) + '/delete', { method: 'POST' });
        if (res.ok) location.reload();
        else { var err = await res.json().catch(function () { return {}; }); htqlAlert(err.error || 'Lỗi'); }
      });
      var form = document.getElementById('openingForm');
      if (form) form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var items = ${scriptJson([...CCYS])}.map(function (t) {
          return { tien_te: t, so_du: form.elements['so_' + t].value, ngay: form.elements['ngay_' + t].value };
        }).filter(function (i) { return i.so_du !== ''; });
        var res = await fetch('/thu-chi/api/so-du-dau-ky', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: items }) });
        if (res.ok) location.reload();
        else { var err = await res.json().catch(function () { return {}; }); htqlAlert(err.error || 'Lỗi'); }
      });
    })();
    </script>`;

  return c.html(layout('Thu / Chi', content, user, 'thu-chi', { fluid: true }));
});

thuChiRoutes.post('/api/so-du-dau-ky', async (c) => {
  if (!c.get('perms').canChotSo) return c.json({ error: 'Không có quyền sửa số dư đầu kỳ' }, 403);
  const body = await c.req.json<{ items?: { tien_te: string; so_du: number | string; ngay: string }[] }>();
  const items = body.items || [];
  for (const it of items) {
    if (!CCYS.includes(it.tien_te as (typeof CCYS)[number]) || !Number.isFinite(Number(it.so_du)) || !/^\d{4}-\d{2}-\d{2}$/.test(it.ngay)) {
      return c.json({ error: 'Số dư hoặc ngày áp dụng không hợp lệ' }, 400);
    }
  }
  if (!items.length) return c.json({ error: 'Nhập ít nhất một số dư' }, 400);
  const user = c.get('user');
  await c.env.DB.batch([
    ...items.map((it) =>
      c.env.DB.prepare(
        `INSERT INTO so_du_dau_ky (id, tien_te, so_du, ngay_ap_dung) VALUES (?, ?, ?, ?)
         ON CONFLICT(tien_te) DO UPDATE SET so_du = excluded.so_du, ngay_ap_dung = excluded.ngay_ap_dung`,
      ).bind(`SD-${it.tien_te}`, it.tien_te, Number(it.so_du), it.ngay),
    ),
    c.env.DB.prepare(
      `INSERT INTO audit_log (id, ngay, gio, nguoi, nguoi_label, hanh_dong, target, chi_tiet)
       VALUES (?, date('now'), strftime('%H:%M','now'), ?, ?, 'Sửa số dư đầu kỳ', 'so_du_dau_ky', ?)`,
    ).bind(`AL-${Date.now()}`, user.role, user.display_name, items.map((i) => `${i.so_du} ${i.tien_te} từ ${i.ngay}`).join('; ')),
  ]);
  return c.json({ success: true });
});

/** A8: expense slips to be collected back, with what is still outstanding. */
thuChiRoutes.get('/phai-thu', async (c) => {
  const user = c.get('user');
  const perms = c.get('perms');
  const links = makeLinks(user.role);
  const range = await rangeFor(c, 'phai-thu', 'all');
  const openOnly = c.req.query('con') === '1';
  const [list, names] = await Promise.all([
    loadRecoverables(c.env.DB),
    c.env.DB.prepare(
      `SELECT pc.id, COALESCE(kh.ten, nv.ten, ct.ten, '') AS ten FROM phieu_chi pc
       LEFT JOIN khach_hang kh ON kh.id = pc.khach_hang_id
       LEFT JOIN nhan_vien nv ON nv.id = pc.nhan_vien_id
       LEFT JOIN cty_van_tai ct ON ct.id = pc.cty_vt_id WHERE pc.phai_thu_ve = 1`,
    ).all<{ id: string; ten: string }>(),
  ]);
  const party = new Map(names.results.map((r) => [r.id, r.ten]));
  const shown = list.filter((r) => inRange(r.ngay, range) && (!openOnly || r.conLai > 0));
  const total: CcyMap = {};
  const got: CcyMap = {};
  const left: CcyMap = {};
  for (const r of shown) {
    addCcy(total, r.tte, r.soTien);
    addCcy(got, r.tte, r.daThu);
    addCcy(left, r.tte, r.conLai);
  }
  const rows = shown
    .map(
      (r) => `<tr>
        <td data-sort="${esc(r.ngay)}">${fmtDay(r.ngay)}</td>
        <td class="font-mono text-xs">${esc(r.id)}</td>
        <td>${links.dauMuc(r.dauMuc)}</td>
        <td>${[party.get(r.id) ? esc(party.get(r.id)) : '', r.chuyenXeId ? `<a href="/chuyen-xe/${encodeURIComponent(r.chuyenXeId)}" class="htql-link">${esc(r.chuyenXeId)}</a>` : ''].filter(Boolean).join(' · ') || '—'}</td>
        <td>${esc(r.ghiChu)}</td>
        <td class="htql-num">${links.money(r.soTien, r.tte)}</td>
        <td class="htql-num text-success">${fmtNum(r.daThu)} <span class="htql-ccy">${esc(r.tte)}</span></td>
        <td class="htql-num font-semibold ${r.conLai > 0 ? 'text-error' : ''}">${fmtNum(r.conLai)} <span class="htql-ccy">${esc(r.tte)}</span></td>
        <td>${r.conLai > 0 && perms.canEdit ? `<a class="htql-pill" href="/thu-chi/thu/create?phieu_chi=${encodeURIComponent(r.id)}">Lập phiếu thu</a>` : r.conLai > 0 ? '' : chip('Đã thu đủ', 'success')}</td>
      </tr>`,
    )
    .join('');

  const content = `
    ${pageHeader('Khoản phải thu về (từ phiếu chi)', { actions: '<a href="/thu-chi" class="btn-outline border-bordergray text-link dark:text-darklink">← Thu / Chi</a>' })}
    ${rangeBar(c.req.url, range)}
    <div class="mb-2"><a class="htql-pill${openOnly ? ' htql-pill-active' : ''}" href="/thu-chi/phai-thu${openOnly ? '' : '?con=1'}">Chỉ khoản còn phải thu</a></div>
    ${card({
      body: `<div class="overflow-x-auto"><table class="htql-table w-full text-sm" data-table="phai-thu">
        <thead><tr><th>Ngày</th><th>Phiếu chi</th><th>Đầu mục</th><th>Người nhận / chuyến</th><th>Lý do</th><th class="htql-num">Số tiền chi</th><th class="htql-num">Đã thu lại</th><th class="htql-num">Còn phải thu</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="9" class="htql-dt-empty">Không có khoản nào</td></tr>'}
          <tr class="htql-dt-totals font-semibold"><td colspan="5">Tổng ${shown.length} khoản</td><td class="htql-num">${ccyLines(total)}</td><td class="htql-num">${ccyLines(got)}</td><td class="htql-num">${ccyLines(left)}</td><td></td></tr>
        </tbody></table></div>`,
    })}`;

  return c.html(layout('Khoản phải thu về', content, user, 'thu-chi', { fluid: true }));
});

/* ══════════════════════════════════════════════════════════════
   GET /thu/print/:id — Print phiếu thu (A5)
   ══════════════════════════════════════════════════════════════ */
thuChiRoutes.get('/thu/print/:id', async (c) => {
  const id = c.req.param('id');
  const pt = await c.env.DB.prepare('SELECT * FROM phieu_thu WHERE id=?').bind(id).first() as Record<string,unknown> | null;
  if (!pt) return c.text('Không tìm thấy phiếu', 404);

  const kh = pt.khach_hang_id
    ? await c.env.DB.prepare('SELECT id, ten, ma_kh FROM khach_hang WHERE id=?').bind(pt.khach_hang_id).first() as Record<string,unknown> | null
    : null;

  const ledger = await loadLedger(c.env.DB);
  const receipt = ledger.receipts.find((r) => r.id === id);
  let lotsHtml = '';
  if (receipt && receipt.alloc.length > 0) {
    const lotRows = receipt.alloc.map((a) => {
      const l = ledger.lotById.get(a.loId);
      return `<tr><td>${esc(a.loId)}</td><td>${l ? fmtDay(l.ngay) : '—'}</td><td>${esc(l?.tuyenTen || l?.dauMuc || '—')}</td><td style="text-align:right">${fmtNum(a.cash)} ${esc(a.tte)}</td><td style="text-align:right">${l ? fmtNum(remainingOf(l, a.loai)) : '—'} ${esc(a.tte)}</td></tr>`;
    }).join('');
    lotsHtml = `<div style="margin:8px 0"><b>Phiếu liên quan:</b></div>
      <table><tr><th>Mã phiếu</th><th>Ngày</th><th>Tuyến</th><th>Thu lần này</th><th>Còn nợ</th></tr>${lotRows}</table>`;
  }

  const today = new Date().toLocaleDateString('vi-VN');
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Phiếu thu ${esc(String(pt.id))}</title>
<style>
@page{size:A5;margin:1cm}
body{font-family:'Times New Roman',serif;font-size:13px;color:#000;margin:0;padding:14px}
.header{text-align:center;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px}
.logo{font-size:22px;font-weight:bold;color:#1e40af}
.company{font-size:11px;color:#444}
h1{text-align:center;font-size:18px;margin:14px 0}
.info{margin:8px 0}
.info b{display:inline-block;min-width:100px}
table{border-collapse:collapse;width:100%;margin:10px 0;font-size:12px}
table th,table td{border:1px solid #000;padding:4px 6px;text-align:left}
table th{background:#f0f0f0}
.amount{font-size:16px;font-weight:bold;color:#1e40af;text-align:right;margin:10px 0;padding:8px;background:#f8f8f8;border:2px solid #1e40af}
.signs{display:flex;justify-content:space-between;margin-top:30px;text-align:center}
.sign{flex:1}
.sign .role{font-weight:bold;margin-bottom:50px}
.sign .name{border-top:1px dashed #000;padding-top:4px}
.footer{text-align:center;font-size:10px;color:#666;margin-top:20px;border-top:1px solid #ccc;padding-top:6px}
@media print{body{padding:8px} .no-print{display:none}}
</style>
</head><body>
<div class="no-print" style="text-align:right;padding:8px;background:#fef3c7;border:1px solid #f59e0b;border-radius:4px;margin-bottom:14px;font-family:Arial">
  <button onclick="window.print()" style="padding:8px 16px;background:#1e40af;color:white;border:none;border-radius:4px;cursor:pointer">🖨 In ngay (Ctrl+P)</button>
  <button onclick="try{window.close()}catch(e){};if(!window.closed)history.back()" style="padding:8px 16px;background:#6b7280;color:white;border:none;border-radius:4px;cursor:pointer;margin-left:6px">✕ Đóng</button>
</div>
<div class="header">
  <div class="logo">SonLogistics Sp. z o.o.</div>
  <div class="company">Warszawa, Polska | sonlogistics.eu</div>
</div>
<h1>PHIẾU THU TIỀN</h1>
<div style="text-align:right">Số: <b>${esc(String(pt.id))}</b> &nbsp;&nbsp; Ngày: <b>${pt.ngay} ${pt.gio || ''}</b></div>
<div class="info"><b>Khách hàng:</b> ${kh ? esc(String(kh.ten)) + ' (' + esc(String(kh.ma_kh)) + ')' : '—'}</div>
<div class="info"><b>Đầu mục:</b> ${esc(String(pt.dau_muc || ''))}</div>
<div class="info"><b>Loại tiền:</b> ${String(pt.loai_tien) === 'tienhang' ? 'Tiền hàng' : 'Tiền vận tải'}</div>
<div class="info"><b>Hình thức:</b> ${String(pt.hinh_thuc) === 'TM' ? 'Tiền mặt' : 'Chuyển khoản'}</div>
${lotsHtml}
<div class="amount">SỐ TIỀN: ${fmtNum(Number(pt.so_tien) || 0)} ${pt.tien_te || 'PLN'}</div>
${Number(pt.giam_tru) ? `<div class="info"><b>Bớt:</b> ${fmtNum(Number(pt.giam_tru))} ${pt.tien_te || 'PLN'}</div>` : ''}
${pt.ghi_chu ? `<div class="info"><b>Ghi chú:</b> ${esc(String(pt.ghi_chu))}</div>` : ''}
<div class="signs">
  <div class="sign"><div class="role">NGƯỜI NỘP TIỀN</div><div class="name">${kh ? esc(String(kh.ten)) : '...........................'}</div></div>
  <div class="sign"><div class="role">NGƯỜI NHẬN TIỀN</div><div class="name">${esc(String(pt.nguoi_nhap || '...........................'))}</div></div>
  <div class="sign"><div class="role">KẾ TOÁN TRƯỞNG</div><div class="name">...........................</div></div>
</div>
<div class="footer">Phiếu in lúc ${today} | Liên 1: Lưu | Liên 2: Khách | Liên 3: Kế toán</div>
</body></html>`;

  return c.html(html);
});

/* ══════════════════════════════════════════════════════════════
   GET /chi/print/:id — Print phiếu chi (A5)
   ══════════════════════════════════════════════════════════════ */
thuChiRoutes.get('/chi/print/:id', async (c) => {
  const id = c.req.param('id');
  const pc = await c.env.DB.prepare('SELECT * FROM phieu_chi WHERE id=?').bind(id).first() as Record<string,unknown> | null;
  if (!pc) return c.text('Không tìm thấy phiếu', 404);

  const today = new Date().toLocaleDateString('vi-VN');
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Phiếu chi ${esc(String(pc.id))}</title>
<style>
@page{size:A5;margin:1cm}
body{font-family:'Times New Roman',serif;font-size:13px;color:#000;margin:0;padding:14px}
.header{text-align:center;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px}
.logo{font-size:22px;font-weight:bold;color:#dc2626}
.company{font-size:11px;color:#444}
h1{text-align:center;font-size:18px;margin:14px 0;color:#dc2626}
.info{margin:8px 0}
.info b{display:inline-block;min-width:100px}
.amount{font-size:16px;font-weight:bold;color:#dc2626;text-align:right;margin:10px 0;padding:8px;background:#fee2e2;border:2px solid #dc2626}
.signs{display:flex;justify-content:space-between;margin-top:30px;text-align:center}
.sign{flex:1}
.sign .role{font-weight:bold;margin-bottom:50px}
.sign .name{border-top:1px dashed #000;padding-top:4px}
.footer{text-align:center;font-size:10px;color:#666;margin-top:20px;border-top:1px solid #ccc;padding-top:6px}
@media print{body{padding:8px} .no-print{display:none}}
</style>
</head><body>
<div class="no-print" style="text-align:right;padding:8px;background:#fef3c7;border:1px solid #f59e0b;border-radius:4px;margin-bottom:14px;font-family:Arial">
  <button onclick="window.print()" style="padding:8px 16px;background:#dc2626;color:white;border:none;border-radius:4px;cursor:pointer">🖨 In ngay (Ctrl+P)</button>
  <button onclick="try{window.close()}catch(e){};if(!window.closed)history.back()" style="padding:8px 16px;background:#6b7280;color:white;border:none;border-radius:4px;cursor:pointer;margin-left:6px">✕ Đóng</button>
</div>
<div class="header">
  <div class="logo">SonLogistics Sp. z o.o.</div>
  <div class="company">Warszawa, Polska | sonlogistics.eu</div>
</div>
<h1>PHIẾU CHI TIỀN</h1>
<div style="text-align:right">Số: <b>${esc(String(pc.id))}</b> &nbsp;&nbsp; Ngày: <b>${pc.ngay} ${pc.gio || ''}</b></div>
<div class="info"><b>Đầu mục:</b> ${esc(String(pc.dau_muc || ''))}</div>
<div class="info"><b>Hình thức:</b> ${String(pc.hinh_thuc) === 'TM' ? 'Tiền mặt' : 'Chuyển khoản'}</div>
<div class="amount">SỐ TIỀN: ${fmtNum(Number(pc.so_tien) || 0)} ${pc.tien_te || 'PLN'}</div>
${pc.ghi_chu ? `<div class="info"><b>Ghi chú:</b> ${esc(String(pc.ghi_chu))}</div>` : ''}
<div class="signs">
  <div class="sign"><div class="role">NGƯỜI NHẬN TIỀN</div><div class="name">...........................</div></div>
  <div class="sign"><div class="role">NGƯỜI CHI TIỀN</div><div class="name">${esc(String(pc.nguoi_nhap || '...........................'))}</div></div>
  <div class="sign"><div class="role">KẾ TOÁN TRƯỞNG</div><div class="name">...........................</div></div>
</div>
<div class="footer">Phiếu in lúc ${today} | Liên 1: Lưu | Liên 2: Người nhận | Liên 3: Kế toán</div>
</body></html>`;

  return c.html(html);
});

/** Per-customer reconciliation sheet, also copyable as a chat message. */
thuChiRoutes.get('/doi-soat/:khachId', async (c) => {
  const user = c.get('user');
  const khachId = c.req.param('khachId');
  const kh = await c.env.DB.prepare('SELECT ten, sdt FROM khach_hang WHERE id = ?').bind(khachId).first<{ ten: string; sdt: string | null }>();
  if (!kh) return c.text('Không tìm thấy khách hàng', 404);

  const ledger = await loadLedger(c.env.DB);
  const sum = summarizeCustomer(ledger, khachId);
  const lots = ledger.lots.filter((l) => l.khId === khachId).sort((a, b) => a.ngay.localeCompare(b.ngay));
  const pays = ledger.receipts.filter((r) => r.khId === khachId).sort((a, b) => b.ngay.localeCompare(a.ngay));
  const currencies = [...new Set([...Object.keys(sum.due), ...Object.keys(sum.net)])].sort();
  const today = fmtDay(todayStr());

  const summaryRows = currencies
    .map(
      (t) => `<tr><td>${t}</td><td class="htql-num">${fmtNum(sum.due[t] || 0)}</td><td class="htql-num">${fmtNum(sum.paid[t] || 0)}</td><td class="htql-num">${fmtNum(sum.discount[t] || 0)}</td><td class="htql-num">${fmtNum(sum.remaining[t] || 0)}</td><td class="htql-num">${fmtNum(sum.credit[t] || 0)}</td><td class="htql-num font-bold">${fmtNum(sum.net[t] || 0)}</td></tr>`,
    )
    .join('');
  const lotRows = lots
    .map(
      (l) => `<tr><td data-sort="${l.ngay}">${fmtDay(l.ngay)}</td><td class="font-mono text-xs">${esc(l.id)}</td><td>${esc(l.tuyenTen || '—')}<div class="htql-sub">${esc(l.dauMuc)}</div></td><td>${esc(l.hangTen || '—')}</td><td class="htql-num">${l.soKien}</td><td class="htql-num">${fmtNum(l.vt)} ${esc(l.tteVT)}</td><td class="htql-num">${l.th > 0 ? `${fmtNum(l.th)} ${esc(l.tteTH)}` : '—'}</td><td class="htql-num">${[[remainingOf(l, 'vantai'), l.tteVT], [remainingOf(l, 'tienhang'), l.tteTH]].filter(([v]) => Number(v) > 0).map(([v, t]) => `${fmtNum(Number(v))} ${t}`).join('<br>') || '—'}</td></tr>`,
    )
    .join('');
  const payRows = pays
    .map(
      (p) => `<tr><td data-sort="${p.ngay}">${fmtDay(p.ngay)}</td><td>${esc(p.dauMuc)}</td><td>${isLegacyFeeReceipt(p) ? 'Phí lưu kho (đã thu)' : p.phieuChiId ? 'Thu hồi' : p.kieuQt === 'ung' ? 'Ứng' : p.loai === 'tienhang' ? 'Tiền hàng' : 'Vận tải'}</td><td class="htql-num">${fmtNum(p.soTien)} ${esc(p.tte)}</td><td class="htql-num">${p.giamTru ? `${fmtNum(p.giamTru)} ${esc(p.tte)}` : '—'}</td></tr>`,
    )
    .join('');

  const message = [
    'ĐỐI SOÁT CÔNG NỢ',
    `Khách: ${kh.ten}`,
    `Ngày: ${today}`,
    '──────────────',
    ...currencies.flatMap((t) => [
      `${t}:`,
      `Phải thu: ${fmtNum(sum.due[t] || 0)}`,
      `Đã thu: ${fmtNum(sum.paid[t] || 0)}`,
      ...(sum.credit[t] ? [`Đã ứng: ${fmtNum(sum.credit[t])}`] : []),
      `${(sum.net[t] || 0) > 0 ? 'CÒN NỢ' : 'ĐÃ CÂN BẰNG'}: ${fmtNum(Math.abs(sum.net[t] || 0))} ${t}`,
      '──────────────',
    ]),
    'Vui lòng kiểm tra và phản hồi nếu có sai sót.',
    'Trân trọng, SonLogistics',
  ].join('\n');

  const content = `
    ${pageHeader(`Đối soát công nợ — ${esc(kh.ten)}`, {
      subtitle: `Ngày ${today}${kh.sdt ? ` · SĐT ${esc(kh.sdt)}` : ''}`,
      actions: `<button type="button" class="btn print:hidden" onclick="window.print()">In</button>
        <button type="button" class="btn bg-success hover:bg-successemphasis text-white print:hidden" id="copyDoiSoat">Copy Viber/WeChat</button>
        <a href="/doi-tac/in-cong-no?loai=khach&id=${encodeURIComponent(khachId)}" class="btn-outline border-bordergray text-link print:hidden">In báo cáo công nợ</a>`,
    })}
    ${card({ title: 'Tổng hợp', body: `<div class="overflow-x-auto"><table class="htql-table w-full text-sm"><thead><tr><th>Tiền tệ</th><th class="htql-num">Phải thu</th><th class="htql-num">Đã thu</th><th class="htql-num">Bớt</th><th class="htql-num">Còn nợ phiếu</th><th class="htql-num">Tiền ứng</th><th class="htql-num">Còn lại</th></tr></thead><tbody>${summaryRows || '<tr><td colspan="7">Chưa có công nợ</td></tr>'}</tbody></table></div>`, class: 'mb-3' })}
    ${card({ title: 'Phiếu hàng', body: `<div class="overflow-x-auto"><table class="htql-table w-full text-sm"><thead><tr><th>Ngày</th><th>Mã</th><th>Tuyến / đầu mục</th><th>Người gửi</th><th class="htql-num">Kiện</th><th class="htql-num">Tiền VT</th><th class="htql-num">Tiền hàng</th><th class="htql-num">Còn nợ</th></tr></thead><tbody>${lotRows || '<tr><td colspan="8">Chưa có phiếu</td></tr>'}</tbody></table></div>`, class: 'mb-3' })}
    ${card({ title: 'Lịch sử thanh toán', body: `<div class="overflow-x-auto"><table class="htql-table w-full text-sm"><thead><tr><th>Ngày</th><th>Đầu mục</th><th>Loại</th><th class="htql-num">Số tiền</th><th class="htql-num">Bớt</th></tr></thead><tbody>${payRows || '<tr><td colspan="5">Chưa có thanh toán</td></tr>'}</tbody></table></div>` })}
    <script>
      document.getElementById('copyDoiSoat').addEventListener('click', function () {
        navigator.clipboard.writeText(${scriptJson(message)}).then(function () { htqlAlert('Đã copy text vào clipboard!'); });
      });
    </script>`;

  return c.html(layout(`Đối soát — ${kh.ten}`, content, user, 'thu-chi'));
});

thuChiRoutes.route('/', phieuThuRoutes);
thuChiRoutes.route('/', phieuChiRoutes);
