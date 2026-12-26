/** The shared "toàn bộ lịch sử" layout used by partner, vehicle, đầu mục and amount pages. */
import { card, pageHeader } from './ui';
import { addCcy, fmtNum, type CcyMap } from './finance';
import { fmtDay } from './dates';
import { rangeBar, type DateRange } from './date-range';
import { ccyLines, chip, dueCell, esc, payCell, type Links } from './html';
import { remainingByCcy, remainingOf, type LedgerLot, type Payable, payableRemaining } from './ledger';

export interface SlipView {
  kind: 'thu' | 'chi';
  id: string;
  ngay: string;
  gio: string;
  dauMuc: string;
  khId: string;
  khTen: string;
  ctyId: string;
  ctyTen: string;
  nvTen: string;
  chuyenXeId: string;
  tte: string;
  amount: number;
  discount: number;
  hinhThuc: string;
  ghiChu: string;
  kieuQt: string;
  phaiThuVe: boolean;
}

export async function loadSlips(db: D1Database): Promise<SlipView[]> {
  const [thu, chi] = await Promise.all([
    db
      .prepare(
        `SELECT pt.*, kh.ten AS kh_ten FROM phieu_thu pt LEFT JOIN khach_hang kh ON kh.id = pt.khach_hang_id`,
      )
      .all<Record<string, string | number | null>>(),
    db
      .prepare(
        `SELECT pc.*, kh.ten AS kh_ten, ct.ten AS cty_ten, nv.ten AS nv_ten FROM phieu_chi pc
         LEFT JOIN khach_hang kh ON kh.id = pc.khach_hang_id
         LEFT JOIN cty_van_tai ct ON ct.id = pc.cty_vt_id
         LEFT JOIN nhan_vien nv ON nv.id = pc.nhan_vien_id`,
      )
      .all<Record<string, string | number | null>>(),
  ]);
  const view = (kind: 'thu' | 'chi') => (r: Record<string, string | number | null>): SlipView => ({
    kind,
    id: String(r.id),
    ngay: String(r.ngay || ''),
    gio: String(r.gio || ''),
    dauMuc: String(r.dau_muc || ''),
    khId: String(r.khach_hang_id || ''),
    khTen: String(r.kh_ten || ''),
    ctyId: String(r.cty_vt_id || ''),
    ctyTen: String(r.cty_ten || ''),
    nvTen: String(r.nv_ten || ''),
    chuyenXeId: String(r.chuyen_xe_id || ''),
    tte: String(r.tien_te || 'PLN'),
    amount: Number(r.so_tien) || 0,
    discount: Number(r.giam_tru) || 0,
    hinhThuc: String(r.hinh_thuc || ''),
    ghiChu: String(r.ghi_chu || ''),
    kieuQt: String(r.kieu_qt || ''),
    phaiThuVe: !!Number(r.phai_thu_ve),
  });
  return [...thu.results.map(view('thu')), ...chi.results.map(view('chi'))].sort(
    (a, b) => b.ngay.localeCompare(a.ngay) || b.gio.localeCompare(a.gio),
  );
}

function tableCard(title: string, name: string, head: string[], rows: string[], totals: string): string {
  const th = head.map((h) => `<th${h.startsWith('#') ? ' class="htql-num"' : ''}>${h.replace(/^#/, '')}</th>`).join('');
  return card({
    title: `${title} (${rows.length})`,
    class: 'mb-3',
    body: rows.length
      ? `<div class="overflow-x-auto"><table class="htql-table min-w-full w-full text-sm" data-table="${name}">
          <thead><tr>${th}</tr></thead>
          <tbody>${rows.join('')}${totals}</tbody></table></div>`
      : '<p class="text-center text-bodytext py-4">Không có dữ liệu trong khoảng thời gian này</p>',
  });
}

export function lotTable(lots: LedgerLot[], links: Links, title = 'Phiếu'): string {
  let soKien = 0;
  const vt: CcyMap = {};
  const th: CcyMap = {};
  const rest: CcyMap = {};
  const rows = [...lots]
    .sort((a, b) => b.ngay.localeCompare(a.ngay) || b.id.localeCompare(a.id))
    .map((l) => {
      soKien += l.soKien;
      if (l.vt) addCcy(vt, l.tteVT, l.vt);
      if (l.th > 0) addCcy(th, l.tteTH, l.th);
      for (const [t, v] of Object.entries(remainingByCcy(l))) addCcy(rest, t, v);
      return `<tr>
        <td data-sort="${l.ngay}">${fmtDay(l.ngay)}</td>
        <td><a href="/lo-hang/${encodeURIComponent(l.id)}" class="htql-link font-mono text-xs">${esc(l.id)}</a>${l.loaiPhieu === 'tien' ? ` ${chip('thu tiền', 'warning')}` : ''}</td>
        <td>${links.kh(l.khId, l.khTen)}</td>
        <td>${l.hangId && l.hangId !== 'H-NONE' ? links.hang(l.hangId, l.hangTen) : '—'}</td>
        <td>${links.dauMuc(l.dauMuc)}</td>
        <td>${l.soXe && l.xeId !== 'XE-CHO-XEP' ? `${links.xe(l.xeId, l.soXe)}<div class="htql-sub">${esc(l.bienSo)}</div>` : '—'}</td>
        <td class="htql-num">${l.soKien}</td>
        <td class="htql-num">${l.vt ? links.money(l.vt, l.tteVT) : '—'}</td>
        <td class="htql-num">${l.th > 0 ? links.money(l.th, l.tteTH) : '—'}</td>
        <td>${payCell(l)}</td>
        <td>${dueCell(l)}</td>
      </tr>`;
    });
  const totals = `<tr class="htql-dt-totals font-semibold"><td colspan="6">Tổng ${rows.length} phiếu</td><td class="htql-num">${fmtNum(soKien)}</td><td class="htql-num">${ccyLines(vt)}</td><td class="htql-num">${ccyLines(th)}</td><td class="text-error">còn ${ccyLines(rest, ', ')}</td><td></td></tr>`;
  return tableCard(title, 'lich-su-phieu', ['Ngày', 'Mã', 'Khách', 'Hãng', 'Đầu mục', 'Số xe / Biển số', '#Kiện', '#Tiền VT', '#Tiền hàng', 'Thanh toán', 'Hạn'], rows, totals);
}

export function slipTable(slips: SlipView[], links: Links, title = 'Phiếu thu / chi'): string {
  const thu: CcyMap = {};
  const chi: CcyMap = {};
  const off: CcyMap = {};
  const rows = slips.map((s) => {
    addCcy(s.kind === 'thu' ? thu : chi, s.tte, s.amount);
    if (s.discount) addCcy(off, s.tte, s.discount);
    const party = [
      s.khTen ? links.kh(s.khId, s.khTen) : '',
      s.ctyTen ? links.cty(s.ctyId, s.ctyTen) : '',
      s.nvTen ? `NV ${esc(s.nvTen)}` : '',
      s.chuyenXeId ? `<a href="/chuyen-xe/${encodeURIComponent(s.chuyenXeId)}" class="htql-link">${esc(s.chuyenXeId)}</a>` : '',
    ].filter(Boolean);
    const amount = links.money(s.amount, s.tte);
    return `<tr>
      <td data-sort="${s.ngay} ${s.gio}">${fmtDay(s.ngay)} <span class="htql-sub">${esc(s.gio)}</span></td>
      <td class="font-mono text-xs">${esc(s.id)}</td>
      <td>${s.kind === 'chi' ? chip('Chi', 'error') : s.kieuQt === 'ung' ? chip('Ứng', 'warning') : chip('Thu', 'success')}</td>
      <td>${links.dauMuc(s.dauMuc)}</td>
      <td>${party.join(' · ') || '—'}</td>
      <td class="htql-num text-success">${s.kind === 'thu' ? amount : ''}</td>
      <td class="htql-num text-error">${s.kind === 'chi' ? amount : ''}</td>
      <td class="htql-num">${s.discount ? fmtNum(s.discount) : ''}</td>
      <td>${esc(s.hinhThuc)}</td>
      <td>${esc(s.ghiChu)}</td>
    </tr>`;
  });
  const totals = `<tr class="htql-dt-totals font-semibold"><td colspan="5">Tổng ${rows.length} phiếu</td><td class="htql-num">${ccyLines(thu)}</td><td class="htql-num">${ccyLines(chi)}</td><td class="htql-num">${ccyLines(off)}</td><td colspan="2"></td></tr>`;
  return tableCard(title, 'lich-su-thu-chi', ['Ngày giờ', 'Mã', 'Loại', 'Đầu mục', 'Đối tượng', '#Thu', '#Chi', '#Bớt', 'HT', 'Ghi chú'], rows, totals);
}

export function payableTable(items: Payable[], links: Links, ctyNames: Map<string, string>, title = 'Chuyến / giá gốc phải trả'): string {
  let soKien = 0;
  const amount: CcyMap = {};
  const paid: CcyMap = {};
  const rest: CcyMap = {};
  const rows = [...items]
    .sort((a, b) => b.ngay.localeCompare(a.ngay))
    .map((p) => {
      const left = payableRemaining(p);
      soKien += p.soKien;
      addCcy(amount, p.tte, p.amount);
      addCcy(paid, p.tte, p.paid);
      addCcy(rest, p.tte, left);
      const href = p.kind === 'chuyen' ? `/chuyen-xe/${encodeURIComponent(p.id)}` : `/lo-hang/${encodeURIComponent(p.id)}`;
      return `<tr>
        <td data-sort="${p.ngay}">${fmtDay(p.ngay)}</td>
        <td><a href="${href}" class="htql-link font-mono text-xs">${esc(p.id)}</a></td>
        <td>${p.kind === 'chuyen' ? 'Chuyến' : 'Giá gốc'}</td>
        <td>${links.dauMuc(p.dauMuc)}</td>
        <td>${p.ctyId ? links.cty(p.ctyId, ctyNames.get(p.ctyId) || p.ctyId) : '—'}</td>
        <td>${p.soXe && p.soXe !== 'CX' ? `${esc(p.soXe)}<div class="htql-sub">${esc(p.bienSo)}</div>` : '—'}</td>
        <td class="htql-num">${p.soKien}</td>
        <td class="htql-num">${links.money(p.amount, p.tte)}</td>
        <td class="htql-num text-success">${fmtNum(p.paid)} <span class="htql-ccy">${esc(p.tte)}</span></td>
        <td class="htql-num ${left > 0 ? 'text-error font-semibold' : ''}">${fmtNum(left)} <span class="htql-ccy">${esc(p.tte)}</span></td>
      </tr>`;
    });
  const totals = `<tr class="htql-dt-totals font-semibold"><td colspan="6">Tổng ${rows.length} khoản</td><td class="htql-num">${fmtNum(soKien)}</td><td class="htql-num">${ccyLines(amount)}</td><td class="htql-num">${ccyLines(paid)}</td><td class="htql-num">${ccyLines(rest)}</td></tr>`;
  return tableCard(title, 'lich-su-phai-tra', ['Ngày', 'Mã', 'Loại', 'Đầu mục', 'Cty vận tải', 'Số xe / Biển số', '#Kiện', '#Phải trả', '#Đã trả', '#Còn nợ'], rows, totals);
}

/** Receivable, paid and owed per đầu mục, kind and currency. */
export function breakdownTable(lots: LedgerLot[], links: Links): string {
  const map = new Map<string, { dauMuc: string; loai: string; tte: string; due: number; paid: number; rest: number }>();
  for (const l of lots) {
    const parts = [
      { loai: 'vantai' as const, tte: l.tteVT, due: l.vt },
      { loai: 'tienhang' as const, tte: l.tteTH, due: l.th },
    ];
    for (const p of parts) {
      if (p.due <= 0) continue;
      const key = `${l.dauMuc}|${p.loai}|${p.tte}`;
      const row = map.get(key) || { dauMuc: l.dauMuc, loai: p.loai, tte: p.tte, due: 0, paid: 0, rest: 0 };
      const rest = remainingOf(l, p.loai);
      row.due += p.due;
      row.rest += rest;
      row.paid += p.due - rest;
      map.set(key, row);
    }
  }
  const rows = [...map.values()]
    .sort((a, b) => b.rest - a.rest || a.dauMuc.localeCompare(b.dauMuc, 'vi'))
    .map(
      (r) => `<tr><td>${links.dauMuc(r.dauMuc)}</td><td>${r.loai === 'tienhang' ? chip('Tiền hàng', 'warning') : chip('Vận tải', 'primary')}</td><td>${esc(r.tte)}</td>
        <td class="htql-num">${fmtNum(r.due)}</td><td class="htql-num text-success">${fmtNum(r.paid)}</td><td class="htql-num font-semibold ${r.rest > 0 ? 'text-error' : 'text-success'}">${fmtNum(r.rest)}</td></tr>`,
    );
  return tableCard('Bóc tách công nợ theo đầu mục', 'lich-su-dau-muc', ['Đầu mục', 'Loại', 'Tiền tệ', '#Phải thu', '#Đã thu', '#Còn nợ'], rows, '');
}

export interface Stat {
  label: string;
  value: string;
  hint?: string;
  tone?: 'error' | 'success';
}

export function statRow(stats: Stat[]): string {
  return `<div class="htql-stat-row">${stats
    .map(
      (s) => `<div class="htql-stat"><div class="htql-stat-label">${s.label}</div><div class="htql-stat-num${s.tone ? ` text-${s.tone}` : ''}">${s.value}</div>${s.hint ? `<div class="htql-sub">${s.hint}</div>` : ''}</div>`,
    )
    .join('')}</div>`;
}

export function historyView(opts: {
  title: string;
  subtitle?: string;
  actions?: string;
  stats: Stat[];
  url: string;
  range: DateRange;
  sections: string[];
}): string {
  return `${pageHeader(opts.title, { subtitle: opts.subtitle, actions: opts.actions })}
    ${statRow(opts.stats)}
    ${rangeBar(opts.url, opts.range)}
    <p class="htql-sub mb-2">Các ô tổng phía trên tính toàn bộ thời gian; bảng bên dưới theo khoảng đã chọn (${esc(opts.range.label)}).</p>
    ${opts.sections.join('')}`;
}
