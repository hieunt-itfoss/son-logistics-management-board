/** Phiếu chi: one form for create and edit, plus its APIs. */
import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { btnPrimary, card, formField, input, searchSelect } from '../utils/ui';
import { dauMucNames, loadDauMuc, transportNames } from '../utils/dau-muc';
import { esc, scriptJson } from '../utils/html';
import { todayStr } from '../utils/dates';
import { denyUnlessCanEdit, nowTime, type AppContext } from './thu-chi-common';

export const phieuChiRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const KHAC = 'khac:other';

interface Party {
  value: string;
  label: string;
}

async function loadParties(db: D1Database): Promise<Party[]> {
  const [nv, kh, hang, cty] = await Promise.all([
    db.prepare('SELECT id, ten FROM nhan_vien WHERE active = 1 ORDER BY ten').all<{ id: string; ten: string }>(),
    db.prepare('SELECT id, ten FROM khach_hang ORDER BY ten').all<{ id: string; ten: string }>(),
    db.prepare('SELECT id, ten FROM hang ORDER BY ten').all<{ id: string; ten: string }>(),
    db.prepare('SELECT id, ten FROM cty_van_tai ORDER BY ten').all<{ id: string; ten: string }>(),
  ]);
  const map = (prefix: string, tag: string, rows: { id: string; ten: string }[]) =>
    rows.map((r) => ({ value: `${prefix}:${r.id}`, label: `${tag} · ${r.ten}` }));
  return [
    ...map('nv', 'NV', nv.results),
    ...map('kh', 'KH', kh.results),
    ...map('hang', 'Hãng', hang.results),
    ...map('cty', 'Cty VT', cty.results),
    { value: KHAC, label: 'Khác (ghi tên ở ghi chú)' },
  ];
}

async function resolveNguoiNhan(db: D1Database, ref: string) {
  const empty = { khId: '', nvId: '', ctyId: '', ten: '' };
  const [kind, ...rest] = ref.split(':');
  const id = rest.join(':');
  const tables: Record<string, string> = { nv: 'nhan_vien', kh: 'khach_hang', hang: 'hang', cty: 'cty_van_tai' };
  const table = tables[kind];
  if (!table || !id) return empty;
  const row = await db.prepare(`SELECT ten FROM ${table} WHERE id = ?`).bind(id).first<{ ten: string }>();
  if (!row) return empty;
  return {
    khId: kind === 'kh' ? id : '',
    nvId: kind === 'nv' ? id : '',
    ctyId: kind === 'cty' ? id : '',
    ten: row.ten,
  };
}

const NHAN_SUFFIX = /(?:\s*·\s*)?Nhận:\s*(.+)$/u;

function appendNhan(ghiChu: string, ten: string): string {
  const base = ghiChu.replace(NHAN_SUFFIX, '').trim();
  if (!ten) return base;
  return base ? `${base} · Nhận: ${ten}` : `Nhận: ${ten}`;
}

async function renderForm(c: AppContext, editId: string) {
  const db = c.env.DB;
  const pc = editId
    ? await db.prepare('SELECT * FROM phieu_chi WHERE id = ?').bind(editId).first<Record<string, string | number>>()
    : null;
  if (editId && !pc) return c.notFound();

  const [parties, dauMuc, trips] = await Promise.all([
    loadParties(db),
    loadDauMuc(db),
    db
      .prepare(
        `SELECT cx.id, t.ten AS tuyen_ten, x.so_xe FROM chuyen_xe cx
         LEFT JOIN tuyen t ON cx.tuyen_id = t.id LEFT JOIN xe x ON cx.xe_id = x.id
         ORDER BY cx.ngay_di DESC LIMIT 200`,
      )
      .all<{ id: string; tuyen_ten: string | null; so_xe: string | null }>(),
  ]);
  const names = dauMucNames(dauMuc, 'chi', String(pc?.dau_muc || ''));
  const transport = transportNames(dauMuc);

  const note = String(pc?.ghi_chu || '');
  let nhan = '';
  if (pc?.nhan_vien_id) nhan = `nv:${pc.nhan_vien_id}`;
  else if (pc?.khach_hang_id) nhan = `kh:${pc.khach_hang_id}`;
  else if (pc?.cty_vt_id) nhan = `cty:${pc.cty_vt_id}`;
  else {
    const name = NHAN_SUFFIX.exec(note)?.[1]?.trim();
    nhan = name ? parties.find((p) => p.value.startsWith('hang:') && p.label === `Hãng · ${name}`)?.value || '' : '';
  }
  const plainNote = nhan ? note.replace(NHAN_SUFFIX, '').trim() : note;
  const title = editId ? 'Sửa phiếu chi' : 'Phiếu chi';
  const money = { so_tien: Number(pc?.so_tien) || '', tien_te: String(pc?.tien_te || 'PLN'), hinh_thuc: String(pc?.hinh_thuc || 'TM') };

  const content = `
    <div class="max-w-3xl mx-auto">
      <div class="flex items-center gap-3 mb-3">
        <a href="/thu-chi" class="text-bodytext hover:text-dark dark:hover:text-white" aria-label="Quay lại"><iconify-icon icon="solar:arrow-left-linear" class="text-xl"></iconify-icon></a>
        <h2 class="text-lg font-semibold text-dark dark:text-white">${title} ${editId ? `<span class="font-mono text-sm text-bodytext">${esc(editId)}</span>` : ''}</h2>
      </div>
      ${card({
        body: `<form id="formChi" class="space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            ${formField('Ngày', input({ type: 'date', name: 'ngay', id: 'pc_ngay', value: String(pc?.ngay || todayStr()), required: true }))}
            ${formField('Giờ', input({ type: 'time', name: 'gio', id: 'pc_gio', value: String(pc?.gio || nowTime()) }))}
            ${formField(
              'Đầu mục',
              searchSelect({
                name: 'dau_muc',
                id: 'pc_dm',
                value: String(pc?.dau_muc || transport[0] || names[0] || ''),
                options: names.map((n) => ({ value: n, label: n })),
              }),
              { required: true },
            )}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-[1.5fr_1fr] gap-2">
            ${formField(
              'Người nhận tiền (nhân viên nếu là ứng lương)',
              searchSelect({ name: 'nguoi_nhan', id: 'pc_nhan', placeholder: 'Gõ tên người nhận...', emptyLabel: '— Chọn —', value: nhan, options: parties }),
            )}
            ${formField(
              'Chuyến (nếu chi vận tải)',
              searchSelect({
                name: 'chuyen_xe_id',
                id: 'pc_chuyen',
                placeholder: 'Gõ mã chuyến...',
                emptyLabel: '— Không —',
                value: String(pc?.chuyen_xe_id || ''),
                options: trips.results.map((t) => ({ value: t.id, label: `${t.id} (${t.so_xe || '?'} — ${t.tuyen_ten || '?'})` })),
              }),
            )}
          </div>
          <div id="pcRows" class="space-y-2"></div>
          ${editId ? '' : '<button type="button" id="pcAdd" class="htql-pill">+ Thêm khoản (mệnh giá khác)</button>'}
          <div class="grid grid-cols-1 sm:grid-cols-[3fr_1fr] gap-2 items-end">
            ${formField('Ghi chú', input({ type: 'text', name: 'ghi_chu', id: 'pc_ghi', value: plainNote }))}
            <label class="flex items-center gap-2 py-2 cursor-pointer text-sm">
              <input type="checkbox" id="pc_phaiThuVe" class="rounded w-4 h-4"${Number(pc?.phai_thu_ve) ? ' checked' : ''}> Phải thu về
            </label>
          </div>
          <div class="flex justify-end gap-2 pt-2 border-t border-light-dark">
            <a href="/thu-chi" class="btn-outline border-bordergray text-link dark:text-darklink">Hủy</a>
            ${btnPrimary(editId ? 'Lưu thay đổi' : 'Lưu phiếu chi', { type: 'submit', class: 'bg-error hover:bg-erroremphasis' })}
          </div>
        </form>`,
      })}
    </div>

    <script>
    (function () {
      var EDIT_ID = ${scriptJson(editId)};
      var rows = [${scriptJson(money)}];
      var box = document.getElementById('pcRows');
      var TTE = ['PLN', 'EUR', 'USD'];

      function render() {
        box.innerHTML = rows.map(function (r, i) {
          var opt = function (list, current) {
            return list.map(function (v) { return '<option value="' + v + '"' + (v === current ? ' selected' : '') + '>' + v + '</option>'; }).join('');
          };
          return '<div class="grid grid-cols-[2fr_1fr_1fr_auto] gap-2 items-end">'
            + '<label class="text-xs font-medium">Số tiền<input type="number" step="0.01" min="0" required class="form-control w-full text-right font-semibold" data-i="' + i + '" data-f="so_tien" value="' + (r.so_tien || '') + '"></label>'
            + '<label class="text-xs font-medium">Mệnh giá<select class="form-control w-full" data-i="' + i + '" data-f="tien_te">' + opt(TTE, r.tien_te) + '</select></label>'
            + '<label class="text-xs font-medium">Hình thức<select class="form-control w-full" data-i="' + i + '" data-f="hinh_thuc">' + opt(['TM', 'CK'], r.hinh_thuc) + '</select></label>'
            + (rows.length > 1 ? '<button type="button" class="htql-pill text-error" data-del="' + i + '">Xoá</button>' : '<span></span>')
            + '</div>';
        }).join('');
      }

      box.addEventListener('input', function (e) {
        var t = e.target;
        if (t.dataset.f) rows[Number(t.dataset.i)][t.dataset.f] = t.value;
      });
      box.addEventListener('click', function (e) {
        var del = e.target.closest('[data-del]');
        if (del) { rows.splice(Number(del.dataset.del), 1); render(); }
      });
      var add = document.getElementById('pcAdd');
      if (add) add.addEventListener('click', function () { rows.push({ so_tien: '', tien_te: 'PLN', hinh_thuc: 'TM' }); render(); });

      document.getElementById('formChi').addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = {
          ngay: document.getElementById('pc_ngay').value,
          gio: document.getElementById('pc_gio').value,
          dau_muc: document.getElementById('pc_dm').value,
          nguoi_nhan: document.getElementById('pc_nhan').value,
          chuyen_xe_id: document.getElementById('pc_chuyen').value,
          ghi_chu: document.getElementById('pc_ghi').value,
          phai_thu_ve: document.getElementById('pc_phaiThuVe').checked ? 1 : 0,
          rows: rows.map(function (r) { return { so_tien: Number(r.so_tien) || 0, tien_te: r.tien_te, hinh_thuc: r.hinh_thuc }; }),
        };
        var res = await fetch('/thu-chi/api/phieu-chi' + (EDIT_ID ? '/' + encodeURIComponent(EDIT_ID) : ''), {
          method: EDIT_ID ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.ok) window.location.href = '/thu-chi';
        else { var err = await res.json().catch(function () { return {}; }); htqlAlert(err.error || 'Lỗi'); }
      });

      render();
    })();
    </script>`;

  return c.html(layout(title, content, c.get('user'), 'thu-chi'));
}

phieuChiRoutes.get('/chi/create', (c) => {
  if (!c.get('perms').canEdit) return c.redirect('/thu-chi?denied=edit');
  return renderForm(c, '');
});

phieuChiRoutes.get('/chi/:id/edit', (c) => {
  if (!c.get('perms').canEdit) return c.redirect('/thu-chi?denied=edit');
  return renderForm(c, c.req.param('id'));
});

interface ExpenseBody {
  ngay?: string;
  gio?: string;
  dau_muc?: string;
  nguoi_nhan?: string;
  chuyen_xe_id?: string;
  ghi_chu?: string;
  phai_thu_ve?: number;
  rows?: { so_tien: number; tien_te?: string; hinh_thuc?: string }[];
}

async function markTripPaid(db: D1Database, chuyenXeId: string, dauMuc: string, ngay: string) {
  if (!chuyenXeId || !transportNames(await loadDauMuc(db)).includes(dauMuc)) return;
  await db
    .prepare(`UPDATE chuyen_xe SET da_thanh_toan = 1, ngay_thanh_toan = ?, updated_at = datetime('now') WHERE id = ?`)
    .bind(ngay, chuyenXeId)
    .run();
}

async function readBody(c: AppContext) {
  const body = await c.req.json<ExpenseBody>();
  const rows = (body.rows || []).filter((r) => Number(r.so_tien) > 0);
  const dauMuc = String(body.dau_muc || '').trim();
  const nhan = await resolveNguoiNhan(c.env.DB, String(body.nguoi_nhan || ''));
  return {
    rows,
    dauMuc,
    nhan,
    ngay: String(body.ngay || todayStr()),
    gio: String(body.gio || ''),
    chuyenXeId: String(body.chuyen_xe_id || ''),
    ghiChu: appendNhan(String(body.ghi_chu || ''), nhan.ten),
    phaiThuVe: Number(body.phai_thu_ve) ? 1 : 0,
  };
}

phieuChiRoutes.post('/api/phieu-chi', async (c) => {
  const denied = denyUnlessCanEdit(c);
  if (denied) return denied;
  const v = await readBody(c);
  if (!v.dauMuc || !v.rows.length) return c.json({ error: 'Cần đầu mục và số tiền > 0' }, 400);

  const baseId = `PC-${Date.now().toString(36)}`;
  const ids = v.rows.map((_, i) => (i === 0 ? baseId : `${baseId}-${i + 1}`));
  await c.env.DB.batch(
    v.rows.map((r, i) =>
      c.env.DB.prepare(
        `INSERT INTO phieu_chi (id, ngay, dau_muc, chuyen_xe_id, khach_hang_id, nhan_vien_id, cty_vt_id, so_tien, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, phai_thu_ve, lo_ids, kieu_qt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'trahet')`,
      ).bind(
        ids[i], v.ngay, v.dauMuc, v.chuyenXeId, v.nhan.khId, v.nhan.nvId, v.nhan.ctyId, Number(r.so_tien),
        String(r.tien_te || 'PLN'), r.hinh_thuc === 'CK' ? 'CK' : 'TM', v.ghiChu, c.get('user').display_name,
        v.gio, v.phaiThuVe,
      ),
    ),
  );
  await markTripPaid(c.env.DB, v.chuyenXeId, v.dauMuc, v.ngay);
  return c.json({ success: true, id: ids[0], ids, count: ids.length }, 201);
});

phieuChiRoutes.put('/api/phieu-chi/:id', async (c) => {
  const denied = denyUnlessCanEdit(c);
  if (denied) return denied;
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id FROM phieu_chi WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Không tìm thấy phiếu chi' }, 404);
  const v = await readBody(c);
  const row = v.rows[0];
  if (!v.dauMuc || !row) return c.json({ error: 'Cần đầu mục và số tiền > 0' }, 400);

  await c.env.DB.prepare(
    `UPDATE phieu_chi SET ngay=?, gio=?, dau_muc=?, chuyen_xe_id=?, khach_hang_id=?, nhan_vien_id=?, cty_vt_id=?,
       so_tien=?, tien_te=?, hinh_thuc=?, ghi_chu=?, phai_thu_ve=? WHERE id=?`,
  )
    .bind(
      v.ngay, v.gio, v.dauMuc, v.chuyenXeId, v.nhan.khId, v.nhan.nvId, v.nhan.ctyId, Number(row.so_tien),
      String(row.tien_te || 'PLN'), row.hinh_thuc === 'CK' ? 'CK' : 'TM', v.ghiChu, v.phaiThuVe, id,
    )
    .run();
  await markTripPaid(c.env.DB, v.chuyenXeId, v.dauMuc, v.ngay);
  return c.json({ success: true, id });
});

phieuChiRoutes.post('/api/phieu-chi/:id/delete', async (c) => {
  const denied = denyUnlessCanEdit(c);
  if (denied) return denied;
  await c.env.DB.prepare('DELETE FROM phieu_chi WHERE id = ?').bind(c.req.param('id')).run();
  return c.json({ success: true });
});
