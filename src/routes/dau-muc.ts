/** Admin page for the đầu mục list used by thu/chi slips and money-only receipts. */
import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { btnPrimary, card, formField, input, pageHeader, searchSelect } from '../utils/ui';
import { loadDauMuc, type DauMuc } from '../utils/dau-muc';
import { esc, makeLinks, chip, scriptJson } from '../utils/html';

export const dauMucRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const LOAI_LABEL: Record<DauMuc['loai'], string> = { ca_hai: 'Thu và chi', thu: 'Chỉ thu', chi: 'Chỉ chi' };

dauMucRoutes.use('*', async (c, next) => {
  if (c.get('user').role !== 'admin') {
    if (c.req.path.includes('/api/')) return c.json({ error: 'Chỉ Admin được quản lý đầu mục' }, 403);
    return c.redirect('/?denied=dau-muc');
  }
  await next();
});

dauMucRoutes.get('/', async (c) => {
  const user = c.get('user');
  const list = await loadDauMuc(c.env.DB);
  const links = makeLinks(user.role);

  const rows = list
    .map(
      (d) => `<tr class="${d.an ? 'opacity-50' : ''}">
        <td>${links.dauMuc(d.ten)}</td>
        <td>${LOAI_LABEL[d.loai]}</td>
        <td>${d.nhomId ? chip('Vận tải', 'primary') : ''}${d.ngoaiLN ? chip('Không tính lợi nhuận', 'neutral') : ''}</td>
        <td>${esc(d.tuKhoa) || '—'}</td>
        <td>${d.an ? chip('Đang ẩn', 'warning') : chip('Đang dùng', 'success')}</td>
        <td class="whitespace-nowrap">
          <button type="button" class="htql-pill" data-edit="${esc(d.id)}">Sửa</button>
          <button type="button" class="htql-pill" data-hide="${esc(d.id)}" data-an="${d.an ? 0 : 1}">${d.an ? 'Hiện lại' : 'Ẩn'}</button>
        </td>
      </tr>`,
    )
    .join('');

  const content = `
    ${pageHeader('Quản lý đầu mục', { subtitle: 'Đầu mục đã ẩn không còn chọn được trên phiếu mới; phiếu cũ giữ nguyên.' })}
    ${card({
      body: `<form id="dmForm" class="grid grid-cols-1 sm:grid-cols-[2fr_1fr_2fr_auto_auto] gap-2 items-end">
        <input type="hidden" name="id" id="dm_id">
        ${formField('Tên đầu mục', input({ name: 'ten', id: 'dm_ten', required: true, maxlength: 80 }), { required: true })}
        ${formField(
          'Dùng cho',
          searchSelect({
            name: 'loai',
            id: 'dm_loai',
            value: 'ca_hai',
            options: Object.entries(LOAI_LABEL).map(([value, label]) => ({ value, label })),
          }),
        )}
        ${formField('Từ khoá nhận dạng (cách nhau bằng dấu phẩy)', input({ name: 'tu_khoa', id: 'dm_tk', placeholder: 'vd: xang, dau' }))}
        <label class="flex items-center gap-1 text-xs whitespace-nowrap pb-2"><input type="checkbox" id="dm_ngoai"> Không tính lợi nhuận</label>
        <div class="flex gap-2">${btnPrimary('Thêm đầu mục', { type: 'submit' })}<button type="button" class="htql-pill hidden" id="dm_cancel">Huỷ</button></div>
      </form>`,
      class: 'mb-4',
    })}
    ${card({
      body: `<div class="overflow-x-auto"><table class="htql-table w-full text-sm">
        <thead><tr><th>Đầu mục</th><th>Dùng cho</th><th>Loại</th><th>Từ khoá</th><th>Trạng thái</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>`,
    })}
    <script>
    (function () {
      var LIST = ${scriptJson(list)};
      var form = document.getElementById('dmForm');
      var submit = form.querySelector('button[type="submit"]');
      var cancel = document.getElementById('dm_cancel');

      function fill(d) {
        document.getElementById('dm_id').value = d ? d.id : '';
        document.getElementById('dm_ten').value = d ? d.ten : '';
        document.getElementById('dm_tk').value = d ? d.tuKhoa : '';
        document.getElementById('dm_ngoai').checked = !!(d && d.ngoaiLN);
        htqlComboboxSet('dm_loai', d ? d.loai : 'ca_hai');
        submit.textContent = d ? 'Lưu thay đổi' : 'Thêm đầu mục';
        cancel.classList.toggle('hidden', !d);
      }

      async function send(url, body) {
        var res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (res.ok) return location.reload();
        var err = await res.json().catch(function () { return {}; });
        htqlAlert(err.error || 'Lỗi');
      }

      cancel.addEventListener('click', function () { fill(null); });
      document.addEventListener('click', function (e) {
        var edit = e.target.closest('[data-edit]');
        if (edit) {
          fill(LIST.find(function (d) { return d.id === edit.dataset.edit; }));
          form.scrollIntoView({ block: 'center' });
        }
        var hide = e.target.closest('[data-hide]');
        if (hide) send('/dau-muc/api/dau-muc/' + encodeURIComponent(hide.dataset.hide) + '/an', { an: Number(hide.dataset.an) });
      });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var id = document.getElementById('dm_id').value;
        send('/dau-muc/api/dau-muc' + (id ? '/' + encodeURIComponent(id) : ''), {
          ten: document.getElementById('dm_ten').value,
          loai: document.getElementById('dm_loai').value,
          tu_khoa: document.getElementById('dm_tk').value,
          ngoai_ln: document.getElementById('dm_ngoai').checked ? 1 : 0,
        });
      });
    })();
    </script>`;

  return c.html(layout('Quản lý đầu mục', content, user, 'dau-muc'));
});

interface DauMucBody {
  ten?: string;
  loai?: string;
  tu_khoa?: string;
  ngoai_ln?: number;
}

function parseBody(body: DauMucBody) {
  return {
    ten: String(body.ten || '').trim(),
    loai: body.loai === 'thu' || body.loai === 'chi' ? body.loai : 'ca_hai',
    tuKhoa: String(body.tu_khoa || '').trim(),
    ngoaiLN: body.ngoai_ln ? 1 : 0,
  };
}

async function nameTaken(db: D1Database, ten: string, exceptId = ''): Promise<boolean> {
  const list = await loadDauMuc(db);
  return list.some((d) => d.id !== exceptId && d.ten.toLocaleLowerCase('vi') === ten.toLocaleLowerCase('vi'));
}

dauMucRoutes.post('/api/dau-muc', async (c) => {
  const v = parseBody(await c.req.json<DauMucBody>());
  if (!v.ten) return c.json({ error: 'Nhập tên đầu mục' }, 400);
  if (await nameTaken(c.env.DB, v.ten)) return c.json({ error: 'Đầu mục đã tồn tại' }, 409);
  const id = `DM-${Date.now().toString(36)}`;
  await c.env.DB.prepare('INSERT INTO dau_muc (id, ten, loai, tu_khoa, ngoai_ln) VALUES (?, ?, ?, ?, ?)')
    .bind(id, v.ten, v.loai, v.tuKhoa, v.ngoaiLN)
    .run();
  return c.json({ success: true, id }, 201);
});

/** Renaming rewrites the name stored on existing slips so history stays attached. */
dauMucRoutes.post('/api/dau-muc/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const current = await db.prepare('SELECT ten, nhom_id FROM dau_muc WHERE id = ?').bind(id).first<{ ten: string; nhom_id: string }>();
  if (!current) return c.json({ error: 'Không tìm thấy đầu mục' }, 404);
  const v = parseBody(await c.req.json<DauMucBody>());
  if (!v.ten) return c.json({ error: 'Nhập tên đầu mục' }, 400);
  if (await nameTaken(db, v.ten, id)) return c.json({ error: 'Đầu mục đã tồn tại' }, 409);

  const statements = [
    db.prepare('UPDATE dau_muc SET ten = ?, loai = ?, tu_khoa = ?, ngoai_ln = ? WHERE id = ?').bind(v.ten, v.loai, v.tuKhoa, v.ngoaiLN, id),
  ];
  if (v.ten !== current.ten) {
    for (const table of ['phieu_thu', 'phieu_chi', 'lo_hang']) {
      statements.push(db.prepare(`UPDATE ${table} SET dau_muc = ? WHERE dau_muc = ?`).bind(v.ten, current.ten));
    }
    if (current.nhom_id) {
      statements.push(db.prepare('UPDATE dau_muc_nhom SET ten = ? WHERE id = ?').bind(v.ten, current.nhom_id));
    }
  }
  await db.batch(statements);
  return c.json({ success: true });
});

dauMucRoutes.post('/api/dau-muc/:id/an', async (c) => {
  const body = await c.req.json<{ an?: number }>();
  await c.env.DB.prepare('UPDATE dau_muc SET an = ? WHERE id = ?').bind(body.an ? 1 : 0, c.req.param('id')).run();
  return c.json({ success: true });
});
