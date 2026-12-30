/** Báo cáo: activity, cash, revenue, profit and debt for a period, with drill-down and Excel. */
import { Hono } from 'hono';
import type { Context } from 'hono';
import * as XLSX from 'xlsx';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { card, pageHeader } from '../utils/ui';
import { computeRange, rangeBar, rangeFor, type DateRange, type Preset } from '../utils/date-range';
import { addCcy, fmtNum, type CcyMap } from '../utils/finance';
import { ccyLines, esc, makeLinks, type Links } from '../utils/html';
import { fmtDay, todayStr } from '../utils/dates';
import { lotTable, payableTable, slipTable, type SlipView } from '../utils/history';
import {
  buildReport,
  profitRows,
  sumByDauMuc,
  sumCcy,
  type Metric,
  type ProfitRow,
  type Report,
} from '../utils/report';
import type { LedgerLot, Payable } from '../utils/ledger';

export const baoCaoRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Ctx = Context<{ Bindings: Env; Variables: AppVariables }>;

const METRIC_LABEL: Record<Metric, string> = {
  thu: 'Thu',
  chi: 'Chi',
  dt: 'Doanh thu (phải thu trên phiếu)',
  cp: 'Chi phí dự kiến',
  noVT: 'Khách còn nợ vận tải',
  noTH: 'Khách còn nợ tiền hàng',
  noTra: 'Còn phải trả công ty vận tải',
};

const isMetric = (m: string): m is Metric => m in METRIC_LABEL;
/** Costs and net figures are the profit numbers only Admin and Kế toán trưởng may see. */
const PROFIT_METRICS: Metric[] = ['cp'];

function rangeQuery(range: DateRange): string {
  const p = new URLSearchParams({ range: range.preset });
  if (range.preset === 'custom') {
    p.set('from', range.from);
    p.set('to', range.to);
  }
  return p.toString();
}

/** Each currency of a cell is its own link to the slips behind it. */
function cell(values: CcyMap | undefined, metric: Metric, dauMuc: string, range: DateRange): string {
  const parts = Object.entries(values || {}).filter(([, v]) => Math.abs(v) > 0.005);
  if (!parts.length) return '0';
  return parts
    .map(([tte, v]) => numLink(v, tte, metric, dauMuc, range))
    .join('<br>');
}

function numLink(value: number, tte: string, metric: Metric, dauMuc: string, range: DateRange): string {
  const p = new URLSearchParams({ m: metric, tte });
  if (dauMuc) p.set('dm', dauMuc);
  return `<a class="htql-link" href="/bao-cao/chi-tiet?${esc(`${p.toString()}&${rangeQuery(range)}`)}">${fmtNum(value)}&nbsp;<span class="htql-ccy">${esc(tte)}</span></a>`;
}

function table(name: string, head: string[], rows: string[], totals: string): string {
  const th = head.map((h) => `<th${h.startsWith('#') ? ' class="htql-num"' : ''}>${h.replace(/^#/, '')}</th>`).join('');
  return `<div class="overflow-x-auto"><table class="htql-table min-w-full w-full text-sm" data-table="${name}">
    <thead><tr>${th}</tr></thead>
    <tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="htql-dt-empty">Không có dữ liệu trong kỳ</td></tr>`}${rows.length ? totals : ''}</tbody>
  </table></div>`;
}

const sortedKeys = (...maps: Map<string, CcyMap>[]) =>
  [...new Set(maps.flatMap((m) => [...m.keys()]))].sort((a, b) => a.localeCompare(b, 'vi'));

function activitySection(report: Report, range: DateRange): string {
  let trips = 0;
  let kien = 0;
  const rows = report.routes.map((r) => {
    const soKien = r.trips.reduce((s, t) => s + t.soKien, 0);
    trips += r.trips.length;
    kien += soKien;
    const href = `/bao-cao/chuyen?${new URLSearchParams({ tuyen: r.id }).toString()}&${rangeQuery(range)}`;
    return `<tr><td>${esc(r.ten)}</td><td class="htql-num"><a class="htql-link" href="${esc(href)}">${r.trips.length}</a></td><td class="htql-num"><a class="htql-link" href="${esc(href)}">${fmtNum(soKien)}</a></td></tr>`;
  });
  return card({
    id: 'hoat-dong',
    title: 'Hoạt động (chuyến, kiện theo tuyến)',
    class: 'mb-3',
    body: table('bao-cao-tuyen', ['Tuyến', '#Chuyến', '#Kiện'], rows, `<tr class="htql-dt-totals font-semibold"><td>Tổng</td><td class="htql-num">${trips}</td><td class="htql-num">${fmtNum(kien)}</td></tr>`),
  });
}

function cashSection(report: Report, range: DateRange): string {
  const thu = sumByDauMuc(report.entries, 'thu');
  const chi = sumByDauMuc(report.entries, 'chi');
  const rows = sortedKeys(thu, chi).map(
    (dm) => `<tr><td>${esc(dm)}</td><td class="htql-num">${cell(thu.get(dm), 'thu', dm, range)}</td><td class="htql-num">${cell(chi.get(dm), 'chi', dm, range)}</td></tr>`,
  );
  const totals = `<tr class="htql-dt-totals font-semibold"><td>Tổng</td><td class="htql-num">${cell(sumCcy(report.entries, 'thu'), 'thu', '', range)}</td><td class="htql-num">${cell(sumCcy(report.entries, 'chi'), 'chi', '', range)}</td></tr>`;
  return card({ id: 'thu-chi', title: 'Thu chi', class: 'mb-3', body: table('bao-cao-thu-chi', ['Đầu mục', '#Thu', '#Chi'], rows, totals) });
}

function revenueSection(report: Report, range: DateRange): string {
  const dt = sumByDauMuc(report.entries, 'dt');
  const rows = sortedKeys(dt).map((dm) => `<tr><td>${esc(dm)}</td><td class="htql-num">${cell(dt.get(dm), 'dt', dm, range)}</td></tr>`);
  const totals = `<tr class="htql-dt-totals font-semibold"><td>Tổng</td><td class="htql-num">${cell(sumCcy(report.entries, 'dt'), 'dt', '', range)}</td></tr>`;
  return card({ id: 'doanh-thu', title: 'Doanh thu (phải thu trên phiếu, đã trừ bớt)', class: 'mb-3', body: table('bao-cao-doanh-thu', ['Đầu mục', '#Doanh thu'], rows, totals) });
}

function profitTotals(rows: ProfitRow[]): ProfitRow[] {
  const byTte = new Map<string, ProfitRow>();
  for (const r of rows) {
    const t = byTte.get(r.tte) || { dauMuc: 'Tổng', tte: r.tte, dt: 0, cp: 0, thu: 0, chi: 0 };
    t.dt += r.dt;
    t.cp += r.cp;
    t.thu += r.thu;
    t.chi += r.chi;
    byTte.set(r.tte, t);
  }
  return [...byTte.values()].sort((a, b) => a.tte.localeCompare(b.tte));
}

const net = (v: number, tte: string) =>
  `<span class="font-semibold ${v < 0 ? 'text-error' : 'text-success'}">${fmtNum(v)}&nbsp;<span class="htql-ccy">${esc(tte)}</span></span>`;

function profitSection(report: Report, range: DateRange): string {
  const data = profitRows(report);
  const link = (v: number, r: ProfitRow, m: Metric) => (v ? numLink(v, r.tte, m, r.dauMuc, range) : '0');
  const rows = data.map(
    (r) => `<tr><td>${esc(r.dauMuc)}</td><td>${esc(r.tte)}</td>
      <td class="htql-num">${link(r.dt, r, 'dt')}</td><td class="htql-num">${link(r.cp, r, 'cp')}</td><td class="htql-num">${net(r.dt - r.cp, r.tte)}</td>
      <td class="htql-num">${link(r.thu, r, 'thu')}</td><td class="htql-num">${link(r.chi, r, 'chi')}</td><td class="htql-num">${net(r.thu - r.chi, r.tte)}</td></tr>`,
  );
  const totals = profitTotals(data)
    .map(
      (t) => `<tr class="htql-dt-totals font-semibold"><td>Tổng</td><td>${esc(t.tte)}</td><td class="htql-num">${fmtNum(t.dt)}</td><td class="htql-num">${fmtNum(t.cp)}</td><td class="htql-num">${net(t.dt - t.cp, t.tte)}</td><td class="htql-num">${fmtNum(t.thu)}</td><td class="htql-num">${fmtNum(t.chi)}</td><td class="htql-num">${net(t.thu - t.chi, t.tte)}</td></tr>`,
    )
    .join('');
  return card({
    id: 'loi-nhuan',
    title: 'Lợi nhuận vận tải và tiền hàng',
    subtitle: 'Dự kiến = phải thu trên phiếu − chi phí (giá chuyến, giá gốc, phiếu chi khác). Thực tế = thực thu − thực chi. Không tính số dư đầu kỳ và đổi tiền.',
    class: 'mb-3',
    body: table('bao-cao-loi-nhuan', ['Đầu mục', 'Tiền', '#Phải thu', '#Chi phí', '#LN dự kiến', '#Thực thu', '#Thực chi', '#LN thực tế'], rows, totals),
  });
}

function debtSection(report: Report, range: DateRange, canCost: boolean): string {
  const vt = sumByDauMuc(report.entries, 'noVT');
  const th = sumByDauMuc(report.entries, 'noTH');
  const tra = sumByDauMuc(canCost ? report.entries : [], 'noTra');
  const payableCell = (values: CcyMap | undefined, dm: string) => (canCost ? `<td class="htql-num">${cell(values, 'noTra', dm, range)}</td>` : '');
  const rows = sortedKeys(vt, th, tra).map(
    (dm) => `<tr><td>${esc(dm)}</td><td class="htql-num">${cell(vt.get(dm), 'noVT', dm, range)}</td><td class="htql-num">${cell(th.get(dm), 'noTH', dm, range)}</td>${payableCell(tra.get(dm), dm)}</tr>`,
  );
  const totals = `<tr class="htql-dt-totals font-semibold"><td>Tổng</td><td class="htql-num text-error">${cell(sumCcy(report.entries, 'noVT'), 'noVT', '', range)}</td><td class="htql-num text-error">${cell(sumCcy(report.entries, 'noTH'), 'noTH', '', range)}</td>${payableCell(sumCcy(report.entries, 'noTra'), '')}</tr>`;
  const advances = Object.keys(report.advances).length
    ? `<p class="htql-sub mt-2">Khách đã ứng ${ccyLines(report.advances, ', ')} chưa trừ vào phiếu nào (chưa trừ ở bảng trên).</p>`
    : '';
  return card({
    id: 'cong-no',
    title: 'Tổng nợ theo đầu mục vận tải (đến hôm nay)',
    class: 'mb-3',
    body: `${table('bao-cao-cong-no', ['Đầu mục', '#Khách nợ vận tải', '#Khách nợ tiền hàng', ...(canCost ? ['#Phải trả cty VT'] : [])], rows, totals)}${advances}`,
  });
}

baoCaoRoutes.get('/', async (c) => {
  const user = c.get('user');
  const showProfit = c.get('perms').canViewLoiNhuan;
  const range = await rangeFor(c, 'bao-cao', '30d');
  const report = await buildReport(c.env.DB, range);

  const anchors = [
    ['hoat-dong', 'Hoạt động'],
    ['thu-chi', 'Thu chi'],
    ['doanh-thu', 'Doanh thu'],
    ...(showProfit ? [['loi-nhuan', 'Lợi nhuận']] : []),
    ['cong-no', 'Công nợ'],
  ];

  const content = `${pageHeader('Báo cáo', {
    subtitle: `Kỳ: ${esc(range.label)} · bấm vào số để xem phiếu`,
    actions: `<button type="button" onclick="window.print()" class="btn-outline border-bordergray text-link dark:text-darklink text-sm print:hidden">In</button>
      <a href="/bao-cao/excel?${esc(rangeQuery(range))}" class="btn text-sm print:hidden">Xuất Excel</a>`,
  })}
    ${rangeBar(c.req.url, range)}
    <div class="htql-pills mb-2 print:hidden">${anchors.map(([id, label]) => `<a class="htql-pill" href="#${id}">${label}</a>`).join('')}</div>
    ${activitySection(report, range)}
    ${cashSection(report, range)}
    ${revenueSection(report, range)}
    ${showProfit ? profitSection(report, range) : ''}
    ${debtSection(report, range, c.get('perms').canViewCost)}`;

  return c.html(layout('Báo cáo', content, user, 'bao-cao', { fluid: true }));
});

function queryRange(c: Ctx): DateRange {
  const preset = c.req.query('range') || '30d';
  const known = ['7d', '30d', '3m', '1y', 'all', 'custom'].includes(preset) ? (preset as Preset) : '30d';
  return computeRange(known, c.req.query('from') || '', c.req.query('to') || '');
}

function drillPage(c: Ctx, title: string, subtitle: string, body: string) {
  const content = `${pageHeader(esc(title), {
    subtitle,
    actions: `<a href="/bao-cao" class="btn-outline border-bordergray text-link dark:text-darklink text-sm print:hidden">← Báo cáo</a>
      <button type="button" onclick="window.print()" class="btn-outline border-bordergray text-link dark:text-darklink text-sm print:hidden">In</button>`,
  })}${body}`;
  return c.html(layout('Báo cáo', content, c.get('user'), 'bao-cao', { fluid: true }));
}

function recordTables(report: Report, refs: { kind: string; ref: string }[], links: Links): string {
  const lots: LedgerLot[] = [];
  const slips: SlipView[] = [];
  const payables: Payable[] = [];
  const seen = new Set<string>();
  for (const e of refs) {
    const key = `${e.kind}/${e.ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (e.kind === 'lot') {
      const l = report.lots.get(e.ref);
      if (l) lots.push(l);
    } else if (e.kind === 'slip') {
      const s = report.slips.get(e.ref);
      if (s) slips.push(s);
    } else {
      const p = report.payables.get(e.ref);
      if (p) payables.push(p);
    }
  }
  return [
    lots.length ? lotTable(lots, links) : '',
    payables.length ? payableTable(payables, links, report.ctyNames) : '',
    slips.length ? slipTable(slips, links) : '',
  ].join('');
}

baoCaoRoutes.get('/chi-tiet', async (c) => {
  const metric = c.req.query('m') || '';
  const dauMuc = c.req.query('dm') || '';
  const tte = c.req.query('tte') || 'PLN';
  if (!isMetric(metric)) return c.redirect('/bao-cao');
  if (PROFIT_METRICS.includes(metric) && !c.get('perms').canViewLoiNhuan) return c.redirect('/bao-cao');
  if (metric === 'noTra' && !c.get('perms').canViewCost) return c.redirect('/bao-cao');

  const range = queryRange(c);
  const report = await buildReport(c.env.DB, range);
  const rows = report.entries.filter((e) => e.metric === metric && e.tte === tte && (!dauMuc || e.dauMuc === dauMuc));
  const total = rows.reduce((s, e) => s + e.amount, 0);
  const current = metric === 'noVT' || metric === 'noTH' || metric === 'noTra';

  return drillPage(
    c,
    `${METRIC_LABEL[metric]}${dauMuc ? ` · ${dauMuc}` : ''}`,
    `${current ? 'Đến hôm nay' : `Kỳ: ${esc(range.label)}`} · Tổng <b>${fmtNum(total)} ${esc(tte)}</b> từ ${rows.length} dòng`,
    recordTables(report, rows, makeLinks(c.get('user').role)) || '<p class="text-bodytext">Không có phiếu.</p>',
  );
});

baoCaoRoutes.get('/chuyen', async (c) => {
  const tuyen = c.req.query('tuyen') || '';
  const range = queryRange(c);
  const report = await buildReport(c.env.DB, range);
  const route = report.routes.find((r) => r.id === tuyen);
  const links = makeLinks(c.get('user').role);
  const rows = [...(route?.trips || [])]
    .sort((a, b) => b.ngay.localeCompare(a.ngay))
    .map(
      (t) => `<tr><td data-sort="${t.ngay}">${fmtDay(t.ngay)}</td><td><a class="htql-link font-mono text-xs" href="/chuyen-xe/${encodeURIComponent(t.id)}">${esc(t.id)}</a></td><td>${esc(t.soXe)}<div class="htql-sub">${esc(t.bienSo)}</div></td><td class="htql-num">${t.soKien}</td></tr>`,
    );
  const ids = new Set((route?.trips || []).map((t) => t.id));
  const lots = [...report.lots.values()].filter((l) => ids.has(l.tripId));
  return drillPage(
    c,
    `Chuyến · ${route?.ten || 'Tuyến'}`,
    `Kỳ: ${esc(range.label)} · ${rows.length} chuyến, ${lots.reduce((s, l) => s + l.soKien, 0)} kiện`,
    `${card({ class: 'mb-3', body: table('bao-cao-chuyen', ['Ngày', 'Chuyến', 'Số xe / Biển số', '#Kiện'], rows, '') })}${lotTable(lots, links, 'Phiếu trên các chuyến')}`,
  );
});

// ── Excel export ────────────────────────────────────────────────

function ccyRows(maps: [string, Map<string, CcyMap>][]): (string | number)[][] {
  const keys = sortedKeys(...maps.map(([, m]) => m));
  const rows: (string | number)[][] = [['Đầu mục', 'Tiền tệ', ...maps.map(([label]) => label)]];
  for (const dm of keys) {
    const ccys = new Set(maps.flatMap(([, m]) => Object.keys(m.get(dm) || {})));
    for (const tte of [...ccys].sort()) rows.push([dm, tte, ...maps.map(([, m]) => m.get(dm)?.[tte] || 0)]);
  }
  const totals: CcyMap[] = maps.map(([, m]) => {
    const t: CcyMap = {};
    for (const v of m.values()) for (const [tte, n] of Object.entries(v)) addCcy(t, tte, n);
    return t;
  });
  for (const tte of [...new Set(totals.flatMap((t) => Object.keys(t)))].sort()) rows.push(['Tổng', tte, ...totals.map((t) => t[tte] || 0)]);
  return rows;
}

baoCaoRoutes.get('/excel', async (c) => {
  const range = queryRange(c);
  const report = await buildReport(c.env.DB, range);
  const wb = XLSX.utils.book_new();
  const sheet = (name: string, rows: (string | number)[][]) =>
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[`Kỳ: ${range.label}`], ...rows]), name);

  sheet('Hoạt động', [
    ['Tuyến', 'Chuyến', 'Kiện'],
    ...report.routes.map((r) => [r.ten, r.trips.length, r.trips.reduce((s, t) => s + t.soKien, 0)]),
  ]);
  sheet('Thu chi', ccyRows([['Thu', sumByDauMuc(report.entries, 'thu')], ['Chi', sumByDauMuc(report.entries, 'chi')]]));
  sheet('Doanh thu', ccyRows([['Doanh thu', sumByDauMuc(report.entries, 'dt')]]));
  if (c.get('perms').canViewLoiNhuan) {
    const data = profitRows(report);
    sheet('Lợi nhuận', [
      ['Đầu mục', 'Tiền tệ', 'Phải thu', 'Chi phí', 'LN dự kiến', 'Thực thu', 'Thực chi', 'LN thực tế'],
      ...[...data, ...profitTotals(data)].map((r) => [r.dauMuc, r.tte, r.dt, r.cp, r.dt - r.cp, r.thu, r.chi, r.thu - r.chi]),
    ]);
  }
  sheet('Công nợ', ccyRows([
    ['Khách nợ vận tải', sumByDauMuc(report.entries, 'noVT')],
    ['Khách nợ tiền hàng', sumByDauMuc(report.entries, 'noTH')],
    ...(c.get('perms').canViewCost ? [['Phải trả cty VT', sumByDauMuc(report.entries, 'noTra')] as [string, Map<string, CcyMap>]] : []),
  ]));

  const buffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Response(buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="bao_cao_${todayStr()}.xlsx"`,
    },
  });
});
