/** Nhập phiếu từ ảnh hoặc Excel: read, preview and fix in a table, then confirm. */
import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { btnPrimary, card, formField, input, pageHeader, searchSelect } from '../utils/ui';
import { esc, scriptJson } from '../utils/html';
import { addDays, todayStr } from '../utils/dates';
import { balanceBefore, loadCashBook } from '../utils/finance';
import { dauMucNames, DAU_MUC_TIEN_HANG, guessDauMuc, loadDauMuc } from '../utils/dau-muc';
import {
  aiConfigured,
  applyPrice,
  emptyExtract,
  matchName,
  norm,
  parseExcel,
  parsePriceList,
  readImageWithAi,
  type CashDraft,
  type Extracted,
  type ImportKind,
  type LotDraft,
  type Named,
} from '../utils/nhap';
import { nextSlipId } from './lo-hang-form';
import { nowTime } from './thu-chi-common';

export const nhapAiRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

/** D1 rows are limited to about 2 MB, so the stored original has to stay well below that. */
const MAX_STORED = 1_500_000;
const CCY = ['PLN', 'EUR', 'USD'];

interface Lookups {
  kh: (Named & { gia: string; dauMuc: string })[];
  hang: Named[];
  nv: Named[];
  alias: { kh: Map<string, string>; hang: Map<string, string> };
}

async function loadLookups(db: D1Database): Promise<Lookups> {
  const [kh, hang, nv, alias] = await Promise.all([
    db
      .prepare(
        `SELECT kh.id, kh.ten, kh.ma_kh AS ma, kh.bang_gia_ds AS gia,
           COALESCE((SELECT COALESCE(NULLIF(lh.dau_muc, ''), dm.ten) FROM lo_hang lh
             LEFT JOIN chuyen_xe cx ON cx.id = lh.chuyen_xe_id
             LEFT JOIN tuyen t ON t.id = cx.tuyen_id
             LEFT JOIN dau_muc dm ON dm.nhom_id = t.dau_muc_group AND dm.nhom_id <> ''
             WHERE lh.khach_hang_id = kh.id ORDER BY lh.created_at DESC LIMIT 1), '') AS dauMuc
         FROM khach_hang kh ORDER BY kh.ten`,
      )
      .all<Named & { gia: string; dauMuc: string }>(),
    db.prepare("SELECT id, ten FROM hang WHERE id <> 'H-NONE' ORDER BY ten").all<Named>(),
    db.prepare('SELECT id, ten FROM nhan_vien WHERE active = 1 ORDER BY ten').all<Named>(),
    db.prepare('SELECT alias, loai, ref_id FROM ten_goi_tat').all<{ alias: string; loai: 'kh' | 'hang'; ref_id: string }>(),
  ]);
  const maps = { kh: new Map<string, string>(), hang: new Map<string, string>() };
  for (const a of alias.results) maps[a.loai].set(a.alias, a.ref_id);
  return { kh: kh.results, hang: hang.results, nv: nv.results, alias: maps };
}

// ── Duplicates ──────────────────────────────────────────────────

interface CashInput {
  loai: 'thu' | 'chi';
  ngay: string;
  ten: string;
  noiDung: string;
  soTien: number;
  tte: string;
  dauMuc: string;
  khId: string;
  nvId: string;
  ung: boolean;
  force: boolean;
}

interface LotInput {
  hangId: string;
  khId: string;
  rawGui: string;
  rawNhan: string;
  soKien: number;
  donGia: number;
  tienVT: number;
  tte: string;
  tienHang: number;
  tteTH: string;
  ghiChu: string;
  force: boolean;
}

interface ExistingCash {
  loai: string;
  ngay: string;
  tte: string;
  so_tien: number;
  kh: string;
  nv: string;
  ghi_chu: string;
}

/**
 * Each stored slip blocks at most one draft, so two identical lines in a new
 * file both import when only one of them is already recorded.
 */
async function findCashDuplicates(db: D1Database, rows: CashInput[]): Promise<boolean[]> {
  const dates = [...new Set(rows.map((r) => r.ngay))];
  if (!dates.length) return [];
  const marks = dates.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT 'thu' AS loai, ngay, tien_te AS tte, so_tien, khach_hang_id AS kh, '' AS nv, ghi_chu FROM phieu_thu WHERE ngay IN (${marks})
       UNION ALL
       SELECT 'chi', ngay, tien_te, so_tien, khach_hang_id, nhan_vien_id, ghi_chu FROM phieu_chi WHERE ngay IN (${marks})`,
    )
    .bind(...dates, ...dates)
    .all<ExistingCash>();
  const used = new Set<number>();
  return rows.map((r) => {
    const text = norm(r.noiDung || r.ten);
    const hit = results.findIndex(
      (e, i) =>
        !used.has(i) &&
        e.loai === r.loai &&
        e.ngay === r.ngay &&
        e.tte === r.tte &&
        Math.abs(e.so_tien - r.soTien) < 0.005 &&
        ((!!r.khId && e.kh === r.khId) ||
          (!!r.nvId && e.nv === r.nvId) ||
          (!!text && norm(e.ghi_chu || '').includes(text)) ||
          (!r.khId && !r.nvId && !text)),
    );
    if (hit >= 0) used.add(hit);
    return hit >= 0;
  });
}

async function findLotDuplicates(db: D1Database, rows: LotInput[], ngay: string, chuyenXeId: string): Promise<boolean[]> {
  const { results } = await db
    .prepare(
      `SELECT hang_id, khach_hang_id, so_kien, thanh_tien, tien_te FROM lo_hang
       WHERE loai_phieu = 'hang' AND ((chuyen_xe_id <> '' AND chuyen_xe_id = ?) OR ngay = ? OR date(created_at) = ?)`,
    )
    .bind(chuyenXeId, ngay, ngay)
    .all<{ hang_id: string; khach_hang_id: string; so_kien: number; thanh_tien: number; tien_te: string }>();
  const used = new Set<number>();
  return rows.map((r) => {
    const hit = results.findIndex(
      (e, i) =>
        !used.has(i) &&
        e.khach_hang_id === r.khId &&
        e.hang_id === r.hangId &&
        e.so_kien === r.soKien &&
        e.tien_te === r.tte &&
        Math.abs(e.thanh_tien - r.tienVT) < 0.005,
    );
    if (hit >= 0) used.add(hit);
    return hit >= 0;
  });
}

// ── Pages ───────────────────────────────────────────────────────

async function tripOptions(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT cx.id, t.ten AS tuyen, x.bien_so, cx.ngay_di FROM chuyen_xe cx
       LEFT JOIN tuyen t ON t.id = cx.tuyen_id LEFT JOIN xe x ON x.id = cx.xe_id
       WHERE cx.trang_thai <> 'huy' AND cx.xe_id <> 'XE-CHO-XEP' ORDER BY cx.ngay_di DESC LIMIT 100`,
    )
    .all<{ id: string; tuyen: string | null; bien_so: string | null; ngay_di: string }>();
  return results.map((r) => ({ value: r.id, label: `${r.id} | ${r.tuyen || '-'} | ${r.bien_so || '-'} | ${r.ngay_di}` }));
}

async function uploadForm(db: D1Database, env: Env, message = ''): Promise<string> {
  const aiNote = aiConfigured(env)
    ? 'Ảnh được AI đọc thành bảng xem trước; kiểm tra lại trước khi xác nhận.'
    : 'Chưa cấu hình AI đọc ảnh: file Excel vẫn đọc tự động; với ảnh, nhập tay vào bảng bên cạnh ảnh.';
  return `${pageHeader('Nhập phiếu từ ảnh / Excel', { subtitle: aiNote })}
    ${message ? `<div class="card mb-3"><div class="card-body text-error">${esc(message)}</div></div>` : ''}
    ${card({
      class: 'mb-3',
      body: `<form id="upForm" method="post" action="/nhap-ai/doc" enctype="multipart/form-data" class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div class="col-span-full flex flex-wrap gap-2">
          <label class="htql-pill cursor-pointer"><input type="radio" name="kind" value="so" checked> Sổ thu chi</label>
          <label class="htql-pill cursor-pointer"><input type="radio" name="kind" value="xe"> Phiếu xe</label>
        </div>
        ${formField('Ảnh hoặc file Excel', '<input type="file" name="file" id="upFile" class="form-control w-full" accept="image/*,.xlsx,.xls" required>', { required: true })}
        ${formField('Ngày (dùng khi dòng không ghi ngày)', input({ type: 'date', name: 'ngay', value: todayStr() }))}
        <div data-only="xe" hidden>${formField('Chuyến xe', searchSelect({ name: 'chuyen_xe_id', id: 'chuyen_xe_id', emptyLabel: 'Chờ xếp xe', options: await tripOptions(db) }))}</div>
        <input type="hidden" name="anh_data" id="anhData">
        <div class="col-span-full">${btnPrimary('Đọc file', { type: 'submit' })} <span id="upBusy" class="htql-sub" hidden>Đang đọc...</span></div>
      </form>`,
    })}
    <script>
    (function () {
      var form = document.getElementById('upForm');
      form.addEventListener('change', function (e) {
        if (e.target.name === 'kind') form.querySelectorAll('[data-only]').forEach(function (el) { el.hidden = el.getAttribute('data-only') !== e.target.value; });
      });
      // Phone photos are far larger than what is worth storing or sending.
      async function shrink(file) {
        var img = await createImageBitmap(file);
        var scale = Math.min(1, 1800 / Math.max(img.width, img.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        var quality = 0.85, url = canvas.toDataURL('image/jpeg', quality);
        while (url.length > 1200000 && quality > 0.3) { quality -= 0.1; url = canvas.toDataURL('image/jpeg', quality); }
        return url;
      }
      form.addEventListener('submit', async function (e) {
        var file = document.getElementById('upFile');
        var f = file.files[0];
        document.getElementById('upBusy').hidden = false;
        if (!f || !/^image\\//.test(f.type)) return;
        e.preventDefault();
        document.getElementById('anhData').value = await shrink(f);
        file.removeAttribute('required');
        file.disabled = true;
        form.submit();
      });
    })();
    </script>`;
}

nhapAiRoutes.get('/', async (c) => {
  return c.html(layout('Nhập AI', await uploadForm(c.env.DB, c.env), c.get('user'), 'nhap-ai'));
});

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function storeOriginal(db: D1Database, name: string, mime: string, base64: string, who: string): Promise<{ id: string; seen: boolean }> {
  const id = `A-${(await sha256(base64)).slice(0, 32)}`;
  const used = await db
    .prepare(
      `SELECT 1 FROM lo_hang WHERE anh_goc_id = ? UNION ALL SELECT 1 FROM phieu_thu WHERE anh_goc_id = ?
       UNION ALL SELECT 1 FROM phieu_chi WHERE anh_goc_id = ? LIMIT 1`,
    )
    .bind(id, id, id)
    .first();
  // Uploads that were never confirmed are dropped after a day.
  await db
    .prepare(
      `DELETE FROM anh_goc WHERE created_at < datetime('now', '-1 day')
       AND id NOT IN (SELECT anh_goc_id FROM lo_hang UNION SELECT anh_goc_id FROM phieu_thu UNION SELECT anh_goc_id FROM phieu_chi)`,
    )
    .run();
  await db
    .prepare('INSERT OR IGNORE INTO anh_goc (id, ten_file, mime, du_lieu, nguoi_tao) VALUES (?, ?, ?, ?, ?)')
    .bind(id, name, mime, base64, who)
    .run();
  return { id, seen: !!used };
}

nhapAiRoutes.post('/doc', async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const form = await c.req.parseBody();
  const kind: ImportKind = form.kind === 'xe' ? 'xe' : 'so';
  const rawDate = String(form.ngay || '');
  const ngay = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayStr();
  const chuyenXeId = kind === 'xe' ? String(form.chuyen_xe_id || '') : '';
  const dataUrl = String(form.anh_data || '');
  const file = form.file instanceof File ? form.file : null;
  const fail = async (message: string) =>
    c.html(layout('Nhập AI', await uploadForm(db, c.env, message), user, 'nhap-ai'), 400);

  let mime = '';
  let base64 = '';
  let bytes: Uint8Array | null = null;
  const image = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(dataUrl);
  if (image) {
    [, mime, base64] = image;
  } else if (file && file.size) {
    if (file.size > MAX_STORED) return fail('File quá lớn (tối đa khoảng 1 MB). Với ảnh, hãy bật JavaScript để tự thu nhỏ.');
    bytes = new Uint8Array(await file.arrayBuffer());
    mime = file.type || 'application/octet-stream';
    base64 = toBase64(bytes);
  } else {
    return fail('Chọn ảnh hoặc file Excel');
  }
  if (base64.length > MAX_STORED) return fail('Ảnh quá lớn, hãy chụp ở độ phân giải thấp hơn');

  const isImage = mime.startsWith('image/');
  const [lookups, dauMuc] = await Promise.all([loadLookups(db), loadDauMuc(db)]);
  let extracted: Extracted = emptyExtract();
  let notice = '';
  if (!isImage) {
    try {
      extracted = parseExcel(bytes!, kind);
    } catch {
      return fail('Không đọc được file Excel');
    }
    if (!extracted.cash.length && !extracted.lots.length) notice = 'Không nhận ra cột trong file Excel. Nhập tay vào bảng bên dưới.';
  } else if (aiConfigured(c.env)) {
    try {
      extracted = await readImageWithAi(c.env, `data:${mime};base64,${base64}`, kind, {
        dauMuc: dauMuc.filter((d) => !d.an).map((d) => d.ten),
        names: [...lookups.alias.kh.keys(), ...lookups.kh.map((k) => k.ten), ...lookups.hang.map((h) => h.ten)],
      });
    } catch (error) {
      notice = `AI chưa đọc được ảnh (${error instanceof Error ? error.message : 'lỗi'}). Nhập tay vào bảng bên cạnh ảnh.`;
    }
  } else {
    notice = 'Chưa cấu hình AI. Nhập tay vào bảng bên cạnh ảnh.';
  }

  const original = await storeOriginal(db, file?.name || 'anh.jpg', mime, base64, user.display_name);
  const canTienHang = c.get('perms').canEditTienHang;

  const cash: (CashInput & { warn: string; dup: boolean })[] = extracted.cash.map((d: CashDraft) => {
    const khId = matchName(d.ten, lookups.kh, lookups.alias.kh);
    const nvId = d.loai === 'chi' && !khId ? matchName(d.ten, lookups.nv, new Map()) : '';
    const names = dauMucNames(dauMuc, d.loai);
    const dm =
      (names.includes(d.dauMuc) ? d.dauMuc : '') ||
      guessDauMuc(dauMuc, `${d.noiDung} ${d.ten}`, d.loai) ||
      lookups.kh.find((k) => k.id === khId)?.dauMuc ||
      '';
    return {
      loai: d.loai,
      ngay: d.ngay || ngay,
      ten: d.ten,
      noiDung: d.noiDung,
      soTien: d.soTien,
      tte: CCY.includes(d.tte) ? d.tte : 'PLN',
      dauMuc: dm,
      khId,
      nvId,
      ung: d.loai === 'thu' && /\bung\b/.test(norm(d.noiDung)),
      force: false,
      warn: '',
      dup: false,
    };
  });
  const lots: (LotInput & { warn: string; dup: boolean })[] = extracted.lots.map((d: LotDraft) => {
    const khId = matchName(d.nguoiNhan, lookups.kh, lookups.alias.kh);
    const price = applyPrice(d, parsePriceList(lookups.kh.find((k) => k.id === khId)?.gia || ''));
    return {
      hangId: matchName(d.nguoiGui, lookups.hang, lookups.alias.hang),
      khId,
      rawGui: d.nguoiGui,
      rawNhan: d.nguoiNhan,
      soKien: d.soKien,
      donGia: price.donGia,
      tienVT: price.tienVT,
      tte: d.tte,
      tienHang: canTienHang ? d.tienHang : 0,
      tteTH: d.tteTH,
      ghiChu: d.ghiChu,
      force: false,
      warn: price.warn,
      dup: false,
    };
  });
  const flags = kind === 'so' ? await findCashDuplicates(db, cash) : await findLotDuplicates(db, lots, ngay, chuyenXeId);
  (kind === 'so' ? cash : lots).forEach((r, i) => (r.dup = !!flags[i]));

  const book = await loadCashBook(db);
  const lastDate = cash.reduce((max, r) => (r.ngay > max ? r.ngay : max), ngay);

  const data = {
    kind,
    ngay,
    chuyenXeId,
    anhId: original.id,
    cash,
    lots,
    canTienHang,
    soChot: extracted.soChot,
    closingDate: lastDate,
    base: balanceBefore(book.openings, book.entries, addDays(lastDate, 1)),
    kh: lookups.kh.map((k) => ({ id: k.id, ten: k.ten, gia: k.gia })),
    hang: lookups.hang.map((h) => ({ id: h.id, ten: h.ten })),
    nv: lookups.nv.map((n) => ({ id: n.id, ten: n.ten })),
    dauMucThu: dauMucNames(dauMuc, 'thu'),
    dauMucChi: dauMucNames(dauMuc, 'chi'),
  };

  const preview = isImage
    ? `<div style="max-height:55vh;overflow:auto"><img src="/nhap-ai/anh/${original.id}" alt="Ảnh gốc" class="w-full rounded border border-bordergray"></div>`
    : `<p><a class="htql-link" href="/nhap-ai/anh/${original.id}">Tải file gốc (${esc(file?.name)})</a></p>`;

  const content = `${pageHeader(`Xem trước · ${kind === 'so' ? 'Sổ thu chi' : 'Phiếu xe'}`, {
    subtitle: `${chuyenXeId ? `Chuyến ${esc(chuyenXeId)} · ` : ''}Ô vàng cần chọn hoặc kiểm tra. Dòng trùng với phiếu đã có bị chặn.`,
    actions: '<a href="/nhap-ai" class="btn-outline border-bordergray text-link dark:text-darklink text-sm">← Chọn file khác</a>',
  })}
    ${notice ? `<div class="card mb-3"><div class="card-body">${esc(notice)}</div></div>` : ''}
    ${original.seen ? '<div class="card mb-3"><div class="card-body text-error font-semibold">File này đã được nhập trước đó. Kiểm tra kỹ các dòng trùng.</div></div>' : ''}
    <div class="${isImage ? 'grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] gap-3 items-start' : ''}">
      <div class="mb-3">${card({ title: 'Bản gốc', body: preview })}</div>
      <div class="min-w-0">
        <div class="card mb-3"><div class="card-body">
          <div class="overflow-x-auto"><table class="htql-table min-w-full w-full text-sm"><thead id="nhHead"></thead><tbody id="nhBody"></tbody></table></div>
          <div class="flex flex-wrap items-center gap-2 mt-2">
            <button type="button" id="nhAdd" class="htql-pill">+ Thêm dòng</button>
            <span id="nhSum" class="font-semibold ml-auto"></span>
          </div>
        </div></div>
        ${kind === 'so' ? '<div class="card mb-3"><div class="card-body" id="nhChot"></div></div>' : ''}
        <div class="flex items-center gap-3 mb-3">${btnPrimary('Xác nhận nhập', { onclick: 'nhConfirm(this)' })}<span id="nhMsg" class="text-error"></span></div>
      </div>
    </div>
    <script src="/assets/js/htql-nhap.js"></script>
    <script>htqlNhap(${scriptJson(data)});</script>`;

  return c.html(layout('Nhập AI', content, user, 'nhap-ai', { fluid: true }));
});

nhapAiRoutes.get('/anh/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT ten_file, mime, du_lieu FROM anh_goc WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{ ten_file: string; mime: string; du_lieu: string }>();
  if (!row) return c.notFound();
  const bytes = Uint8Array.from(atob(row.du_lieu), (ch) => ch.charCodeAt(0));
  const image = /^image\/(jpeg|png|webp|gif)$/.test(row.mime);
  return new Response(bytes, {
    headers: {
      'Content-Type': image ? row.mime : 'application/octet-stream',
      'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename="${encodeURIComponent(row.ten_file || 'goc')}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// ── Confirm ─────────────────────────────────────────────────────

interface ConfirmBody {
  kind?: string;
  ngay?: string;
  chuyenXeId?: string;
  anhId?: string;
  cash?: Partial<CashInput & { include: boolean }>[];
  lots?: Partial<LotInput & { include: boolean }>[];
}

const str = (v: unknown) => String(v ?? '').trim();
const num = (v: unknown) => Math.max(0, Number(v) || 0);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const ccy = (v: unknown, fallback: string) => (CCY.includes(str(v)) ? str(v) : fallback);

/** Remember which customer or supplier a written name meant. */
function learnAlias(db: D1Database, loai: 'kh' | 'hang', raw: string, id: string, list: Named[]) {
  const alias = norm(raw);
  if (!alias || !id || norm(list.find((x) => x.id === id)?.ten || '') === alias) return null;
  return db
    .prepare('INSERT INTO ten_goi_tat (alias, loai, ref_id) VALUES (?, ?, ?) ON CONFLICT(alias, loai) DO UPDATE SET ref_id = excluded.ref_id')
    .bind(alias, loai, id);
}

nhapAiRoutes.post('/api/xac-nhan', async (c) => {
  const db = c.env.DB;
  const perms = c.get('perms');
  const user = c.get('user');
  const body = await c.req.json<ConfirmBody>();
  const anhId = str(body.anhId);
  const lookups = await loadLookups(db);
  const skipped: number[] = [];
  const statements: D1PreparedStatement[] = [];
  const known = (list: Named[], id: unknown) => (list.some((x) => x.id === str(id)) ? str(id) : '');

  if (body.kind === 'so') {
    if (!perms.canEdit) return c.json({ error: 'Không có quyền tạo phiếu thu chi' }, 403);
    const rows: (CashInput & { index: number })[] = [];
    for (const [index, r] of (body.cash || []).entries()) {
      if (!r.include) continue;
      const row = {
        index,
        loai: r.loai === 'chi' ? ('chi' as const) : ('thu' as const),
        ngay: str(r.ngay),
        ten: str(r.ten),
        noiDung: str(r.noiDung),
        soTien: num(r.soTien),
        tte: ccy(r.tte, 'PLN'),
        dauMuc: str(r.dauMuc),
        khId: known(lookups.kh, r.khId),
        nvId: known(lookups.nv, r.nvId),
        ung: !!r.ung,
        force: !!r.force,
      };
      if (!isDate(row.ngay) || row.soTien <= 0 || !row.dauMuc) return c.json({ error: `Dòng ${index + 1}: cần ngày, số tiền và đầu mục` }, 400);
      rows.push(row);
    }
    const dups = await findCashDuplicates(db, rows);
    const stamp = Date.now().toString(36);
    rows.forEach((r, i) => {
      if (dups[i] && !r.force) {
        skipped.push(r.index);
        return;
      }
      const matched = lookups.kh.find((k) => k.id === r.khId)?.ten || lookups.nv.find((n) => n.id === r.nvId)?.ten || '';
      const who = matched ? '' : r.ten;
      if (r.loai === 'thu') {
        const note = [r.noiDung, who].filter(Boolean).join(' · ');
        statements.push(
          db
            .prepare(
              `INSERT INTO phieu_thu (id, ngay, khach_hang_id, dau_muc, kieu_qt, loai_tien, lo_ids, so_tien, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, anh_goc_id)
               VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, 'TM', ?, ?, ?, ?)`,
            )
            .bind(`PT-${stamp}-${i + 1}`, r.ngay, r.khId, r.dauMuc, r.ung && r.khId ? 'ung' : 'trahet', r.dauMuc === DAU_MUC_TIEN_HANG ? 'tienhang' : 'vantai', r.soTien, r.tte, note, user.display_name, nowTime(), anhId),
        );
      } else {
        const recipient = matched || r.ten;
        const note = [r.noiDung, recipient ? `Nhận: ${recipient}` : ''].filter(Boolean).join(' - ');
        statements.push(
          db
            .prepare(
              `INSERT INTO phieu_chi (id, ngay, dau_muc, chuyen_xe_id, khach_hang_id, nhan_vien_id, cty_vt_id, so_tien, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, phai_thu_ve, lo_ids, kieu_qt, anh_goc_id)
               VALUES (?, ?, ?, '', ?, ?, '', ?, ?, 'TM', ?, ?, ?, 0, '[]', 'trahet', ?)`,
            )
            .bind(`PC-${stamp}-${i + 1}`, r.ngay, r.dauMuc, r.khId, r.nvId, r.soTien, r.tte, note, user.display_name, nowTime(), anhId),
        );
      }
      const alias = learnAlias(db, 'kh', r.ten, r.khId, lookups.kh);
      if (alias) statements.push(alias);
    });
  } else {
    if (!perms.canCreateLo) return c.json({ error: 'Không có quyền tạo phiếu' }, 403);
    const ngay = isDate(str(body.ngay)) ? str(body.ngay) : todayStr();
    const chuyenXeId = str(body.chuyenXeId);
    if (chuyenXeId && !(await db.prepare('SELECT 1 FROM chuyen_xe WHERE id = ?').bind(chuyenXeId).first())) {
      return c.json({ error: 'Chuyến xe không tồn tại' }, 400);
    }
    const rows: (LotInput & { index: number })[] = [];
    for (const [index, r] of (body.lots || []).entries()) {
      if (!r.include) continue;
      const soKien = Math.round(num(r.soKien));
      const donGia = num(r.donGia);
      const row = {
        index,
        hangId: known(lookups.hang, r.hangId),
        khId: known(lookups.kh, r.khId),
        rawGui: str(r.rawGui),
        rawNhan: str(r.rawNhan),
        soKien,
        donGia,
        tienVT: num(r.tienVT) || Math.round(donGia * soKien * 100) / 100,
        tte: ccy(r.tte, 'PLN'),
        tienHang: perms.canEditTienHang ? num(r.tienHang) : 0,
        tteTH: ccy(r.tteTH, 'EUR'),
        ghiChu: str(r.ghiChu),
        force: !!r.force,
      };
      if (!row.hangId || !row.khId || soKien <= 0) return c.json({ error: `Dòng ${index + 1}: cần người gửi, người nhận và số kiện` }, 400);
      rows.push(row);
    }
    const dups = await findLotDuplicates(db, rows, ngay, chuyenXeId);
    const prefix = chuyenXeId || `DK${ngay.slice(2).replace(/-/g, '')}`;
    let id = await nextSlipId(db, prefix);
    rows.forEach((r, i) => {
      if (dups[i] && !r.force) {
        skipped.push(r.index);
        return;
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO lo_hang (id, loai_phieu, chuyen_xe_id, khach_hang_id, hang_id, so_kien, da_tra_hang, ly_do_thieu, don_gia, tien_te,
               thanh_tien, so_tien_hang, tien_te_th, giam_gia, nguoi_tao, nguoi_thu, ngay, anh_goc_id)
             VALUES (?, 'hang', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, ?, '', ?, ?)`,
          )
          .bind(id, chuyenXeId, r.khId, r.hangId, r.soKien, r.ghiChu, r.donGia, r.tte, r.tienVT, r.tienHang, r.tteTH, user.display_name, ngay, anhId),
      );
      const next = (parseInt(id.slice(prefix.length + 1), 10) || 0) + 1;
      id = `${prefix}-${String(next).padStart(3, '0')}`;
      for (const alias of [learnAlias(db, 'kh', r.rawNhan, r.khId, lookups.kh), learnAlias(db, 'hang', r.rawGui, r.hangId, lookups.hang)]) {
        if (alias) statements.push(alias);
      }
    });
  }

  const created = (body.kind === 'so' ? body.cash : body.lots)?.filter((r) => r.include).length ?? 0;
  if (statements.length) await db.batch(statements);
  if (created - skipped.length > 0) {
    await db
      .prepare(
        `INSERT INTO audit_log (id, ngay, gio, nguoi, nguoi_label, hanh_dong, target, chi_tiet)
         VALUES (?, date('now'), strftime('%H:%M','now'), ?, ?, 'Nhập từ file', ?, ?)`,
      )
      .bind(`AL-${Date.now()}`, user.role, user.display_name, anhId, `${created - skipped.length} dòng`)
      .run();
  }
  return c.json({ created: created - skipped.length, skipped });
});
