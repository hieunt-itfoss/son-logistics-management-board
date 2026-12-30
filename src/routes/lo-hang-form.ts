/** Phiếu: create, detail/edit and the quick-create popups used by the form. */
import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { hasPermission } from '../middleware/auth';
import { badge, btnDanger, btnPrimary, card, formField, input, kpiCard, pageHeader, searchSelect, type ComboboxOption } from '../utils/ui';
import { ccyLines, chip, dueCell, esc, makeLinks, payCell, scriptJson } from '../utils/html';
import { fmtDay, todayStr } from '../utils/dates';
import { addCcy, fmtNum, type CcyMap } from '../utils/finance';
import { dauMucNames, loadDauMuc, DAU_MUC_TIEN_HANG } from '../utils/dau-muc';
import { loadLedger, parseIds } from '../utils/ledger';
import { genMaChuyen } from './chuyen-xe';

export const loHangFormRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const TTE = ['PLN', 'EUR', 'USD'];
const tteOptions = TTE.map((t) => ({ value: t, label: t }));

interface SlipRow {
  id: string;
  loai_phieu: string;
  chuyen_xe_id: string;
  khach_hang_id: string;
  hang_id: string;
  so_kien: number;
  da_tra_hang: number;
  don_gia: number;
  tien_te: string;
  thanh_tien: number;
  so_tien_hang: number;
  tien_te_th: string;
  giam_gia: number;
  gia_goc: number;
  tien_te_goc: string;
  doi_tac_vt_id: string;
  nguoi_tao: string;
  nguoi_thu: string;
  ly_do_thieu: string;
  ngay: string;
  dau_muc: string;
  anh_goc_id: string;
}

interface Choices {
  kh: ComboboxOption[];
  hang: ComboboxOption[];
  chuyen: ComboboxOption[];
  cty: ComboboxOption[];
  nv: ComboboxOption[];
  dauMuc: ComboboxOption[];
}

async function loadChoices(db: D1Database, currentDauMuc = ''): Promise<Choices> {
  const [kh, hang, cx, cty, nv, dauMuc] = await Promise.all([
    db.prepare('SELECT id, ten, ma_kh, bang_gia_ds FROM khach_hang ORDER BY ten').all<{ id: string; ten: string; ma_kh: string; bang_gia_ds: string }>(),
    db.prepare("SELECT id, ten FROM hang WHERE id <> 'H-NONE' ORDER BY ten").all<{ id: string; ten: string }>(),
    db
      .prepare(
        `SELECT cx.id, t.ten AS tuyen_ten, x.bien_so, cx.ngay_di FROM chuyen_xe cx
         LEFT JOIN tuyen t ON cx.tuyen_id = t.id LEFT JOIN xe x ON cx.xe_id = x.id
         ORDER BY cx.ngay_di DESC LIMIT 200`,
      )
      .all<{ id: string; tuyen_ten: string | null; bien_so: string | null; ngay_di: string | null }>(),
    db.prepare('SELECT id, ten FROM cty_van_tai ORDER BY ten').all<{ id: string; ten: string }>(),
    db.prepare('SELECT id, ten FROM nhan_vien WHERE active = 1 ORDER BY ten').all<{ id: string; ten: string }>(),
    loadDauMuc(db),
  ]);
  const plain = (rows: { id: string; ten: string }[]) => rows.map((r) => ({ value: r.id, label: r.ten }));
  return {
    kh: kh.results.map((k) => ({ value: k.id, label: `${k.ma_kh} - ${k.ten}`, data: { gia: k.bang_gia_ds || '' } })),
    hang: plain(hang.results),
    chuyen: cx.results.map((r) => ({ value: r.id, label: `${r.id} | ${r.tuyen_ten || '-'} | ${r.bien_so || '-'} | ${r.ngay_di || '-'}` })),
    cty: plain(cty.results),
    nv: plain(nv.results),
    dauMuc: dauMucNames(dauMuc, 'thu', currentDauMuc).map((n) => ({ value: n, label: n })),
  };
}

/** A combobox with "+ Tạo mới" both as a button and inside the dropdown. */
function creatable(
  label: string,
  kind: 'kh' | 'hang' | 'chuyen' | 'cty',
  opts: { name: string; id: string; options: ComboboxOption[]; value?: string; emptyLabel?: string; placeholder?: string; only?: string; required?: boolean },
): string {
  return `<div${opts.only ? ` data-only="${opts.only}"` : ''}>
    <div class="flex items-center justify-between gap-2 mb-1">
      <label class="block text-sm font-medium text-dark dark:text-white">${label}${opts.required ? ' <span class="text-error">*</span>' : ''}</label>
      <button type="button" class="htql-link text-xs cursor-pointer" data-quick-create="${kind}" data-target="${opts.id}">+ Tạo mới</button>
    </div>
    <div data-create-kind="${kind}">${searchSelect(opts)}</div>
  </div>`;
}

const only = (mode: 'hang' | 'tien', html: string) => `<div data-only="${mode}">${html}</div>`;

const amountWithCcy = (label: string, name: string, value: number | string, tteName: string, tte: string) =>
  formField(
    label,
    `<div class="flex gap-1.5 items-center min-w-0">
      ${input({ type: 'number', name, value: String(value), step: '0.01', min: '0', class: 'min-w-0 flex-1' })}
      ${searchSelect({ name: tteName, id: tteName, size: 'sm', class: 'w-[4.5rem] shrink-0', value: tte, options: tteOptions })}
    </div>`,
  );

interface FormOptions {
  slip: SlipRow | null;
  choices: Choices;
  canTienHang: boolean;
  canCost: boolean;
  khachId?: string;
  defaultMode: 'hang' | 'tien';
}

function slipFields({ slip, choices, canTienHang, canCost, khachId, defaultMode }: FormOptions): string {
  const mode = slip ? (slip.loai_phieu === 'tien' ? 'tien' : 'hang') : defaultMode;
  const tienIsHang = slip?.dau_muc === DAU_MUC_TIEN_HANG && Number(slip.so_tien_hang) > 0;
  const tienAmount = !slip || mode !== 'tien' ? '' : tienIsHang ? slip.so_tien_hang : slip.thanh_tien;
  const tienTte = !slip || mode !== 'tien' ? 'PLN' : tienIsHang ? slip.tien_te_th || 'EUR' : slip.tien_te;
  const lockTienHang = !!slip && !canTienHang;

  const modeSwitch = slip
    ? `<input type="hidden" name="loai_phieu" value="${mode}">`
    : `<div class="col-span-full flex flex-wrap gap-2 items-center">
        <label class="htql-pill cursor-pointer"><input type="radio" name="loai_phieu" value="hang"${mode === 'hang' ? ' checked' : ''}> Phiếu hàng</label>
        <label class="htql-pill cursor-pointer"><input type="radio" name="loai_phieu" value="tien"${mode === 'tien' ? ' checked' : ''}> Phiếu chỉ thu tiền (không có hàng)</label>
        <span class="htql-sub">Phiếu thu tiền không gắn chuyến, không tính số kiện, vẫn tính vào công nợ.</span>
      </div>`;

  return `${modeSwitch}
    ${creatable('Chuyến xe', 'chuyen', { name: 'chuyen_xe_id', id: 'chuyen_xe_id', only: 'hang', emptyLabel: 'Chờ xếp xe', placeholder: 'Chọn chuyến...', value: slip?.chuyen_xe_id || '', options: choices.chuyen })}
    ${creatable('Khách hàng', 'kh', { name: 'khach_hang_id', id: 'khach_hang_id', required: true, emptyLabel: 'Chọn KH', placeholder: 'Chọn khách hàng...', value: slip?.khach_hang_id || khachId || '', options: choices.kh })}
    ${creatable('Hãng', 'hang', { name: 'hang_id', id: 'hang_id', only: 'hang', required: true, emptyLabel: 'Chọn hãng', placeholder: 'Chọn hãng...', value: slip?.hang_id || '', options: choices.hang })}
    ${only('tien', formField('Đầu mục', searchSelect({ name: 'dau_muc', id: 'dau_muc', value: slip?.dau_muc || '', emptyLabel: 'Chọn đầu mục', options: choices.dauMuc }), { required: true }))}
    ${only('tien', formField('Ngày', input({ type: 'date', name: 'ngay', value: slip?.ngay || todayStr() })))}
    ${only('tien', amountWithCcy('Số tiền phải thu', 'so_tien', tienAmount, 'tte_tien', tienTte))}
    ${only('hang', formField('Số kiện', input({ type: 'number', name: 'so_kien', value: String(slip?.so_kien ?? 1), min: '0' })))}
    ${slip ? only('hang', formField('Đã trả hàng', input({ type: 'number', name: 'da_tra_hang', value: String(slip.da_tra_hang), min: '0' }))) : ''}
    ${only('hang', `${formField('Đơn giá', input({ type: 'number', name: 'don_gia', value: String(slip?.don_gia ?? 0), step: '0.01', min: '0' }))}<div id="giaPills" class="flex flex-wrap gap-1 mt-1"></div>`)}
    ${only('hang', formField('Tiền tệ', searchSelect({ name: 'tien_te', id: 'tien_te', value: slip?.tien_te || 'PLN', options: tteOptions })))}
    ${only('hang', formField('Tiền vận tải', input({ type: 'number', name: 'thanh_tien', value: String(slip?.thanh_tien ?? 0), step: '0.01', min: '0' })))}
    ${lockTienHang ? '' : only('hang', amountWithCcy('Tiền hàng', 'so_tien_hang', slip?.so_tien_hang ?? 0, 'tien_te_th', slip?.tien_te_th || 'EUR'))}
    ${only('hang', formField('Giảm giá', input({ type: 'number', name: 'giam_gia', value: String(slip?.giam_gia ?? 0), step: '0.01', min: '0' })))}
    ${canCost ? only('hang', amountWithCcy('Giá gốc (không bắt buộc)', 'gia_goc', slip?.gia_goc || '', 'tien_te_goc', slip?.tien_te_goc || 'PLN')) : ''}
    ${creatable('Đối tác vận tải (không bắt buộc)', 'cty', { name: 'doi_tac_vt_id', id: 'doi_tac_vt_id', only: 'hang', emptyLabel: '— Không —', placeholder: 'Công ty vận tải...', value: slip?.doi_tac_vt_id || '', options: choices.cty })}
    ${only('hang', formField('Người tạo', searchSelect({ name: 'nguoi_tao', id: 'nguoi_tao', emptyLabel: 'Chọn', value: slip?.nguoi_tao || '', options: choices.nv })))}
    ${formField('Người thu', searchSelect({ name: 'nguoi_thu', id: 'nguoi_thu', emptyLabel: 'Chọn', value: slip?.nguoi_thu || '', options: choices.nv }))}
    <div class="col-span-full">${formField('Ghi chú', input({ type: 'text', name: 'ly_do_thieu', value: slip?.ly_do_thieu || '' }))}</div>`;
}

const FORM_GRID = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3';

function formScript(slipId: string): string {
  return `<script src="/assets/js/htql-quick-create.js"></script>
  <script>
  (function () {
    var form = document.getElementById('slipForm');
    var SLIP_ID = ${scriptJson(slipId)};

    function mode() {
      var f = form.elements['loai_phieu'];
      return f.value || 'hang';
    }
    function applyMode() {
      var m = mode();
      form.querySelectorAll('[data-only]').forEach(function (el) { el.hidden = el.getAttribute('data-only') !== m; });
    }
    function calc() {
      var donGia = Number(form.elements['don_gia'].value) || 0;
      var tt = form.elements['thanh_tien'];
      tt.readOnly = donGia > 0;
      if (donGia > 0) tt.value = Math.round(donGia * (Number(form.elements['so_kien'].value) || 0) * 100) / 100;
    }
    function pricePills() {
      var box = document.getElementById('giaPills');
      var opt = window.htqlComboboxGet && htqlComboboxGet('khach_hang_id');
      var list = String((opt && opt.data && opt.data.gia) || '').split(/[,;\\/\\s]+/).map(Number).filter(function (n) { return n > 0; });
      box.innerHTML = list.map(function (n) { return '<button type="button" class="htql-pill" data-gia="' + n + '">' + n + '</button>'; }).join('');
    }

    form.addEventListener('change', function (e) {
      if (e.target.name === 'loai_phieu') applyMode();
      if (e.target.name === 'khach_hang_id') pricePills();
    });
    form.addEventListener('input', function (e) {
      if (e.target.name === 'so_kien' || e.target.name === 'don_gia') calc();
    });
    form.addEventListener('click', function (e) {
      var pill = e.target.closest('[data-gia]');
      if (pill) { form.elements['don_gia'].value = pill.getAttribute('data-gia'); calc(); }
    });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var body = Object.fromEntries(new FormData(form).entries());
      var res = await fetch('/lo-hang/api/lo-hang' + (SLIP_ID ? '/' + encodeURIComponent(SLIP_ID) : ''), {
        method: SLIP_ID ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) { htqlAlert(data.error || 'Lỗi'); return; }
      if (SLIP_ID) location.reload();
      else window.location.href = '/lo-hang/' + encodeURIComponent(data.id);
    });

    applyMode();
    calc();
    document.addEventListener('DOMContentLoaded', pricePills);
  })();
  </script>`;
}

// ─── Quick create ────────────────────────────────────────────
loHangFormRoutes.get('/api/quick-create/options', async (c) => {
  const [tuyen, xe] = await Promise.all([
    c.env.DB.prepare('SELECT id, ten FROM tuyen ORDER BY ten').all<{ id: string; ten: string }>(),
    c.env.DB.prepare("SELECT id, so_xe, bien_so FROM xe WHERE id <> 'XE-CHO-XEP' ORDER BY so_xe").all<{ id: string; so_xe: string; bien_so: string }>(),
  ]);
  return c.json({
    tuyen: tuyen.results.map((t) => ({ id: t.id, label: t.ten })),
    xe: xe.results.map((x) => ({ id: x.id, label: `${x.so_xe} · ${x.bien_so}` })),
    today: todayStr(),
    showCost: c.get('perms').canViewCost,
  });
});

async function nextMaKh(db: D1Database): Promise<string> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM khach_hang').first<{ n: number }>();
  let seq = (row?.n || 0) + 1;
  for (;;) {
    const ma = `KH${String(seq).padStart(4, '0')}`;
    if (!(await db.prepare('SELECT 1 FROM khach_hang WHERE ma_kh = ?').bind(ma).first())) return ma;
    seq++;
  }
}

loHangFormRoutes.post('/api/quick-create/:type', async (c) => {
  if (!c.get('perms').canCreateLo) return c.json({ error: 'Không có quyền tạo mới' }, 403);
  const db = c.env.DB;
  const type = c.req.param('type');
  const body = await c.req.json<Record<string, string>>();
  const ten = String(body.ten || '').trim();
  const now = new Date().toISOString();

  if (type === 'chuyen') {
    const tuyenId = String(body.tuyen_id || '');
    const xeId = String(body.xe_id || '');
    const ngayDi = String(body.ngay_di || '');
    if (!tuyenId || !xeId || !/^\d{4}-\d{2}-\d{2}$/.test(ngayDi)) return c.json({ error: 'Chọn tuyến, xe và ngày đi' }, 400);
    const xe = await db.prepare('SELECT tai_xe_id, cty_vt_id, bien_so FROM xe WHERE id = ?').bind(xeId).first<{ tai_xe_id: string | null; cty_vt_id: string | null; bien_so: string }>();
    const tuyen = await db.prepare('SELECT ten FROM tuyen WHERE id = ?').bind(tuyenId).first<{ ten: string }>();
    if (!xe || !tuyen) return c.json({ error: 'Tuyến hoặc xe không tồn tại' }, 400);
    const id = await genMaChuyen(db, tuyenId, ngayDi, xeId);
    await db
      .prepare(
        `INSERT INTO chuyen_xe (id, tuyen_id, xe_id, tai_xe_id, cty_vt_id, ngay_di, trang_thai, gia_chuyen, tien_te, da_thanh_toan, ngay_thanh_toan, so_sent_va_gt, ghi_chu)
         VALUES (?, ?, ?, ?, ?, ?, 'planned', ?, 'PLN', 0, '', '', '')`,
      )
      .bind(id, tuyenId, xeId, xe.tai_xe_id || null, xe.cty_vt_id || '', ngayDi, c.get('perms').canViewCost ? Number(body.gia_chuyen) || 0 : 0)
      .run();
    return c.json({ value: id, label: `${id} | ${tuyen.ten} | ${xe.bien_so} | ${ngayDi}` }, 201);
  }

  if (!ten) return c.json({ error: 'Nhập tên' }, 400);
  const tables: Record<string, string> = { kh: 'khach_hang', hang: 'hang', cty: 'cty_van_tai' };
  const table = tables[type];
  if (!table) return c.json({ error: 'Loại không hợp lệ' }, 400);
  const dup = await db.prepare(`SELECT id FROM ${table} WHERE lower(trim(ten)) = lower(?)`).bind(ten).first();
  if (dup) return c.json({ error: `"${ten}" đã tồn tại — hãy chọn trong danh sách` }, 409);

  if (type === 'kh') {
    const id = `KH-${Date.now()}`;
    const ma = await nextMaKh(db);
    await db
      .prepare(
        `INSERT INTO khach_hang (id, ma_kh, ten, nip, dia_chi, sdt, han_tt, ghi_chu, danh_gia, danh_gia_manual, created_at, updated_at)
         VALUES (?, ?, ?, '', '', ?, 30, '', '', '', ?, ?)`,
      )
      .bind(id, ma, ten, String(body.sdt || ''), now, now)
      .run();
    return c.json({ value: id, label: `${ma} - ${ten}` }, 201);
  }
  if (type === 'hang') {
    const id = `H-${Date.now()}`;
    await db.prepare('INSERT INTO hang (id, ten, nuoc, dia_chi, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, ten, String(body.nuoc || ''), '', now, now).run();
    return c.json({ value: id, label: ten }, 201);
  }
  const id = `CVT-${Date.now()}`;
  await db
    .prepare("INSERT INTO cty_van_tai (id, ten, ten_ngan, nip, email, dia_chi, sdt, ghi_chu, created_at, updated_at) VALUES (?, ?, '', '', '', '', ?, '', ?, ?)")
    .bind(id, ten, String(body.sdt || ''), now, now)
    .run();
  return c.json({ value: id, label: ten }, 201);
});

// ─── GET /create ─────────────────────────────────────────────
loHangFormRoutes.get('/create', async (c) => {
  const user = c.get('user');
  const perms = c.get('perms');
  if (!perms.canCreateLo) {
    return c.html(layout('Không có quyền', '<div class="text-center py-12 text-error">Bạn không có quyền tạo phiếu</div>', user, 'lo-hang'));
  }
  const choices = await loadChoices(c.env.DB);
  const content = `<a href="/lo-hang" class="inline-flex items-center gap-1 text-primary hover:underline text-sm mb-3">
      <iconify-icon icon="solar:arrow-left-linear"></iconify-icon> Quay lại danh sách
    </a>
    ${card({
      title: 'Tạo phiếu mới',
      class: 'w-full',
      body: `<form id="slipForm" class="${FORM_GRID}">
        ${slipFields({ slip: null, choices, canTienHang: true, canCost: c.get('perms').canViewCost, khachId: c.req.query('khach') || '', defaultMode: c.req.query('loai') === 'tien' ? 'tien' : 'hang' })}
        <div class="col-span-full flex flex-wrap gap-2 pt-1">
          ${btnPrimary('Tạo phiếu', { type: 'submit' })}
          <a href="/lo-hang" class="btn-outline border-bordergray text-link dark:text-darklink inline-flex items-center px-4 py-2">Hủy</a>
        </div>
      </form>`,
    })}
    ${formScript('')}`;
  return c.html(layout('Tạo phiếu', content, user, 'lo-hang'));
});

// ─── GET /:id ────────────────────────────────────────────────
const infoRow = (key: string, val: string) =>
  `<div class="flex justify-between gap-3 py-1 border-b border-light-dark last:border-0">
    <span class="text-bodytext dark:text-darklink shrink-0">${key}</span>
    <span class="text-dark dark:text-white text-right">${val}</span>
  </div>`;

loHangFormRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const perms = c.get('perms');
  const db = c.env.DB;
  const id = c.req.param('id');

  const [slip, ledger] = await Promise.all([db.prepare('SELECT * FROM lo_hang WHERE id = ?').bind(id).first<SlipRow>(), loadLedger(db)]);
  const lot = ledger.lotById.get(id);
  if (!slip || !lot) {
    return c.html(layout('Không tìm thấy', '<div class="text-center py-12 text-bodytext">Phiếu không tồn tại</div>', user, 'lo-hang'), 404);
  }

  const [choices, audit, names, trip, carrier] = await Promise.all([
    loadChoices(db, slip.dau_muc),
    db.prepare('SELECT * FROM audit_log WHERE target = ? ORDER BY ngay DESC, gio DESC LIMIT 20').bind(id).all<Record<string, string>>(),
    db.prepare('SELECT id, ten FROM nhan_vien').all<{ id: string; ten: string }>(),
    db.prepare('SELECT ngay_den FROM chuyen_xe WHERE id = ?').bind(slip.chuyen_xe_id).first<{ ngay_den: string | null }>(),
    db.prepare('SELECT ten FROM cty_van_tai WHERE id = ?').bind(slip.doi_tac_vt_id).first<{ ten: string }>(),
  ]);
  const links = makeLinks(user.role);
  const staff = new Map(names.results.map((n) => [n.id, n.ten]));
  const isMoney = slip.loai_phieu === 'tien';

  const receivable: CcyMap = {};
  if (lot.vt > 0) addCcy(receivable, lot.tteVT, lot.vt);
  if (lot.th > 0) addCcy(receivable, lot.tteTH, lot.th);

  let margin = '';
  if (perms.canViewLoiNhuan && lot.giaGoc > 0) {
    const same = lot.tteGoc === lot.tteVT;
    const value = lot.vt - lot.giaGoc;
    margin = kpiCard('Chênh lệch', same ? `${fmtNum(value)} ${lot.tteVT}` : 'Khác loại tiền', {
      hintHtml: same ? 'Phải thu vận tải − phải trả đối tác' : `Thu ${lot.tteVT}, trả ${lot.tteGoc}`,
      icon: 'solar:chart-2-bold-duotone',
      tone: same && value < 0 ? 'error' : 'success',
    });
  }

  const payments = ledger.receipts
    .map((r) => ({ r, cash: r.alloc.filter((a) => a.loId === id), listed: parseIds(JSON.stringify(r.loIds)).includes(id) }))
    .filter((p) => p.listed || p.cash.length > 0)
    .sort((a, b) => b.r.ngay.localeCompare(a.r.ngay));

  const payRows = payments
    .map(({ r, cash }) => {
      const got: CcyMap = {};
      const off: CcyMap = {};
      for (const a of cash) {
        addCcy(got, a.tte, a.cash);
        addCcy(off, a.tte, a.disc);
      }
      return `<tr><td class="font-mono text-xs">${esc(r.id)}</td><td>${fmtDay(r.ngay)} ${esc(r.gio)}</td><td>${r.loai === 'tienhang' ? chip('Tiền hàng', 'warning') : chip('Vận tải', 'primary')}</td><td class="htql-num">${ccyLines(got)}</td><td class="htql-num">${ccyLines(off)}</td></tr>`;
    })
    .join('');

  const info = `<div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 text-sm">
    ${infoRow('Loại phiếu', isMoney ? 'Phiếu thu tiền (không có hàng)' : 'Phiếu hàng')}
    ${infoRow('Khách hàng', links.kh(slip.khach_hang_id, lot.khTen))}
    ${infoRow('Đầu mục', links.dauMuc(lot.dauMuc))}
    ${isMoney ? infoRow('Ngày', fmtDay(lot.ngay)) : infoRow('Người gửi', links.hang(slip.hang_id, lot.hangTen))}
    ${!isMoney && slip.chuyen_xe_id ? infoRow('Chuyến xe', `<a href="/chuyen-xe/${encodeURIComponent(slip.chuyen_xe_id)}" class="htql-link">${esc(slip.chuyen_xe_id)}</a>`) : ''}
    ${!isMoney && lot.soXe ? infoRow('Số xe / biển số', `${links.xe(lot.xeId, lot.soXe)} · ${esc(lot.bienSo)}`) : ''}
    ${!isMoney && slip.chuyen_xe_id ? infoRow('Ngày đi → về', `${fmtDay(lot.ngay)} → ${trip?.ngay_den ? fmtDay(trip.ngay_den) : '—'}`) : ''}
    ${!isMoney ? infoRow('Đơn giá', slip.don_gia > 0 ? `${fmtNum(slip.don_gia)} ${esc(slip.tien_te)} × ${slip.so_kien} kiện` : 'Tính tổng') : ''}
    ${lot.vt > 0 || !isMoney ? infoRow('Tiền vận tải', links.money(lot.vt, lot.tteVT)) : ''}
    ${lot.th > 0 ? infoRow('Tiền hàng', links.money(lot.th, lot.tteTH)) : ''}
    ${slip.giam_gia > 0 ? infoRow('Giảm giá', `${fmtNum(slip.giam_gia)} ${esc(slip.tien_te)}`) : ''}
    ${perms.canViewCost && lot.giaGoc > 0 ? infoRow('Giá gốc', links.money(lot.giaGoc, lot.tteGoc)) : ''}
    ${carrier ? infoRow('Đối tác vận tải', links.cty(slip.doi_tac_vt_id, carrier.ten)) : ''}
    ${infoRow('Người tạo', esc(staff.get(slip.nguoi_tao) || '—'))}
    ${infoRow('Người thu', esc(staff.get(slip.nguoi_thu) || '—'))}
    ${slip.ly_do_thieu ? infoRow('Ghi chú', esc(slip.ly_do_thieu)) : ''}
    ${slip.anh_goc_id && hasPermission(user.role, 'nhap-ai') ? infoRow('Bản gốc', `<a href="/nhap-ai/anh/${encodeURIComponent(slip.anh_goc_id)}" target="_blank" class="htql-link">Xem ảnh / file gốc</a>`) : ''}
  </div>`;

  const luuKho = slip.so_kien - slip.da_tra_hang;
  let content = `<a href="/lo-hang" class="inline-flex items-center gap-1 text-primary hover:underline text-sm mb-3">
      <iconify-icon icon="solar:arrow-left-linear"></iconify-icon> Quay lại danh sách
    </a>
    ${pageHeader(esc(id), {
      subtitle: `${esc(lot.khTen)} · ${isMoney ? esc(lot.dauMuc) : esc(lot.hangTen || '—')} · ${fmtDay(lot.ngay)}`,
      actions: `<div class="flex flex-wrap gap-2 items-center">
        ${lot.tuyenTen ? badge(esc(lot.tuyenTen), 'primary') : ''}
        ${isMoney ? badge('Phiếu thu tiền', 'neutral') : slip.chuyen_xe_id ? badge(esc(slip.chuyen_xe_id), 'neutral') : badge('Chờ xếp xe', 'warning')}
        ${perms.canEdit && hasPermission(user.role, 'thu-chi') ? `<a href="/thu-chi/thu/create?khach=${encodeURIComponent(slip.khach_hang_id)}" class="btn text-sm">+ Phiếu thu</a>` : ''}
      </div>`,
    })}
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
      ${isMoney ? '' : kpiCard('Số kiện', String(slip.so_kien), { hintHtml: luuKho > 0 ? `Đã trả hàng ${slip.da_tra_hang}/${slip.so_kien}` : 'Đã trả hàng đủ', icon: 'solar:box-bold-duotone', tone: luuKho > 0 ? 'warning' : 'success' })}
      ${kpiCard('Phải thu khách', ccyLines(receivable), { icon: 'solar:wad-of-money-bold-duotone', tone: 'primary' })}
      ${kpiCard('Thanh toán', payCell(lot), { hintHtml: `Hạn: ${dueCell(lot)}`, icon: 'solar:card-recive-bold-duotone', tone: 'warning' })}
      ${perms.canViewCost && lot.giaGoc > 0 ? kpiCard('Phải trả đối tác', `${fmtNum(lot.giaGoc)} ${lot.tteGoc}`, { hintHtml: carrier ? esc(carrier.ten) : 'Chưa chọn đối tác', icon: 'solar:card-transfer-bold-duotone', tone: 'error' }) : ''}
      ${margin}
    </div>
    ${card({ title: 'Thông tin phiếu', body: info, class: 'mb-4' })}`;

  if (payRows) {
    content += card({
      title: `Lịch sử thanh toán (${payments.length})`,
      class: 'mb-4',
      body: `<div class="overflow-x-auto"><table class="htql-table min-w-full text-sm" data-table="lo-thanh-toan">
        <thead><tr><th>Mã</th><th>Ngày</th><th>Loại</th><th class="htql-num">Thu cho phiếu này</th><th class="htql-num">Bớt</th></tr></thead><tbody>${payRows}</tbody></table></div>`,
    });
  }

  if (audit.results.length) {
    content += card({
      title: `Lịch sử thao tác (${audit.results.length})`,
      class: 'mb-4',
      body: `<div class="max-h-64 overflow-y-auto">${audit.results
        .map((a) => `<div class="text-xs py-1 border-b border-light-dark">${fmtDay(a.ngay)} ${esc(a.gio)} · <strong class="text-primary">${esc(a.nguoi_label || '?')}</strong> · ${esc(a.hanh_dong)} · ${esc(a.chi_tiet)}</div>`)
        .join('')}</div>`,
    });
  }

  if (perms.canEdit) {
    content += card({
      title: 'Sửa phiếu',
      class: 'mb-4',
      actions: `<button type="button" onclick="document.getElementById('slipForm').classList.toggle('hidden')" class="text-sm text-primary hover:underline cursor-pointer inline-flex items-center gap-1">
        <iconify-icon icon="solar:pen-linear"></iconify-icon> Hiện / ẩn form
      </button>`,
      body: `<form id="slipForm" class="hidden ${FORM_GRID}">
        ${slipFields({ slip, choices, canTienHang: perms.canEditTienHang, canCost: perms.canViewCost, defaultMode: 'hang' })}
        <div class="col-span-full flex flex-wrap gap-2">
          ${btnPrimary('Lưu thay đổi', { type: 'submit' })}
          ${perms.canDelete ? btnDanger('Xoá phiếu', { onclick: 'deleteSlip()' }) : ''}
        </div>
      </form>`,
    });
    content += formScript(id);
    content += `<script>
      async function deleteSlip() {
        if (!(await htqlConfirm('Xoá phiếu ' + ${scriptJson(id)} + '?', { danger: true }))) return;
        var res = await fetch('/lo-hang/api/lo-hang/' + encodeURIComponent(${scriptJson(id)}), { method: 'DELETE' });
        if (res.ok) window.location.href = '/lo-hang';
        else { var err = await res.json().catch(function () { return {}; }); htqlAlert(err.error || 'Lỗi'); }
      }
    </script>`;
  }

  return c.html(layout(`Phiếu: ${id}`, content, user, 'lo-hang'));
});

// ─── Create / update APIs ────────────────────────────────────
type SlipBody = Record<string, string | number | undefined>;

async function readSlip(db: D1Database, body: SlipBody) {
  const s = (k: string) => String(body[k] ?? '').trim();
  const n = (k: string) => Math.max(0, Number(body[k]) || 0);
  const tte = (k: string, fallback: string) => (TTE.includes(s(k)) ? s(k) : fallback);
  const loaiPhieu = s('loai_phieu') === 'tien' ? 'tien' : 'hang';
  const khachHangId = s('khach_hang_id');
  if (!khachHangId) return { error: 'Chọn khách hàng' };
  if (!(await db.prepare('SELECT id FROM khach_hang WHERE id = ?').bind(khachHangId).first())) return { error: 'Khách hàng không tồn tại' };

  const base = { loaiPhieu, khachHangId, nguoiThu: s('nguoi_thu'), ghiChu: s('ly_do_thieu') };
  if (loaiPhieu === 'tien') {
    const dauMuc = s('dau_muc');
    const amount = n('so_tien');
    if (!dauMuc) return { error: 'Chọn đầu mục' };
    if (amount <= 0) return { error: 'Nhập số tiền phải thu' };
    const isGoods = dauMuc === DAU_MUC_TIEN_HANG;
    const ccy = tte('tte_tien', 'PLN');
    return {
      ...base,
      chuyenXeId: '', hangId: '', soKien: 0, daTra: 0, donGia: 0,
      tienTe: ccy, thanhTien: isGoods ? 0 : amount, tienHang: isGoods ? amount : 0, tienTeTH: ccy,
      giamGia: 0, giaGoc: 0, tienTeGoc: 'PLN', doiTacId: '', nguoiTao: '',
      ngay: /^\d{4}-\d{2}-\d{2}$/.test(s('ngay')) ? s('ngay') : todayStr(), dauMuc,
    };
  }

  const hangId = s('hang_id');
  if (!hangId) return { error: 'Chọn hãng' };
  if (!(await db.prepare('SELECT id FROM hang WHERE id = ?').bind(hangId).first())) return { error: 'Hãng không tồn tại' };
  const soKien = Math.round(n('so_kien'));
  const donGia = n('don_gia');
  return {
    ...base,
    chuyenXeId: s('chuyen_xe_id'), hangId, soKien, daTra: Math.min(soKien, Math.round(n('da_tra_hang'))), donGia,
    tienTe: tte('tien_te', 'PLN'), thanhTien: donGia > 0 ? Math.round(donGia * soKien * 100) / 100 : n('thanh_tien'),
    tienHang: n('so_tien_hang'), tienTeTH: tte('tien_te_th', 'EUR'),
    giamGia: n('giam_gia'), giaGoc: n('gia_goc'), tienTeGoc: tte('tien_te_goc', 'PLN'), doiTacId: s('doi_tac_vt_id'),
    nguoiTao: s('nguoi_tao'), ngay: '', dauMuc: '',
  };
}

export async function nextSlipId(db: D1Database, prefix: string): Promise<string> {
  const last = await db.prepare('SELECT id FROM lo_hang WHERE id LIKE ? ORDER BY length(id) DESC, id DESC LIMIT 1').bind(`${prefix}-%`).first<{ id: string }>();
  let seq = last ? (parseInt(last.id.slice(prefix.length + 1), 10) || 0) + 1 : 1;
  while (await db.prepare('SELECT 1 FROM lo_hang WHERE id = ?').bind(`${prefix}-${String(seq).padStart(3, '0')}`).first()) seq++;
  return `${prefix}-${String(seq).padStart(3, '0')}`;
}

export async function audit(db: D1Database, user: { role: string; display_name: string }, action: string, target: string, detail: string) {
  await db
    .prepare(
      `INSERT INTO audit_log (id, ngay, gio, nguoi, nguoi_label, hanh_dong, target, chi_tiet)
       VALUES (?, date('now'), strftime('%H:%M','now'), ?, ?, ?, ?, ?)`,
    )
    .bind(`AL-${Date.now()}`, user.role, user.display_name, action, target, detail)
    .run();
}

loHangFormRoutes.post('/api/lo-hang', async (c) => {
  if (!c.get('perms').canCreateLo) return c.json({ error: 'Không có quyền tạo phiếu' }, 403);
  const db = c.env.DB;
  const body = await c.req.json<SlipBody>();
  if (!c.get('perms').canViewCost) {
    delete body.gia_goc;
    delete body.tien_te_goc;
  }
  const v = await readSlip(db, body);
  if ('error' in v) return c.json({ error: v.error }, 400);

  const stamp = todayStr().slice(2).replace(/-/g, '');
  const id = await nextSlipId(db, v.loaiPhieu === 'tien' ? `TT${stamp}` : v.chuyenXeId || `DK${stamp}`);
  await db
    .prepare(
      `INSERT INTO lo_hang (id, loai_phieu, chuyen_xe_id, khach_hang_id, hang_id, so_kien, da_tra_hang, ly_do_thieu, don_gia, tien_te,
         thanh_tien, so_tien_hang, tien_te_th, giam_gia, gia_goc, tien_te_goc, doi_tac_vt_id, nguoi_tao, nguoi_thu, ngay, dau_muc)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id, v.loaiPhieu, v.chuyenXeId, v.khachHangId, v.hangId, v.soKien, v.ghiChu, v.donGia, v.tienTe,
      v.thanhTien, v.tienHang, v.tienTeTH, v.giamGia, v.giaGoc, v.tienTeGoc, v.doiTacId, v.nguoiTao, v.nguoiThu, v.ngay, v.dauMuc,
    )
    .run();
  await audit(db, c.get('user'), v.loaiPhieu === 'tien' ? 'Tạo phiếu thu tiền' : 'Tạo phiếu', id, '');
  return c.json({ id }, 201);
});

loHangFormRoutes.put('/api/lo-hang/:id', async (c) => {
  const perms = c.get('perms');
  if (!perms.canEdit) return c.json({ error: 'Không có quyền sửa phiếu' }, 403);
  const db = c.env.DB;
  const id = c.req.param('id');
  const old = await db.prepare('SELECT * FROM lo_hang WHERE id = ?').bind(id).first<SlipRow>();
  if (!old) return c.json({ error: 'Không tìm thấy phiếu' }, 404);
  const body = await c.req.json<SlipBody>();
  body.loai_phieu = old.loai_phieu;
  if (!perms.canEditTienHang && old.loai_phieu !== 'tien') {
    body.so_tien_hang = old.so_tien_hang;
    body.tien_te_th = old.tien_te_th;
  }
  if (!perms.canViewCost) {
    body.gia_goc = old.gia_goc;
    body.tien_te_goc = old.tien_te_goc;
  }
  const v = await readSlip(db, body);
  if ('error' in v) return c.json({ error: v.error }, 400);

  await db
    .prepare(
      `UPDATE lo_hang SET chuyen_xe_id=?, khach_hang_id=?, hang_id=?, so_kien=?, da_tra_hang=?, ly_do_thieu=?, don_gia=?, tien_te=?,
         thanh_tien=?, so_tien_hang=?, tien_te_th=?, giam_gia=?, gia_goc=?, tien_te_goc=?, doi_tac_vt_id=?, nguoi_tao=?, nguoi_thu=?,
         ngay=?, dau_muc=?, updated_at=datetime('now') WHERE id=?`,
    )
    .bind(
      v.chuyenXeId, v.khachHangId, v.hangId, v.soKien, v.daTra, v.ghiChu, v.donGia, v.tienTe,
      v.thanhTien, v.tienHang, v.tienTeTH, v.giamGia, v.giaGoc, v.tienTeGoc, v.doiTacId,
      old.loai_phieu === 'tien' ? old.nguoi_tao : v.nguoiTao, v.nguoiThu, v.ngay, v.dauMuc, id,
    )
    .run();
  await audit(db, c.get('user'), 'Sửa phiếu', id, `kiện=${v.soKien}, VT=${v.thanhTien} ${v.tienTe}, hàng=${v.tienHang} ${v.tienTeTH}`);
  return c.json({ success: true, id });
});
