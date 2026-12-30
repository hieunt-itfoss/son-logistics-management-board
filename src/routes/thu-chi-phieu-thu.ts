/** Phiếu thu: one form for create and edit, plus its APIs. */
import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { btnPrimary, card, formField, input, searchSelect } from '../utils/ui';
import { dauMucNames, loadDauMuc, transportNames, DAU_MUC_KHAC, DAU_MUC_TIEN_HANG } from '../utils/dau-muc';
import { loadLedger, remainingOf } from '../utils/ledger';
import { esc, scriptJson } from '../utils/html';
import { todayStr } from '../utils/dates';
import { denyUnlessCanEdit, loadRecoverables, nowTime, parseIds, type AppContext } from './thu-chi-common';

export const phieuThuRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

interface RowState {
  dau_muc: string;
  loai_tien: string;
  kieu_qt: string;
  lo_ids: string[];
  so_tien: number | string;
  giam_tru: number | string;
  tien_te: string;
  hinh_thuc: string;
  phieu_chi_id: string;
}

async function renderForm(c: AppContext, editId: string) {
  const db = c.env.DB;
  const existing = editId
    ? await db.prepare('SELECT * FROM phieu_thu WHERE id = ?').bind(editId).first<Record<string, string | number>>()
    : null;
  if (editId && !existing) return c.notFound();

  const [{ results: khach }, dauMuc, recoverables] = await Promise.all([
    db.prepare('SELECT id, ma_kh, ten FROM khach_hang ORDER BY ten').all<{ id: string; ma_kh: string; ten: string }>(),
    loadDauMuc(db),
    loadRecoverables(db, editId),
  ]);
  const names = dauMucNames(dauMuc, 'thu', String(existing?.dau_muc || ''));
  const transport = transportNames(dauMuc);

  const prefillChi = c.req.query('phieu_chi') || '';
  const recovery = recoverables.find((r) => r.id === prefillChi);
  const blank: RowState = {
    dau_muc: '',
    loai_tien: 'vantai',
    kieu_qt: 'trahet',
    lo_ids: [],
    so_tien: '',
    giam_tru: '',
    tien_te: 'PLN',
    hinh_thuc: 'TM',
    phieu_chi_id: '',
  };
  let first: RowState = blank;
  if (existing) {
    first = {
      dau_muc: String(existing.dau_muc || ''),
      loai_tien: String(existing.loai_tien || 'vantai'),
      kieu_qt: existing.phieu_chi_id ? 'thuhoi' : String(existing.kieu_qt || 'trahet'),
      lo_ids: parseIds(String(existing.lo_ids || '[]')),
      so_tien: Number(existing.so_tien) || 0,
      giam_tru: Number(existing.giam_tru) || '',
      tien_te: String(existing.tien_te || 'PLN'),
      hinh_thuc: String(existing.hinh_thuc || 'TM'),
      phieu_chi_id: String(existing.phieu_chi_id || ''),
    };
  } else if (recovery) {
    first = {
      ...blank,
      kieu_qt: 'thuhoi',
      phieu_chi_id: recovery.id,
      dau_muc: recovery.dauMuc,
      so_tien: recovery.conLai,
      tien_te: recovery.tte,
    };
  }

  const khId = String(existing?.khach_hang_id ?? c.req.query('khach') ?? recovery?.khId ?? '');
  const title = editId ? 'Sửa phiếu thu' : 'Phiếu thu';

  const content = `
    <div class="max-w-4xl mx-auto">
      <div class="flex items-center gap-3 mb-3">
        <a href="/thu-chi" class="text-bodytext hover:text-dark dark:hover:text-white" aria-label="Quay lại"><iconify-icon icon="solar:arrow-left-linear" class="text-xl"></iconify-icon></a>
        <h2 class="text-lg font-semibold text-dark dark:text-white">${title} ${editId ? `<span class="font-mono text-sm text-bodytext">${esc(editId)}</span>` : ''}</h2>
      </div>
      ${card({
        body: `<form id="formThu" class="space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr] gap-2">
            ${formField(
              'Khách hàng',
              searchSelect({
                id: 'selKh',
                name: 'khach_hang_id',
                placeholder: 'Gõ tên hoặc mã khách...',
                value: khId,
                options: khach.map((k) => ({ value: k.id, label: `${k.ma_kh} — ${k.ten}` })),
              }),
            )}
            ${formField('Ngày', input({ type: 'date', name: 'ngay', id: 'pt_ngay', value: String(existing?.ngay || todayStr()), required: true }))}
            ${formField('Giờ', input({ type: 'time', name: 'gio', id: 'pt_gio', value: String(existing?.gio || nowTime()) }))}
          </div>
          <div id="ptRows" class="space-y-2"></div>
          ${editId ? '' : '<button type="button" id="ptAdd" class="htql-pill">+ Thêm khoản</button>'}
          ${formField('Ghi chú', input({ type: 'text', name: 'ghi_chu', id: 'pt_ghi', value: String(existing?.ghi_chu || '') }))}
          <div class="flex justify-end gap-2 pt-2 border-t border-light-dark">
            <a href="/thu-chi" class="btn-outline border-bordergray text-link dark:text-darklink">Hủy</a>
            ${btnPrimary(editId ? 'Lưu thay đổi' : 'Lưu phiếu thu', { type: 'submit', class: 'bg-success hover:bg-successemphasis' })}
          </div>
        </form>`,
      })}
    </div>

    <script>
    (function () {
      var EDIT_ID = ${scriptJson(editId)};
      var DM_OPTS = ${scriptJson([{ value: '', label: '— Theo phiếu đã chọn —' }, ...names.map((n) => ({ value: n, label: n }))])};
      var TRANSPORT = ${scriptJson(transport)};
      var DM_TIEN_HANG = ${scriptJson(DAU_MUC_TIEN_HANG)};
      var RECOVERABLES = ${scriptJson(recoverables.filter((r) => r.conLai > 0 || r.id === first.phieu_chi_id))};
      var BLANK = ${scriptJson(blank)};
      var LOAI_OPTS = [{ value: 'vantai', label: 'Vận tải' }, { value: 'tienhang', label: 'Tiền hàng' }];
      var KIEU_OPTS = [
        { value: 'trahet', label: 'Trả phiếu' },
        { value: 'ung', label: 'Ứng (không gán phiếu)' },
        { value: 'thuhoi', label: 'Thu lại khoản chi' },
      ];
      var TTE_OPTS = ['PLN', 'EUR', 'USD'].map(function (t) { return { value: t, label: t }; });
      var HT_OPTS = [{ value: 'TM', label: 'TM' }, { value: 'CK', label: 'CK' }];
      var rows = [${scriptJson(first)}];
      var lots = [];
      var seq = 0;
      var box = document.getElementById('ptRows');

      function num(v) { return Number(v) || 0; }
      function fmt(v) { return (Math.round(v * 100) / 100).toLocaleString('vi-VN'); }
      function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }
      function due(lot, loai) { return loai === 'vantai' ? lot.conVT : lot.conTH; }
      function tteOf(lot, loai) { return loai === 'vantai' ? lot.tteVT : lot.tteTH; }

      function eligible(row) {
        var filterDm = row.loai_tien === 'vantai' && TRANSPORT.indexOf(row.dau_muc) !== -1;
        return lots.filter(function (l) {
          if (row.lo_ids.indexOf(l.id) !== -1) return true;
          return due(l, row.loai_tien) > 0 && (!filterDm || l.dauMuc === row.dau_muc);
        });
      }

      function selected(row) {
        return lots.filter(function (l) { return row.lo_ids.indexOf(l.id) !== -1; });
      }

      function total(row) {
        return selected(row).reduce(function (s, l) { return s + due(l, row.loai_tien); }, 0);
      }

      function combo(row, field, label, options) {
        var id = 'pt_' + field + '_' + row.key;
        return '<div><label class="block text-xs font-medium mb-1">' + label + '</label>'
          + htqlComboboxHtml({ id: id, name: id, options: options, value: row[field] }) + '</div>';
      }

      function lotListHtml(row) {
        var list = eligible(row);
        if (!document.getElementById('selKh').value) return '<p class="text-xs text-bodytext">Chọn khách hàng để xem phiếu còn nợ.</p>';
        if (!list.length) return '<p class="text-xs text-bodytext">Không có phiếu còn nợ ' + (row.loai_tien === 'vantai' ? 'vận tải' : 'tiền hàng') + ' phù hợp.</p>';
        var currency = selected(row).length ? tteOf(selected(row)[0], row.loai_tien) : '';
        var allOn = list.every(function (l) { return row.lo_ids.indexOf(l.id) !== -1 || (currency && tteOf(l, row.loai_tien) !== currency); });
        return '<label class="flex items-center gap-2 text-xs font-semibold pb-1 border-b border-light-dark cursor-pointer">'
          + '<input type="checkbox" data-all="' + row.key + '"' + (allOn && row.lo_ids.length ? ' checked' : '') + '> Chọn hết</label>'
          + '<div class="max-h-52 overflow-y-auto">'
          + list.map(function (l) {
            var on = row.lo_ids.indexOf(l.id) !== -1;
            var other = !on && currency && tteOf(l, row.loai_tien) !== currency;
            var full = row.loai_tien === 'vantai' ? l.vt : l.th;
            var rest = due(l, row.loai_tien);
            return '<label class="flex items-center gap-2 px-1 py-0.5 text-xs cursor-pointer' + (other ? ' opacity-40' : '') + '">'
              + '<input type="checkbox" data-lot="' + row.key + '" value="' + esc(l.id) + '"' + (on ? ' checked' : '') + (other ? ' disabled' : '') + '>'
              + '<span class="font-mono">' + esc(l.id) + '</span>'
              + '<span class="text-bodytext">' + esc(l.ngayLabel) + ' · ' + esc(l.dauMuc) + (l.hang ? ' · ' + esc(l.hang) : '') + '</span>'
              + '<span class="ml-auto font-semibold whitespace-nowrap">còn ' + fmt(rest) + ' ' + esc(tteOf(l, row.loai_tien)) + '</span>'
              + (full - rest > 0.005 ? '<span class="htql-tag htql-tag-warning">đã thu một phần</span>' : '')
              + '</label>';
          }).join('') + '</div>';
      }

      function rowHtml(row, idx) {
        var isRecovery = row.kieu_qt === 'thuhoi';
        var head = '<div class="flex items-center gap-2 text-xs font-bold text-primary"><span>Khoản #' + (idx + 1) + '</span>'
          + (rows.length > 1 ? '<button type="button" class="ml-auto text-error" data-del="' + row.key + '">Xoá khoản</button>' : '') + '</div>';
        var selectors = '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">'
          + combo(row, 'kieu_qt', 'Kiểu thu', KIEU_OPTS)
          + (isRecovery ? '' : combo(row, 'loai_tien', 'Loại', LOAI_OPTS))
          + combo(row, 'dau_muc', 'Đầu mục', row.kieu_qt === 'trahet' ? DM_OPTS : DM_OPTS.slice(1)) + '</div>';
        var middle = '';
        if (isRecovery) {
          middle = combo(row, 'phieu_chi_id', 'Khoản phải thu về (từ phiếu chi)', RECOVERABLES.map(function (r) {
            return { value: r.id, label: r.id + ' · ' + r.dauMuc + ' · còn ' + fmt(r.conLai) + ' ' + r.tte + (r.ghiChu ? ' · ' + r.ghiChu : '') };
          }));
        } else if (row.kieu_qt === 'ung') {
          middle = '<p class="text-xs text-bodytext">Tiền ứng không gán vào phiếu nào; các phiếu vẫn còn nợ và trang khách hiện tổng nợ − tiền ứng.</p>';
        } else {
          middle = '<div data-lots="' + row.key + '">' + lotListHtml(row) + '</div>'
            + '<p class="text-xs font-semibold" data-summary="' + row.key + '"></p>';
        }
        var money = '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">'
          + '<div><label class="block text-xs font-medium mb-1">Số tiền thu</label><input type="number" step="0.01" min="0" class="form-control w-full text-right font-semibold" data-field="so_tien" data-key="' + row.key + '" value="' + esc(row.so_tien) + '"></div>'
          + (row.kieu_qt === 'trahet'
            ? '<div><label class="block text-xs font-medium mb-1">Bớt (giảm giá)</label><input type="number" step="0.01" min="0" class="form-control w-full text-right" data-field="giam_tru" data-key="' + row.key + '" value="' + esc(row.giam_tru) + '"></div>'
            : '')
          + combo(row, 'tien_te', 'Mệnh giá', TTE_OPTS)
          + combo(row, 'hinh_thuc', 'Hình thức', HT_OPTS) + '</div>'
          + '<p class="text-xs font-semibold" data-diff="' + row.key + '"></p>';
        return '<div class="rounded-lg border border-light-dark p-3 space-y-2">' + head + selectors + middle + money + '</div>';
      }

      function updateNotes(row) {
        if (row.kieu_qt !== 'trahet') return;
        var chosen = selected(row);
        var sum = total(row);
        var summary = box.querySelector('[data-summary="' + row.key + '"]');
        var diff = box.querySelector('[data-diff="' + row.key + '"]');
        var currency = chosen.length ? tteOf(chosen[0], row.loai_tien) : row.tien_te;
        var groups = chosen.map(function (l) { return l.dauMuc; }).filter(function (d, i, all) { return all.indexOf(d) === i; });
        var booking = row.dau_muc || row.loai_tien !== 'vantai' || !chosen.length ? ''
          : groups.length > 1 ? ' · Ghi thành ' + groups.length + ' phiếu thu theo đầu mục (' + groups.join(', ') + ')'
          : ' · Đầu mục: ' + groups[0];
        if (summary) summary.textContent = 'Đã chọn ' + chosen.length + ' phiếu · Tổng: ' + fmt(sum) + ' ' + currency + booking;
        if (!diff) return;
        var delta = chosen.length ? num(row.so_tien) + num(row.giam_tru) - sum : 0;
        diff.textContent = !chosen.length || Math.abs(delta) < 0.005 ? ''
          : delta > 0 ? 'Thu thừa ' + fmt(delta) + ' ' + currency + ' (ghi vào tiền ứng của khách)'
          : 'Còn thiếu ' + fmt(-delta) + ' ' + currency;
        diff.className = 'text-xs font-semibold ' + (delta > 0 ? 'text-warning' : 'text-error');
      }

      function render() {
        rows.forEach(function (r) { if (!r.key) r.key = ++seq; });
        box.innerHTML = rows.map(rowHtml).join('');
        htqlInitComboboxes(box);
        rows.forEach(updateNotes);
      }

      function autofill(row) {
        var chosen = selected(row);
        if (chosen.length) row.tien_te = tteOf(chosen[0], row.loai_tien);
        var amount = Math.max(0, total(row) - num(row.giam_tru));
        row.so_tien = chosen.length ? Math.round(amount * 100) / 100 : '';
      }

      function rowByKey(key) {
        return rows.find(function (r) { return String(r.key) === String(key); });
      }

      box.addEventListener('change', function (e) {
        var t = e.target;
        if (t.dataset.lot) {
          var row = rowByKey(t.dataset.lot);
          row.lo_ids = row.lo_ids.filter(function (id) { return id !== t.value; });
          if (t.checked) row.lo_ids.push(t.value);
          autofill(row);
          return render();
        }
        if (t.dataset.all) {
          var target = rowByKey(t.dataset.all);
          if (t.checked) {
            var list = eligible(target);
            var currency = selected(target).length ? tteOf(selected(target)[0], target.loai_tien)
              : list.some(function (l) { return tteOf(l, target.loai_tien) === target.tien_te; }) ? target.tien_te
              : list.length ? tteOf(list[0], target.loai_tien) : '';
            target.lo_ids = list.filter(function (l) { return tteOf(l, target.loai_tien) === currency; }).map(function (l) { return l.id; });
          } else {
            target.lo_ids = [];
          }
          autofill(target);
          return render();
        }
        var match = /^pt_(kieu_qt|loai_tien|dau_muc|tien_te|hinh_thuc|phieu_chi_id)_(\\d+)$/.exec(t.id || '');
        if (!match) return;
        var changed = rowByKey(match[2]);
        var field = match[1];
        changed[field] = t.value;
        if (field === 'loai_tien') {
          changed.lo_ids = [];
          changed.so_tien = '';
          changed.dau_muc = t.value === 'tienhang' ? DM_TIEN_HANG : '';
          changed.tien_te = t.value === 'tienhang' ? 'EUR' : 'PLN';
        } else if (field === 'dau_muc') {
          var keep = eligible({ loai_tien: changed.loai_tien, dau_muc: t.value, lo_ids: [] }).map(function (l) { return l.id; });
          var next = changed.lo_ids.filter(function (id) { return keep.indexOf(id) !== -1; });
          if (next.length !== changed.lo_ids.length) { changed.lo_ids = next; autofill(changed); }
        } else if (field === 'kieu_qt') {
          changed.lo_ids = [];
          changed.phieu_chi_id = '';
          changed.giam_tru = '';
          if (t.value !== 'trahet' && !changed.dau_muc) changed.dau_muc = TRANSPORT[0] || '';
        } else if (field === 'phieu_chi_id') {
          var rec = RECOVERABLES.find(function (r) { return r.id === t.value; });
          if (rec) { changed.so_tien = rec.conLai; changed.tien_te = rec.tte; changed.dau_muc = rec.dauMuc; }
        } else if (field === 'tien_te' || field === 'hinh_thuc') {
          return updateNotes(changed);
        }
        render();
      });

      box.addEventListener('input', function (e) {
        var t = e.target;
        if (!t.dataset.field) return;
        var row = rowByKey(t.dataset.key);
        row[t.dataset.field] = t.value;
        if (t.dataset.field === 'giam_tru' && selected(row).length) {
          autofill(row);
          var amount = box.querySelector('[data-field="so_tien"][data-key="' + row.key + '"]');
          if (amount) amount.value = row.so_tien;
        }
        updateNotes(row);
      });

      box.addEventListener('click', function (e) {
        var del = e.target.closest('[data-del]');
        if (!del) return;
        rows = rows.filter(function (r) { return String(r.key) !== del.dataset.del; });
        render();
      });

      var add = document.getElementById('ptAdd');
      if (add) add.addEventListener('click', function () {
        rows.push(Object.assign({}, BLANK, { lo_ids: [] }));
        render();
      });

      async function loadLots(keepSelection) {
        var kh = document.getElementById('selKh').value;
        lots = [];
        if (kh) {
          var res = await fetch('/thu-chi/api/lo-con-no?khach_hang_id=' + encodeURIComponent(kh) + '&skip=' + encodeURIComponent(EDIT_ID));
          if (res.ok) lots = await res.json();
        }
        if (!keepSelection) rows.forEach(function (r) { if (r.kieu_qt === 'trahet') { r.lo_ids = []; r.so_tien = ''; } });
        render();
      }
      document.getElementById('selKh').addEventListener('change', function () { loadLots(false); });

      document.getElementById('formThu').addEventListener('submit', async function (e) {
        e.preventDefault();
        var body = {
          ngay: document.getElementById('pt_ngay').value,
          gio: document.getElementById('pt_gio').value,
          khach_hang_id: document.getElementById('selKh').value,
          ghi_chu: document.getElementById('pt_ghi').value,
          rows: rows.map(function (r) {
            return {
              dau_muc: r.dau_muc,
              loai_tien: r.loai_tien,
              kieu_qt: r.kieu_qt,
              lo_ids: r.kieu_qt === 'trahet' ? r.lo_ids : [],
              so_tien: num(r.so_tien),
              giam_tru: r.kieu_qt === 'trahet' ? num(r.giam_tru) : 0,
              tien_te: r.tien_te,
              hinh_thuc: r.hinh_thuc,
              phieu_chi_id: r.kieu_qt === 'thuhoi' ? r.phieu_chi_id : '',
            };
          }),
        };
        var res = await fetch('/thu-chi/api/phieu-thu' + (EDIT_ID ? '/' + encodeURIComponent(EDIT_ID) : ''), {
          method: EDIT_ID ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.ok) window.location.href = '/thu-chi';
        else { var err = await res.json().catch(function () { return {}; }); htqlAlert(err.error || 'Lỗi'); }
      });

      // The combobox helpers load after this inline script.
      document.addEventListener('DOMContentLoaded', function () {
        render();
        loadLots(true);
      });
    })();
    </script>`;

  return c.html(layout(title, content, c.get('user'), 'thu-chi'));
}

phieuThuRoutes.get('/thu/create', (c) => {
  if (!c.get('perms').canEdit) return c.redirect('/thu-chi?denied=edit');
  return renderForm(c, '');
});

phieuThuRoutes.get('/thu/:id/edit', (c) => {
  if (!c.get('perms').canEdit) return c.redirect('/thu-chi?denied=edit');
  return renderForm(c, c.req.param('id'));
});

/** Slips of one customer that still owe money (the edited receipt is left out of the balance). */
phieuThuRoutes.get('/api/lo-con-no', async (c) => {
  const khId = c.req.query('khach_hang_id') || '';
  const skip = c.req.query('skip') || '';
  if (!khId) return c.json([]);
  const ledger = await loadLedger(c.env.DB, skip);
  const listed = new Set<string>();
  if (skip) {
    const row = await c.env.DB.prepare('SELECT lo_ids FROM phieu_thu WHERE id = ?').bind(skip).first<{ lo_ids: string }>();
    parseIds(row?.lo_ids).forEach((id) => listed.add(id));
  }
  const out = ledger.lots
    .filter((l) => l.khId === khId)
    .filter((l) => listed.has(l.id) || remainingOf(l, 'vantai') > 0 || remainingOf(l, 'tienhang') > 0)
    .sort((a, b) => a.ngay.localeCompare(b.ngay) || a.id.localeCompare(b.id))
    .map((l) => ({
      id: l.id,
      ngayLabel: l.ngay.split('-').reverse().join('/'),
      dauMuc: l.dauMuc,
      hang: l.hangTen,
      tteVT: l.tteVT,
      vt: l.vt,
      conVT: Math.round(remainingOf(l, 'vantai') * 100) / 100,
      tteTH: l.tteTH,
      th: l.th,
      conTH: Math.round(remainingOf(l, 'tienhang') * 100) / 100,
    }));
  return c.json(out);
});

interface ReceiptInput {
  dau_muc?: string;
  kieu_qt?: string;
  loai_tien?: string;
  lo_ids?: string[];
  so_tien?: number;
  giam_tru?: number;
  tien_te?: string;
  hinh_thuc?: string;
  phieu_chi_id?: string;
}

interface ReceiptBody {
  ngay?: string;
  gio?: string;
  khach_hang_id?: string;
  ghi_chu?: string;
  rows?: ReceiptInput[];
}

/**
 * A receipt left on "theo phiếu đã chọn" is split so each đầu mục gets the money
 * of its own slips, filled in the listed order. Any excess stays with the last one.
 */
async function splitByDauMuc(db: D1Database, loIds: string[], tte: string, cash: number, disc: number, skip: string) {
  const ledger = await loadLedger(db, skip);
  const groups: { dauMuc: string; loIds: string[]; soTien: number; giamTru: number }[] = [];
  for (const id of loIds) {
    const lot = ledger.lotById.get(id);
    if (!lot) continue;
    const need = lot.tteVT === tte ? remainingOf(lot, 'vantai') : 0;
    const usedCash = Math.min(cash, need);
    const usedDisc = Math.min(disc, need - usedCash);
    if (usedCash <= 0 && usedDisc <= 0) continue;
    cash -= usedCash;
    disc -= usedDisc;
    let group = groups.find((g) => g.dauMuc === lot.dauMuc);
    if (!group) groups.push((group = { dauMuc: lot.dauMuc, loIds: [], soTien: 0, giamTru: 0 }));
    group.loIds.push(id);
    group.soTien = Math.round((group.soTien + usedCash) * 100) / 100;
    group.giamTru = Math.round((group.giamTru + usedDisc) * 100) / 100;
  }
  if (!groups.length) {
    const first = ledger.lotById.get(loIds[0]);
    groups.push({ dauMuc: first?.dauMuc || DAU_MUC_KHAC, loIds, soTien: 0, giamTru: 0 });
  }
  const last = groups[groups.length - 1];
  last.soTien = Math.round((last.soTien + cash) * 100) / 100;
  last.giamTru = Math.round((last.giamTru + disc) * 100) / 100;
  return groups;
}

async function normalizeReceipts(db: D1Database, body: ReceiptBody, skip = '') {
  const khId = String(body.khach_hang_id || '').trim();
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) return { error: 'Phải có ít nhất 1 khoản' };

  const out = [];
  for (const row of rows) {
    const soTien = Math.max(0, Number(row.so_tien) || 0);
    const giamTru = Math.max(0, Number(row.giam_tru) || 0);
    const phieuChiId = row.kieu_qt === 'thuhoi' ? String(row.phieu_chi_id || '') : '';
    if (row.kieu_qt === 'thuhoi' && !phieuChiId) return { error: 'Chọn khoản phải thu về' };
    if (soTien <= 0 && giamTru <= 0) return { error: 'Số tiền phải > 0' };
    if (!phieuChiId && !khId) return { error: 'Chọn khách hàng' };

    const loIds = row.kieu_qt === 'trahet' && Array.isArray(row.lo_ids) ? [...new Set(row.lo_ids.map(String))] : [];
    if (loIds.length) {
      const marks = loIds.map(() => '?').join(',');
      const found = await db
        .prepare(`SELECT COUNT(*) AS n FROM lo_hang WHERE khach_hang_id = ? AND id IN (${marks})`)
        .bind(khId, ...loIds)
        .first<{ n: number }>();
      if (Number(found?.n) !== loIds.length) return { error: 'Phiếu chọn không thuộc khách hàng này' };
    }
    const loaiTien = row.loai_tien === 'tienhang' ? 'tienhang' : 'vantai';
    const dauMuc = String(row.dau_muc || '') || (loIds.length && loaiTien === 'tienhang' ? DAU_MUC_TIEN_HANG : '');
    if (!dauMuc && !loIds.length) return { error: 'Chọn đầu mục' };
    const base = {
      khId,
      kieuQt: row.kieu_qt === 'ung' ? 'ung' : 'trahet',
      loaiTien,
      tienTe: String(row.tien_te || 'PLN'),
      hinhThuc: row.hinh_thuc === 'CK' ? 'CK' : 'TM',
      phieuChiId,
    };
    const discount = row.kieu_qt === 'trahet' ? giamTru : 0;
    if (dauMuc) {
      out.push({ ...base, dauMuc, loIds: JSON.stringify(loIds), soTien, giamTru: discount });
      continue;
    }
    for (const g of await splitByDauMuc(db, loIds, base.tienTe, soTien, discount, skip)) {
      out.push({ ...base, dauMuc: g.dauMuc, loIds: JSON.stringify(g.loIds), soTien: g.soTien, giamTru: g.giamTru });
    }
  }
  return { rows: out };
}

phieuThuRoutes.post('/api/phieu-thu', async (c) => {
  const denied = denyUnlessCanEdit(c);
  if (denied) return denied;
  const body = await c.req.json<ReceiptBody>();
  const result = await normalizeReceipts(c.env.DB, body);
  if (!result.rows) return c.json({ error: result.error }, 400);

  const baseId = `PT-${Date.now().toString(36)}`;
  const ids = result.rows.map((_, i) => (i === 0 ? baseId : `${baseId}-${i + 1}`));
  await c.env.DB.batch(
    result.rows.map((r, i) =>
      c.env.DB.prepare(
        `INSERT INTO phieu_thu (id, ngay, khach_hang_id, dau_muc, kieu_qt, loai_tien, lo_ids, so_tien, giam_tru, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, phieu_chi_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        ids[i], String(body.ngay || todayStr()), r.khId, r.dauMuc, r.kieuQt, r.loaiTien, r.loIds, r.soTien,
        r.giamTru, r.tienTe, r.hinhThuc, String(body.ghi_chu || ''), c.get('user').display_name,
        String(body.gio || ''), r.phieuChiId,
      ),
    ),
  );
  return c.json({ success: true, id: ids[0], ids, count: ids.length }, 201);
});

phieuThuRoutes.put('/api/phieu-thu/:id', async (c) => {
  const denied = denyUnlessCanEdit(c);
  if (denied) return denied;
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT id FROM phieu_thu WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Không tìm thấy phiếu thu' }, 404);
  const body = await c.req.json<ReceiptBody>();
  const result = await normalizeReceipts(c.env.DB, body, id);
  if (!result.rows) return c.json({ error: result.error }, 400);
  const [r, ...extra] = result.rows;
  await c.env.DB.prepare(
    `UPDATE phieu_thu SET ngay=?, gio=?, khach_hang_id=?, dau_muc=?, kieu_qt=?, loai_tien=?, lo_ids=?, so_tien=?,
       giam_tru=?, tien_te=?, hinh_thuc=?, ghi_chu=?, phieu_chi_id=? WHERE id=?`,
  )
    .bind(
      String(body.ngay || todayStr()), String(body.gio || ''), r.khId, r.dauMuc, r.kieuQt, r.loaiTien, r.loIds,
      r.soTien, r.giamTru, r.tienTe, r.hinhThuc, String(body.ghi_chu || ''), r.phieuChiId, id,
    )
    .run();
  if (extra.length) {
    await c.env.DB.batch(
      extra.map((x, i) =>
        c.env.DB.prepare(
          `INSERT INTO phieu_thu (id, ngay, khach_hang_id, dau_muc, kieu_qt, loai_tien, lo_ids, so_tien, giam_tru, tien_te, hinh_thuc, ghi_chu, nguoi_nhap, gio, phieu_chi_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          `PT-${Date.now().toString(36)}-${i + 2}`, String(body.ngay || todayStr()), x.khId, x.dauMuc, x.kieuQt, x.loaiTien, x.loIds,
          x.soTien, x.giamTru, x.tienTe, x.hinhThuc, String(body.ghi_chu || ''), c.get('user').display_name, String(body.gio || ''), x.phieuChiId,
        ),
      ),
    );
  }
  return c.json({ success: true, id });
});

phieuThuRoutes.post('/api/phieu-thu/:id/delete', async (c) => {
  const denied = denyUnlessCanEdit(c);
  if (denied) return denied;
  await c.env.DB.prepare('DELETE FROM phieu_thu WHERE id = ?').bind(c.req.param('id')).run();
  return c.json({ success: true });
});
