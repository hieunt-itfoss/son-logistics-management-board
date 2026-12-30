import { Hono } from 'hono';
import { DAU_MUC_PHI_KHO } from '../utils/dau-muc';
import { loadLedger } from '../utils/ledger';
import { todayStr } from '../utils/dates';
import { STORAGE_FEE_PLN, billedThrough, unbilledDays } from '../utils/storage-fee';
import { audit } from './lo-hang-form';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import {
  pageHeader, card, dataTable, tableRow, tableEmpty, tableActions,
  formGroup, input, searchSelect, btnPrimary, btnSecondary, badge,
} from '../utils/ui';

export const khoRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtNum = (n: number): string => n.toLocaleString('vi-VN');

function fmtDate(d: string | null | undefined): string {
  if (!d) return '-';
  const parts = d.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
  return d;
}

/* ══════════════════════════════════════════════════════════════
   GET / - Main Kho view (warehouse - unreturned cargo)
   ══════════════════════════════════════════════════════════════ */
khoRoutes.get('/', async (c) => {
  const user = c.get('user');
  const perms = c.get('perms');
  const canEdit = perms.canEdit;
  const sortOpt = c.req.query('sort') || 'newest';
  const dgKho = Number(c.req.query('dg')) || 5;

  let orderBy: string;
  switch (sortOpt) {
    case 'oldest': orderBy = 'cx.ngay_di ASC, cx.id ASC'; break;
    case 'ten': orderBy = 'kh.ten ASC'; break;
    case 'tuyen': orderBy = 't.ten ASC'; break;
    default: orderBy = 'cx.ngay_di DESC, cx.id DESC'; break;
  }

  const { results } = await c.env.DB.prepare(
    `SELECT lh.id, lh.so_kien, lh.da_tra_hang, lh.ly_do_thieu,
            lh.khach_hang_id, lh.hang_id,
            kh.ten AS khach_hang_ten, kh.ma_kh,
            h.ten AS hang_ten,
            cx.id AS chuyen_id, cx.ngay_di, cx.ngay_den AS ngay_ve,
            t.ten AS tuyen_ten, t.mau AS tuyen_mau,
            (lh.so_kien - lh.da_tra_hang) AS chua_tra
     FROM lo_hang lh
     LEFT JOIN khach_hang kh ON lh.khach_hang_id = kh.id
     LEFT JOIN hang h ON lh.hang_id = h.id
     LEFT JOIN chuyen_xe cx ON lh.chuyen_xe_id = cx.id
     LEFT JOIN tuyen t ON cx.tuyen_id = t.id
     WHERE lh.so_kien > lh.da_tra_hang
     ORDER BY ${orderBy}`,
  ).all();

  type KhoRow = Record<string, unknown>;
  const lots = results as KhoRow[];
  const today = new Date();
  const ledger = await loadLedger(c.env.DB);
  const billed = billedThrough(ledger);

  let totalKien = 0;
  let tongTienKho = 0;

  const rowData: {
    id: string; khTen: string; maKh: string; hangTen: string;
    tuyenTen: string; tuyenMau: string; chuyenId: string;
    ngayDi: string; ngayVe: string; soNgayKho: number;
    conLuu: number; dgKhoVal: number; tienKho: number;
    lyDoThieu: string; khachId: string;
  }[] = [];

  for (const lh of lots) {
    const conLuu = Number(lh.chua_tra) || 0;
    totalKien += conLuu;
    const ngayVe = String(lh.ngay_ve || '');
    let soNgayKho = 0;
    if (ngayVe) {
      soNgayKho = Math.floor((today.getTime() - new Date(ngayVe).getTime()) / 86400000);
      if (soNgayKho < 0) soNgayKho = 0;
    }
    const lot = ledger.lotById.get(String(lh.id));
    const tienKho = lot ? conLuu * dgKho * unbilledDays(lot, billed) : 0;
    tongTienKho += tienKho;

    rowData.push({
      id: String(lh.id),
      khTen: String(lh.khach_hang_ten || '-'),
      maKh: String(lh.ma_kh || ''),
      hangTen: String(lh.hang_ten || '-'),
      tuyenTen: String(lh.tuyen_ten || '-'),
      tuyenMau: String(lh.tuyen_mau || ''),
      chuyenId: String(lh.chuyen_id || ''),
      ngayDi: String(lh.ngay_di || ''),
      ngayVe,
      soNgayKho,
      conLuu,
      dgKhoVal: dgKho,
      tienKho,
      lyDoThieu: String(lh.ly_do_thieu || ''),
      khachId: String(lh.khach_hang_id || ''),
    });
  }

  const rows = rowData.map((r) => {
    const khoColor = r.soNgayKho > 14 ? 'text-error' : r.soNgayKho > 7 ? 'text-warning' : '';
    const khoWeight = r.soNgayKho > 7 ? 'font-bold' : '';
    const tienColor = r.tienKho > 500 ? 'text-error' : '';

    const editBtn = canEdit
      ? `<button type="button" class="htql-table-action htql-table-action--edit" onclick="showUpdateForm('${esc(r.id)}', ${r.conLuu + (Number(r.conLuu) === Number(r.conLuu) ? 0 : 0)}, 0)" title="Cập nhật trả hàng" aria-label="Sửa">
          <iconify-icon icon="solar:pen-2-linear" width="18"></iconify-icon>
        </button>`
      : '-';

    return tableRow([
      `<input type="checkbox" class="kho-check rounded" data-id="${esc(r.id)}" data-con="${r.conLuu}" data-kh="${esc(r.khachId)}" data-phi="${r.tienKho}" />`,
      `<a href="/lo-hang/${esc(r.id)}" class="text-primary hover:underline font-mono text-xs">${esc(r.id)}</a>`,
      `<a href="/doi-tac?tab=kh" class="hover:underline"><strong>${esc(r.khTen)}</strong></a> <span class="text-bodytext text-xs">(${esc(r.maKh)})</span>`,
      esc(r.hangTen),
      r.tuyenMau ? `<span class="inline-block px-2 py-0.5 rounded text-xs font-medium" style="background:${esc(r.tuyenMau)}20;color:${esc(r.tuyenMau)}">${esc(r.tuyenTen)}</span>` : esc(r.tuyenTen),
      r.chuyenId ? `<a href="/chuyen-xe/${esc(r.chuyenId)}" class="text-primary hover:underline font-mono text-xs">${esc(r.chuyenId)}</a>` : '<span class="text-bodytext">-</span>',
      fmtDate(r.ngayDi),
      fmtDate(r.ngayVe),
      `<span class="${khoColor} ${khoWeight}">${r.soNgayKho > 0 ? r.soNgayKho + 'd' : '-'}</span>`,
      `<span class="font-semibold">${r.conLuu}</span>`,
      `${dgKho} PLN`,
      `<span class="${tienColor}">${r.tienKho > 0 ? fmtNum(r.tienKho) + ' PLN' : '-'}</span>`,
      `<span class="text-xs text-bodytext max-w-[120px] truncate inline-block">${esc(r.lyDoThieu) || '-'}</span>`,
      `<div class="flex items-center justify-center gap-1">${editBtn}</div>`,
    ]);
  }).join('');

  const sortOptions = [
    { value: 'newest', label: 'Mới → Cũ' },
    { value: 'oldest', label: 'Cũ → Mới' },
    { value: 'ten', label: 'Theo tên khách' },
    { value: 'tuyen', label: 'Theo tuyến' },
  ];

  const content = `
    ${pageHeader('Kho - Hàng còn lưu', {
      subtitle: `Tổng <strong class="text-primary text-lg">${totalKien}</strong> kiện · ${lots.length} phiếu · Phí lưu kho chưa tính: <strong class="text-warning">${fmtNum(tongTienKho)} PLN</strong>`,
    })}

    <!-- Sort + unit price toolbar -->
    ${card({
      body: `<form method="get" action="/kho" class="flex flex-wrap items-center gap-3">
        <span class="text-xs font-semibold text-warning uppercase flex items-center gap-1">
          <iconify-icon icon="solar:sort-by-alphabet-linear" width="16"></iconify-icon> Sắp xếp
        </span>
        ${searchSelect({
          name: 'sort', class: 'w-[10rem] shrink-0', value: sortOpt, placeholder: 'Sắp xếp',
          options: sortOptions,
        })}
        <span class="text-xs text-bodytext dark:text-darklink ml-2">Đơn giá lưu kho/kiện/ngày:</span>
        <input type="number" name="dg" value="${dgKho}" step="0.5" min="0" class="form-control w-20" />
        <span class="text-xs text-bodytext">PLN</span>
        ${btnPrimary('Áp dụng', { type: 'submit', icon: 'solar:check-circle-linear' })}
      </form>`,
      class: 'mb-4',
    })}

    <!-- Bulk action bar (hidden, shown via JS) -->
    <div id="bulkBar" class="hidden mb-4">
      ${card({
        body: `<div class="flex flex-wrap items-center gap-3">
          <span class="text-sm font-semibold text-dark dark:text-white" id="bulkCount">0 phiếu đã chọn</span>
          ${canEdit ? `
            <button type="button" class="btn bg-success hover:bg-successemphasis text-white text-sm flex items-center gap-1.5 cursor-pointer" onclick="bulkXuatKho()">
              <iconify-icon icon="solar:export-linear"></iconify-icon> Đã xuất kho (trả hết)
            </button>
            <button type="button" class="btn bg-warning hover:bg-warningemphasis text-white text-sm flex items-center gap-1.5 cursor-pointer" onclick="bulkTinhPhi()">
              <iconify-icon icon="solar:wallet-money-linear"></iconify-icon> Tính phí lưu kho (ghi nợ khách)
            </button>
          ` : ''}
          <button type="button" class="btn-outline border-bordergray text-bodytext dark:text-darklink text-sm ml-auto cursor-pointer" onclick="clearSelection()">✕ Bỏ chọn</button>
        </div>`,
        class: 'border-primary border-2',
      })}
    </div>

    <!-- Update form (hidden) -->
    <div id="updateForm" class="hidden mb-6">
      ${card({
        title: 'Cập nhật đã trả hàng',
        body: `<form id="khoForm" class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <input type="hidden" name="id" id="khoId">
        ${formGroup('Tổng kiện', input({ type: 'text', id: 'khoTongKien', disabled: true }))}
        ${formGroup('Đã trả hàng (trước)', input({ type: 'text', id: 'khoDaTraCu', disabled: true }))}
        ${formGroup('Đã trả hàng (mới)', input({ type: 'number', name: 'da_tra_hang', id: 'khoDaTraMoi', required: true }))}
        <div class="sm:col-span-3">${formGroup('Lý do thiếu (nếu có)', input({ type: 'text', name: 'ly_do_thieu', id: 'khoLyDo' }))}</div>
        <div class="sm:col-span-3 flex gap-2">
          ${btnPrimary('Lưu', { type: 'submit' })}
          ${btnSecondary('Hủy', { onclick: 'hideUpdateForm()' })}
        </div>
      </form>`,
      })}
    </div>

    ${dataTable(
      ['<input type="checkbox" id="selectAllKho" class="rounded" />', 'Phiếu', 'Khách', 'Hãng', 'Tuyến', 'Chuyến', 'Ngày đi', 'Ngày về', 'Ngày kho', 'Còn lưu', 'Đơn giá', 'Phí chưa tính', 'Ghi chú', '⚙'],
      rows || tableEmpty(14, 'Không có hàng trong kho'),
    )}

    <script>
    const selectedKho = new Set();
    const dgKho = ${dgKho};

    function updateBulkBar() {
      const bar = document.getElementById('bulkBar');
      const cnt = document.getElementById('bulkCount');
      if (selectedKho.size > 0) {
        bar.classList.remove('hidden');
        cnt.textContent = selectedKho.size + ' phiếu đã chọn';
      } else {
        bar.classList.add('hidden');
      }
    }

    document.querySelectorAll('.kho-check').forEach(cb => {
      cb.addEventListener('change', function() {
        const id = this.dataset.id;
        if (this.checked) selectedKho.add(id); else selectedKho.delete(id);
        updateBulkBar();
      });
    });

    document.getElementById('selectAllKho')?.addEventListener('change', function() {
      document.querySelectorAll('.kho-check').forEach(cb => {
        cb.checked = this.checked;
        const id = cb.dataset.id;
        if (this.checked) selectedKho.add(id); else selectedKho.delete(id);
      });
      updateBulkBar();
    });

    function clearSelection() {
      selectedKho.clear();
      document.querySelectorAll('.kho-check').forEach(cb => cb.checked = false);
      document.getElementById('selectAllKho').checked = false;
      updateBulkBar();
    }

    async function bulkXuatKho() {
      if (selectedKho.size === 0) return;
      if (!(await htqlConfirm('Đánh dấu ' + selectedKho.size + ' phiếu = đã trả hàng đủ?'))) return;
      const ids = Array.from(selectedKho);
      const res = await fetch('/kho/api/kho/bulk-xuat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      });
      if (res.ok) { location.reload(); } else { const e = await res.json(); htqlAlert(e.error || 'Lỗi'); }
    }

    async function bulkTinhPhi() {
      if (selectedKho.size === 0) return;
      const ids = Array.from(selectedKho);
      const res = await fetch('/kho/api/kho/bulk-tinh-phi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, don_gia: dgKho })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.created === 0) { htqlAlert('Không có phiếu nào còn phí lưu kho chưa tính'); return; }
        await htqlAlert('Đã ghi nợ ' + data.created + ' khoản phí lưu kho');
        location.reload();
      } else { const e = await res.json(); htqlAlert(e.error || 'Lỗi'); }
    }

    function showUpdateForm(id, soKien, daTra) {
      // We need to fetch the lot details
      fetch('/kho/api/kho/lot/' + encodeURIComponent(id)).then(r => r.json()).then(lot => {
        document.getElementById('khoId').value = lot.id;
        document.getElementById('khoTongKien').value = lot.so_kien;
        document.getElementById('khoDaTraCu').value = lot.da_tra_hang;
        document.getElementById('khoDaTraMoi').value = lot.da_tra_hang;
        document.getElementById('khoDaTraMoi').max = lot.so_kien;
        document.getElementById('khoLyDo').value = lot.ly_do_thieu || '';
        document.getElementById('updateForm').classList.remove('hidden');
        document.getElementById('updateForm').scrollIntoView({ behavior: 'smooth' });
      });
    }
    function hideUpdateForm() {
      document.getElementById('updateForm').classList.add('hidden');
      document.getElementById('khoForm').reset();
    }
    document.getElementById('khoForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('khoId').value;
      const da_tra_hang = Number(document.getElementById('khoDaTraMoi').value);
      const ly_do_thieu = document.getElementById('khoLyDo').value;
      const res = await fetch('/kho/api/kho/update-delivered', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, da_tra_hang, ly_do_thieu })
      });
      if (res.ok) { location.reload(); } else { const err = await res.json(); htqlAlert(err.error || 'Lỗi'); }
    });
    </script>
  `;

  return c.html(layout('Kho', content, user, 'kho'));
});

/* ══════════════════════════════════════════════════════════════
   API: Get lot details
   ══════════════════════════════════════════════════════════════ */
khoRoutes.get('/api/kho/lot/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare(
    'SELECT id, so_kien, da_tra_hang, ly_do_thieu FROM lo_hang WHERE id = ?',
  ).bind(id).first();
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(row);
});

/* ══════════════════════════════════════════════════════════════
   API: List kho (JSON)
   ══════════════════════════════════════════════════════════════ */
khoRoutes.get('/api/kho', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT lh.*, kh.ten as khach_hang_ten, h.ten as hang_ten, cx.ngay_di, cx.ngay_den as ngay_ve, t.ten as tuyen_ten,
            (lh.so_kien - lh.da_tra_hang) as chua_tra
     FROM lo_hang lh
     LEFT JOIN khach_hang kh ON lh.khach_hang_id = kh.id
     LEFT JOIN hang h ON lh.hang_id = h.id
     LEFT JOIN chuyen_xe cx ON lh.chuyen_xe_id = cx.id
     LEFT JOIN tuyen t ON cx.tuyen_id = t.id
     WHERE lh.so_kien > lh.da_tra_hang
     ORDER BY lh.created_at DESC`,
  ).all<Record<string, unknown>>();
  if (!c.get('perms').canViewCost) {
    for (const row of results) {
      delete row.gia_goc;
      delete row.tien_te_goc;
    }
  }
  return c.json(results);
});

/* ══════════════════════════════════════════════════════════════
   POST /api/kho/update-delivered - Update da_tra_hang
   ══════════════════════════════════════════════════════════════ */
khoRoutes.post('/api/kho/update-delivered', async (c) => {
  const body = await c.req.json();
  await c.env.DB.prepare(
    "UPDATE lo_hang SET da_tra_hang=?, ly_do_thieu=?, updated_at=datetime('now') WHERE id=?",
  ).bind(body.da_tra_hang, body.ly_do_thieu || '', body.id).run();
  return c.json({ success: true });
});

/* ══════════════════════════════════════════════════════════════
   POST /api/kho/bulk-xuat - Bulk mark lots as fully returned
   ══════════════════════════════════════════════════════════════ */
khoRoutes.post('/api/kho/bulk-xuat', async (c) => {
  const body = await c.req.json();
  const ids: string[] = body.ids || [];
  if (ids.length === 0) return c.json({ error: 'No IDs' }, 400);

  const stmts = ids.map(id =>
    c.env.DB.prepare(
      "UPDATE lo_hang SET da_tra_hang = so_kien, updated_at = datetime('now') WHERE id = ?",
    ).bind(id),
  );
  await c.env.DB.batch(stmts);
  return c.json({ success: true, count: ids.length });
});

/* ══════════════════════════════════════════════════════════════
   POST /api/kho/bulk-tinh-phi - Charge unbilled storage days as unpaid slips
   ══════════════════════════════════════════════════════════════ */
khoRoutes.post('/api/kho/bulk-tinh-phi', async (c) => {
  if (!c.get('perms').canEdit) return c.json({ error: 'Không có quyền tính phí' }, 403);
  const body = await c.req.json<{ ids?: string[]; don_gia?: number }>();
  const ids = [...new Set(body.ids || [])];
  const donGia = Number(body.don_gia) > 0 ? Number(body.don_gia) : STORAGE_FEE_PLN;
  if (ids.length === 0) return c.json({ error: 'No IDs' }, 400);

  const db = c.env.DB;
  const user = c.get('user');
  const ledger = await loadLedger(db);
  const billed = billedThrough(ledger);
  const today = todayStr();
  const stmts: D1PreparedStatement[] = [];

  for (const id of ids) {
    const lot = ledger.lotById.get(id);
    if (!lot || lot.loaiPhieu !== 'hang' || !lot.khId) continue;
    const left = lot.soKien - lot.daTra;
    const days = unbilledDays(lot, billed, today);
    const fee = Math.round(left * donGia * days * 100) / 100;
    if (fee <= 0) continue;
    // One id per goods slip and day, so a repeated request cannot charge twice.
    stmts.push(
      db.prepare(
        `INSERT OR IGNORE INTO lo_hang (id, loai_phieu, chuyen_xe_id, khach_hang_id, hang_id, so_kien, da_tra_hang, ly_do_thieu,
           don_gia, tien_te, thanh_tien, so_tien_hang, giam_gia, nguoi_tao, ngay, dau_muc, phi_kho_lo_id, phi_kho_den)
         VALUES (?, 'tien', '', ?, '', 0, 0, ?, 0, 'PLN', ?, 0, 0, ?, ?, ?, ?, ?)`,
      ).bind(
        `PK${today.replaceAll('-', '').slice(2)}-${lot.id}`, lot.khId,
        `Lưu kho ${lot.id}: ${left} kiện × ${donGia} PLN × ${days} ngày`,
        fee, user.display_name, today, DAU_MUC_PHI_KHO, lot.id, today,
      ),
    );
  }

  if (stmts.length === 0) return c.json({ success: true, created: 0 });
  const created = (await db.batch(stmts)).reduce((n, r) => n + r.meta.changes, 0);
  if (created) await audit(db, user, 'Tính phí lưu kho', `${created} phiếu`, `${donGia} PLN/kiện/ngày`);
  return c.json({ success: true, created });
});
