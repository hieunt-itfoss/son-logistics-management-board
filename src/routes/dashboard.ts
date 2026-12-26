import { Hono } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { kpiCard, panelCard, th } from '../utils/ui';
import { addCcy, computeFundBalance, type CcyMap } from '../utils/finance';
import { loadDauMuc } from '../utils/dau-muc';
import { loadCarrierLedger, loadLedger, payableRemaining, summarizeByCustomer } from '../utils/ledger';
import { addDays, todayStr } from '../utils/dates';

export const dashboardRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

interface CashRow {
  ngay: string;
  dau_muc: string;
  tien_te: string;
  so_tien: number;
}

const TT_LABEL: Record<string, string> = {
  planned: 'Kế hoạch',
  dang_chay: 'Đang chạy',
  hoan_thanh: 'Hoàn thành',
  huy: 'Hủy',
};

dashboardRoutes.get('/', async (c) => {
  const user = c.get('user');
  const perms = c.get('perms');
  const showProfit = perms.canViewLoiNhuan;

  const compactTable = (headers: string, tbodyId: string, colspan: number) =>
    `<div class="overflow-x-auto -mx-1"><table class="htql-table htql-table--compact min-w-full w-full">
      <thead><tr class="border-b border-light-dark">${headers}</tr></thead>
      <tbody id="${tbodyId}"><tr><td colspan="${colspan}" class="py-6 text-center text-bodytext text-sm">Đang tải…</td></tr></tbody>
    </table></div>`;

  const content = `
    <div class="htql-dashboard" style="display:flex;flex-direction:column;gap:24px">

      <div class="htql-dash-grid-5">
        ${kpiCard('Doanh thu hôm nay', '-', {
          id: 'stat-revenue-today',
          tone: 'primary',
          icon: 'solar:wallet-money-bold-duotone',
          hintHtml: 'Thu tiền: <span id="stat-collected-today">-</span>',
        })}
        ${showProfit ? kpiCard('Lợi nhuận tháng', '-', {
          id: 'stat-profit-month',
          tone: 'success',
          icon: 'solar:chart-2-bold-duotone',
          hintHtml: 'Thu − Chi tháng này',
        }) : ''}
        ${kpiCard('Tồn quỹ', '-', {
          id: 'stat-fund',
          tone: 'info',
          icon: 'solar:safe-square-bold-duotone',
          hintHtml: 'Đầu kỳ + Thu − Chi',
        })}
        ${kpiCard('Công nợ thu', '-', {
          id: 'stat-receivable',
          tone: 'warning',
          icon: 'solar:bill-list-bold-duotone',
          href: '/doi-tac',
          hintHtml: 'Quá hạn: <span id="stat-overdue">-</span> KH',
        })}
        ${kpiCard('Chuyến đang chạy', '-', {
          id: 'stat-active-trips',
          tone: 'success',
          icon: 'solar:bus-bold-duotone',
          href: '/chuyen-xe',
        })}
      </div>

      <div class="htql-dash-grid-main-side">
        <div>
          ${panelCard({ title: 'Thu vs Chi - 6 tháng', body: '<div id="chart-thu-chi-month"></div>' })}
        </div>
        <div>
          ${panelCard({ title: 'Chuyến theo trạng thái', body: '<div id="chart-trip-status"></div>' })}
        </div>
      </div>

      <div class="${showProfit ? 'htql-dash-grid-2' : ''}">
        ${showProfit ? `<div>${panelCard({ title: 'Lợi nhuận theo tháng', body: '<div id="chart-profit-month"></div>' })}</div>` : ''}
        <div>
          ${panelCard({ title: 'Doanh thu VT theo tuyến', body: '<div id="chart-revenue-route"></div>' })}
        </div>
      </div>

      <div class="htql-dash-grid-main-side">
        <div>
          ${panelCard({ title: 'Dòng tiền - 30 ngày', body: '<div id="chart-revenue-expenses"></div>' })}
        </div>
        <div>
          ${panelCard({ title: 'Top khách nợ', body: '<div id="chart-top-debtors"></div>' })}
        </div>
      </div>

      <div class="htql-dash-grid-3">
        <div>
          ${panelCard({
            title: 'Chuyến đang chạy',
            body: compactTable(
              th('Mã') + th('Tuyến') + th('Kiện', { align: 'right' }),
              'table-active-trips',
              3,
            ),
          })}
        </div>
        <div>
          ${panelCard({
            title: 'Khách quá hạn',
            body: compactTable(
              th('Khách') + th('Nợ') + th('Ngày', { align: 'right' }),
              'table-overdue',
              3,
            ),
          })}
        </div>
        <div>
          ${panelCard({
            title: 'Vận hành',
            body: `<div class="htql-ops-mini">
              <div class="htql-ops-mini-item"><div class="value text-dark dark:text-white" id="ops-cargo">-</div><div class="label">Phiếu hàng</div></div>
              <div class="htql-ops-mini-item"><div class="value text-warning" id="ops-warehouse">-</div><div class="label">Kiện lưu kho</div></div>
              <div class="htql-ops-mini-item"><div class="value text-error" id="ops-payable-vt">-</div><div class="label">Nợ cty VT</div></div>
              <div class="htql-ops-mini-item"><div class="value text-primary" id="ops-customers">-</div><div class="label">Khách hàng</div></div>
            </div>`,
          })}
        </div>
      </div>

      <div class="htql-dash-grid-2">
        <div>
          ${panelCard({
            title: 'Phiếu thu gần nhất',
            body: compactTable(
              th('Mã') + th('Ngày') + th('Số tiền', { align: 'right' }),
              'table-recent-thu',
              3,
            ),
          })}
        </div>
        <div>
          ${panelCard({
            title: 'Phiếu chi gần nhất',
            body: compactTable(
              th('Mã') + th('Ngày') + th('Số tiền', { align: 'right' }),
              'table-recent-chi',
              3,
            ),
          })}
        </div>
      </div>

    </div>

    <script src="https://cdn.jsdelivr.net/npm/apexcharts"></script>
    <script>
    (async function() {
      function esc(s) {
        return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      }
      function fmtNum(n) { return Number(n||0).toLocaleString('vi-VN'); }
      function fmtCcy(m) {
        if (!m || typeof m !== 'object') return '0';
        var parts = Object.keys(m).filter(function(k){ return m[k]; }).map(function(k){ return fmtNum(m[k])+' '+k; });
        return parts.length ? parts.join(' · ') : '0';
      }
      function byCcy(rows, key) {
        var seen = {};
        rows.forEach(function(r){ Object.keys(r[key] || {}).forEach(function(c){ seen[c] = true; }); });
        return Object.keys(seen).sort().reverse();
      }
      function series(rows, keys) {
        var out = [];
        keys.forEach(function(k) {
          byCcy(rows, k.key).forEach(function(ccy) {
            out.push({ name: (k.name ? k.name + ' ' : '') + ccy, data: rows.map(function(d){ return (d[k.key] || {})[ccy] || 0; }) });
          });
        });
        return out;
      }
      function seriesColors(list) {
        var palette = { 'Thu PLN': '#13DEB9', 'Chi PLN': '#FA896B', 'Thu EUR': '#5D87FF', 'Chi EUR': '#FFAE1F', 'Thu USD': '#49BEFF', 'Chi USD': '#B45309' };
        return list.map(function(s){ return palette[s.name] || '#94A3B8'; });
      }
      function showEmpty(el, msg) {
        if (el) el.innerHTML = '<div class="htql-chart-empty py-12 text-center text-bodytext">'+msg+'</div>';
      }
      function renderChart(el, options) {
        if (!el || typeof ApexCharts === 'undefined') return null;
        try {
          var chart = new ApexCharts(el, options);
          chart.render();
          return chart;
        } catch (err) {
          console.error('Chart error:', err);
          showEmpty(el, 'Không thể hiển thị biểu đồ');
          return null;
        }
      }
      function setText(id, text) {
        var el = document.getElementById(id);
        if (el) el.textContent = text;
      }
      function setHtml(id, html) {
        var el = document.getElementById(id);
        if (el) el.innerHTML = html;
      }

      try {
        var res = await fetch('/api/dashboard/analytics', { credentials: 'same-origin' });
        if (!res.ok) throw new Error('API '+res.status);
        var data = await res.json();
        var s = data.summary;

        setText('stat-revenue-today', fmtCcy(s.revenueTodayVT));
        setText('stat-collected-today', fmtCcy(s.collectedToday));
        if (data.canViewLoiNhuan) {
          setText('stat-profit-month', fmtCcy(s.profitMonth));
          setText('stat-fund', fmtCcy(s.fundBalance));
        }
        setText('stat-receivable', fmtCcy(s.receivable));
        setText('stat-overdue', String(s.overdueCustomers||0));
        setText('stat-active-trips', String(s.activeTrips||0));

        setText('ops-cargo', fmtNum(s.cargoBatches));
        setText('ops-warehouse', fmtNum(s.warehouseItems));
        if (data.canViewLoiNhuan) setText('ops-payable-vt', fmtCcy(s.payableVT));
        setText('ops-customers', fmtNum(s.customers));

        var activeTrips = data.activeTrips || [];
        if (activeTrips.length === 0) {
          setHtml('table-active-trips', '<tr><td colspan="3" class="py-6 text-center text-bodytext text-sm">Không có chuyến đang chạy</td></tr>');
        } else {
          setHtml('table-active-trips', activeTrips.map(function(t) {
            return '<tr><td><a href="/chuyen-xe/'+esc(t.id)+'" class="text-primary font-mono text-xs hover:underline">'+esc(t.id)+'</a></td>'+
              '<td class="truncate max-w-[140px]">'+esc(t.tuyen_ten)+'</td>'+
              '<td class="text-right tabular-nums">'+fmtNum(t.total_kien)+'</td></tr>';
          }).join(''));
        }

        var overdue = data.overdueCustomers || [];
        if (overdue.length === 0) {
          setHtml('table-overdue', '<tr><td colspan="3" class="py-6 text-center text-bodytext text-sm">Không có khách quá hạn</td></tr>');
        } else {
          setHtml('table-overdue', overdue.map(function(k) {
            return '<tr><td class="truncate max-w-[120px]"><a href="/doi-tac/khach-hang/'+esc(k.id)+'" class="text-primary hover:underline">'+esc(k.ten)+'</a></td>'+
              '<td class="text-error text-xs font-medium">'+fmtCcy(k.con_no)+'</td>'+
              '<td class="text-right text-error text-xs font-semibold">'+k.qua_han+'d</td></tr>';
          }).join(''));
        }

        var recentThu = data.recentThu || [];
        setHtml('table-recent-thu', recentThu.length ? recentThu.map(function(r) {
          return '<tr><td class="font-mono text-xs text-bodytext">'+esc(r.id)+'</td><td class="text-xs">'+esc(r.ngay)+'</td>'+
            '<td class="text-right text-success text-xs font-medium tabular-nums">+'+fmtNum(r.so_tien)+' '+esc(r.tien_te)+'</td></tr>';
        }).join('') : '<tr><td colspan="3" class="py-6 text-center text-bodytext text-sm">Chưa có phiếu thu</td></tr>');

        var recentChi = data.recentChi || [];
        setHtml('table-recent-chi', recentChi.length ? recentChi.map(function(r) {
          return '<tr><td class="font-mono text-xs text-bodytext">'+esc(r.id)+'</td><td class="text-xs truncate max-w-[100px]" title="'+esc(r.dau_muc)+'">'+esc(r.ngay)+'</td>'+
            '<td class="text-right text-error text-xs font-medium tabular-nums">−'+fmtNum(r.so_tien)+' '+esc(r.tien_te)+'</td></tr>';
        }).join('') : '<tr><td colspan="3" class="py-6 text-center text-bodytext text-sm">Chưa có phiếu chi</td></tr>');

        var chartH = { main: 260, side: 240 };
        var chartOpts = { chart: { toolbar: { show: false }, fontFamily: 'inherit' }, dataLabels: { enabled: false } };

        var tcm = data.thuChiByMonth || [];
        var tcmEl = document.getElementById('chart-thu-chi-month');
        if (!tcm.length) showEmpty(tcmEl, 'Chưa có phiếu thu/chi');
        else renderChart(tcmEl, Object.assign({}, chartOpts, {
          chart: { type: 'bar', height: chartH.main, toolbar: { show: false }, fontFamily: 'inherit', stacked: false },
          series: series(tcm, [{ name: 'Thu', key: 'thu' }, { name: 'Chi', key: 'chi' }]),
          xaxis: { categories: tcm.map(function(d){ return d.month; }) },
          colors: seriesColors(series(tcm, [{ name: 'Thu', key: 'thu' }, { name: 'Chi', key: 'chi' }])),
          plotOptions: { bar: { borderRadius: 4, columnWidth: '55%' } },
          yaxis: { labels: { formatter: function(v){ return fmtNum(v); } } }
        }));

        var pm = data.canViewLoiNhuan ? (data.profitByMonth || []) : [];
        var pmEl = document.getElementById('chart-profit-month');
        if (!pmEl) { /* hidden for role */ }
        else if (!pm.length) showEmpty(pmEl, 'Chưa có dữ liệu lợi nhuận');
        else renderChart(pmEl, Object.assign({}, chartOpts, {
          chart: { type: 'bar', height: chartH.side, toolbar: { show: false }, fontFamily: 'inherit' },
          series: series(pm, [{ name: 'Lợi nhuận', key: 'profit' }]),
          xaxis: { categories: pm.map(function(d){ return d.month; }) },
          colors: ['#5D87FF', '#FFAE1F', '#13DEB9'],
          plotOptions: { bar: { borderRadius: 4, columnWidth: '50%' } },
          yaxis: { labels: { formatter: function(v){ return fmtNum(v); } } }
        }));

        var rev = data.revenueVsExpenses || [];
        var revEl = document.getElementById('chart-revenue-expenses');
        if (!rev.length) showEmpty(revEl, 'Chưa có phiếu trong 30 ngày');
        else renderChart(revEl, Object.assign({}, chartOpts, {
          chart: { type: 'area', height: chartH.main, toolbar: { show: false }, fontFamily: 'inherit' },
          series: series(rev, [{ name: 'Thu', key: 'revenue' }, { name: 'Chi', key: 'expenses' }]),
          xaxis: { categories: rev.map(function(d){ return d.date; }) },
          colors: seriesColors(series(rev, [{ name: 'Thu', key: 'revenue' }, { name: 'Chi', key: 'expenses' }])),
          stroke: { width: 2, curve: 'smooth' },
          fill: { type: 'gradient', opacity: 0.15 },
          yaxis: { labels: { formatter: function(v){ return fmtNum(v); } } }
        }));

        var routes = data.revenueByRoute || [];
        var routeEl = document.getElementById('chart-revenue-route');
        if (!routes.length) showEmpty(routeEl, 'Chưa có doanh thu theo tuyến tháng này');
        else renderChart(routeEl, Object.assign({}, chartOpts, {
          chart: { type: 'bar', height: chartH.side, toolbar: { show: false }, fontFamily: 'inherit' },
          series: series(routes, [{ name: 'Doanh thu VT', key: 'revenue' }]),
          xaxis: { categories: routes.map(function(d){ return d.tuyen; }), labels: { rotate: -25 } },
          colors: ['#5D87FF', '#FFAE1F', '#13DEB9'],
          plotOptions: { bar: { borderRadius: 4, horizontal: true } }
        }));

        var ts = data.tripStatus || [];
        var tsEl = document.getElementById('chart-trip-status');
        if (!ts.length) showEmpty(tsEl, 'Chưa có chuyến');
        else renderChart(tsEl, Object.assign({}, chartOpts, {
          chart: { type: 'donut', height: chartH.side, fontFamily: 'inherit' },
          series: ts.map(function(d){ return d.count; }),
          labels: ts.map(function(d){ return d.label; }),
          legend: { position: 'bottom' },
          colors: ['#5D87FF', '#13DEB9', '#FFAE1F', '#FA896B']
        }));

        var debtors = data.topDebtors || [];
        var debtEl = document.getElementById('chart-top-debtors');
        if (!debtors.length) showEmpty(debtEl, 'Không có công nợ');
        else renderChart(debtEl, Object.assign({}, chartOpts, {
          chart: { type: 'bar', height: chartH.side, toolbar: { show: false }, fontFamily: 'inherit' },
          series: series(debtors, [{ name: 'Còn nợ', key: 'con_no' }]),
          xaxis: { categories: debtors.map(function(d){ return d.ten; }) },
          colors: ['#FFAE1F', '#5D87FF', '#13DEB9'],
          plotOptions: { bar: { borderRadius: 4, horizontal: true } }
        }));

      } catch (e) {
        console.error('Dashboard load failed:', e);
        ['chart-thu-chi-month','chart-profit-month','chart-revenue-expenses','chart-revenue-route',
         'chart-trip-status','chart-top-debtors'].forEach(function(id) {
          showEmpty(document.getElementById(id), 'Không tải được dữ liệu');
        });
      }
    })();
    </script>
  `;

  return c.html(layout('Trang chủ', content, user, 'dashboard'));
});

dashboardRoutes.get('/dashboard', async (c) => c.redirect('/'));

dashboardRoutes.get('/api/dashboard/analytics', async (c) => {
  const perms = c.get('perms');
  const db = c.env.DB;

  const [
    customers,
    activeTripsCount,
    cargoBatches,
    warehouseItems,
    ledger,
    carrier,
    fund,
    dauMuc,
    collectedToday,
    thuRows,
    chiRows,
    tripsByStatus,
    activeTrips,
    recentThu,
    recentChi,
  ] = await Promise.all([
    db.prepare('SELECT COUNT(*) as c FROM khach_hang').first<{ c: number }>(),
    db.prepare("SELECT COUNT(*) as c FROM chuyen_xe WHERE trang_thai = 'dang_chay'").first<{ c: number }>(),
    db.prepare("SELECT COUNT(*) as c FROM lo_hang WHERE loai_phieu <> 'tien'").first<{ c: number }>(),
    db.prepare('SELECT COALESCE(SUM(so_kien - da_tra_hang), 0) as c FROM lo_hang WHERE so_kien > da_tra_hang').first<{ c: number }>(),
    loadLedger(db),
    loadCarrierLedger(db),
    computeFundBalance(db),
    loadDauMuc(db),
    db.prepare(
      `SELECT tien_te, COALESCE(SUM(so_tien), 0) as total FROM phieu_thu
       WHERE date(ngay) = date('now') GROUP BY tien_te`,
    ).all<{ tien_te: string; total: number }>(),
    db.prepare(
      `SELECT ngay, dau_muc, tien_te, so_tien FROM phieu_thu WHERE ngay >= date('now', 'start of month', '-5 months')`,
    ).all<CashRow>(),
    db.prepare(
      `SELECT ngay, dau_muc, tien_te, so_tien FROM phieu_chi WHERE ngay >= date('now', 'start of month', '-5 months')`,
    ).all<CashRow>(),
    db.prepare(
      `SELECT trang_thai, COUNT(*) as count FROM chuyen_xe GROUP BY trang_thai`,
    ).all<{ trang_thai: string; count: number }>(),
    db.prepare(
      `SELECT cx.id, cx.ngay_di, t.ten as tuyen_ten, x.so_xe, nv.ten as tai_xe_ten,
              COALESCE(SUM(lh.so_kien), 0) as total_kien
       FROM chuyen_xe cx
       JOIN tuyen t ON cx.tuyen_id = t.id
       JOIN xe x ON cx.xe_id = x.id
       LEFT JOIN nhan_vien nv ON cx.tai_xe_id = nv.id
       LEFT JOIN lo_hang lh ON lh.chuyen_xe_id = cx.id
       WHERE cx.trang_thai = 'dang_chay'
       GROUP BY cx.id ORDER BY cx.ngay_di DESC LIMIT 10`,
    ).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT pt.id, pt.ngay, pt.so_tien, pt.tien_te, kh.ten as khach_ten
       FROM phieu_thu pt LEFT JOIN khach_hang kh ON pt.khach_hang_id = kh.id
       ORDER BY pt.ngay DESC, pt.gio DESC LIMIT 8`,
    ).all<Record<string, unknown>>(),
    db.prepare(
      `SELECT id, ngay, dau_muc, so_tien, tien_te FROM phieu_chi
       ORDER BY ngay DESC, gio DESC LIMIT 8`,
    ).all<Record<string, unknown>>(),
  ]);

  const today = todayStr();
  const thisMonth = today.slice(0, 7);
  const monthAgo = addDays(today, -30);
  const excluded = new Set(dauMuc.filter((d) => d.ngoaiLN).map((d) => d.ten));

  const bucket = (target: Map<string, CcyMap>, key: string, tte: string, amount: number) => {
    const m = target.get(key) || {};
    addCcy(m, tte || 'PLN', amount);
    target.set(key, m);
  };
  const thuMonth = new Map<string, CcyMap>();
  const chiMonth = new Map<string, CcyMap>();
  const profit = new Map<string, CcyMap>();
  const thuDay = new Map<string, CcyMap>();
  const chiDay = new Map<string, CcyMap>();
  const collect = (rows: CashRow[], months: Map<string, CcyMap>, days: Map<string, CcyMap>, sign: number) => {
    for (const r of rows) {
      const month = r.ngay.slice(0, 7);
      bucket(months, month, r.tien_te, r.so_tien);
      if (r.ngay >= monthAgo) bucket(days, r.ngay.slice(0, 10), r.tien_te, r.so_tien);
      if (!excluded.has(r.dau_muc)) bucket(profit, month, r.tien_te, sign * r.so_tien);
    }
  };
  collect(thuRows.results, thuMonth, thuDay, 1);
  collect(chiRows.results, chiMonth, chiDay, -1);

  const months = [...new Set([...thuMonth.keys(), ...chiMonth.keys()])].sort();
  const thuChiByMonth = months.map((month) => ({ month, thu: thuMonth.get(month) || {}, chi: chiMonth.get(month) || {} }));
  const profitByMonth = months.map((month) => ({ month, profit: profit.get(month) || {} }));
  const revenueVsExpenses = [...new Set([...thuDay.keys(), ...chiDay.keys()])]
    .sort()
    .map((date) => ({ date, revenue: thuDay.get(date) || {}, expenses: chiDay.get(date) || {} }));

  const revenueToday: CcyMap = {};
  const routes = new Map<string, CcyMap>();
  for (const l of ledger.lots) {
    if (l.ngay === today) addCcy(revenueToday, l.tteVT, l.vt);
    if (l.ngay.startsWith(thisMonth) && l.tuyenId) bucket(routes, l.tuyenTen, l.tteVT, l.vt);
  }
  const revenueByRoute = [...routes]
    .map(([tuyen, revenue]) => ({ tuyen, revenue }))
    .sort((a, b) => (b.revenue.PLN || 0) - (a.revenue.PLN || 0) || (b.revenue.EUR || 0) - (a.revenue.EUR || 0))
    .slice(0, 8);

  const toMap = (rows: { tien_te: string; total: number }[]): CcyMap => {
    const m: CcyMap = {};
    for (const r of rows) addCcy(m, r.tien_te || 'PLN', r.total);
    return m;
  };

  const fundBalance: CcyMap = {};
  for (const [tte, b] of Object.entries(fund.byCcy)) fundBalance[tte] = b.balance;

  const names = new Map(ledger.lots.map((l) => [l.khId, l.khTen]));
  const receivable: CcyMap = {};
  const debtors: { id: string; ten: string; con_no: CcyMap; qua_han: number }[] = [];
  for (const [id, sum] of summarizeByCustomer(ledger)) {
    const owed = Object.entries(sum.net).filter(([, v]) => v > 0.005);
    if (!owed.length) continue;
    for (const [tte, v] of owed) addCcy(receivable, tte, v);
    debtors.push({ id, ten: names.get(id) || id, con_no: Object.fromEntries(owed), qua_han: sum.maxOverdue });
  }
  debtors.sort((a, b) => (b.con_no.PLN || 0) - (a.con_no.PLN || 0) || (b.con_no.EUR || 0) - (a.con_no.EUR || 0));
  const overdue = debtors.filter((d) => d.qua_han > 0);

  const payableVT: CcyMap = {};
  for (const p of carrier.items) addCcy(payableVT, p.tte, payableRemaining(p));

  const tripStatus = tripsByStatus.results.map((r) => ({
    status: r.trang_thai,
    label: TT_LABEL[r.trang_thai] || r.trang_thai,
    count: r.count,
  }));

  return c.json({
    canViewLoiNhuan: perms.canViewLoiNhuan,
    summary: {
      customers: customers?.c ?? 0,
      activeTrips: activeTripsCount?.c ?? 0,
      cargoBatches: cargoBatches?.c ?? 0,
      warehouseItems: warehouseItems?.c ?? 0,
      revenueTodayVT: revenueToday,
      collectedToday: toMap(collectedToday.results),
      profitMonth: perms.canViewLoiNhuan ? profit.get(thisMonth) || {} : {},
      fundBalance: perms.canViewLoiNhuan ? fundBalance : {},
      receivable,
      overdueCustomers: overdue.length,
      payableVT: perms.canViewLoiNhuan ? payableVT : {},
    },
    thuChiByMonth,
    profitByMonth: perms.canViewLoiNhuan ? profitByMonth : [],
    revenueVsExpenses,
    revenueByRoute,
    tripStatus,
    activeTrips: activeTrips.results,
    overdueCustomers: overdue.slice(0, 8),
    recentThu: recentThu.results,
    recentChi: recentChi.results,
    topDebtors: debtors.slice(0, 8),
  });
});
