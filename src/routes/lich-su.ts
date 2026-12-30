/** History pages for a vehicle, a đầu mục and "every slip with this amount". */
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Env, AppVariables } from '../types';
import { layout } from '../utils/layout';
import { inRange, rangeFor } from '../utils/date-range';
import { ccyLines, esc, makeLinks } from '../utils/html';
import { historyView, loadSlips, lotTable, payableTable, slipTable, type Stat } from '../utils/history';
import { addCcy, fmtNum, type CcyMap } from '../utils/finance';
import { loadCarrierLedger, loadLedger, payableRemaining, remainingByCcy, type LedgerLot, type Payable } from '../utils/ledger';
import { DAU_MUC_TIEN_HANG } from '../utils/dau-muc';

export const lichSuRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

type Ctx = Context<{ Bindings: Env; Variables: AppVariables }>;

async function carrierNames(db: D1Database): Promise<Map<string, string>> {
  const { results } = await db.prepare('SELECT id, ten FROM cty_van_tai').all<{ id: string; ten: string }>();
  return new Map(results.map((r) => [r.id, r.ten]));
}

function totals(lots: LedgerLot[], items: Payable[]) {
  const due: CcyMap = {};
  const rest: CcyMap = {};
  const owe: CcyMap = {};
  let soKien = 0;
  for (const l of lots) {
    soKien += l.soKien;
    if (l.vt > 0) addCcy(due, l.tteVT, l.vt);
    if (l.th > 0) addCcy(due, l.tteTH, l.th);
    for (const [t, v] of Object.entries(remainingByCcy(l))) addCcy(rest, t, v);
  }
  for (const p of items) addCcy(owe, p.tte, payableRemaining(p));
  return { due, rest, owe, soKien };
}

function page(c: Ctx, title: string, body: string) {
  return c.html(layout(title, body, c.get('user'), 'doi-tac', { fluid: true }));
}

lichSuRoutes.get('/xe/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const xe = await db
    .prepare('SELECT x.*, ct.ten AS cty_ten FROM xe x LEFT JOIN cty_van_tai ct ON ct.id = x.cty_vt_id WHERE x.id = ?')
    .bind(id)
    .first<{ so_xe: string; bien_so: string; cty_vt_id: string | null; cty_ten: string | null }>();
  if (!xe) return c.notFound();

  const range = await rangeFor(c, 'lich-su', 'all');
  const [ledger, carrier, names, trips, slips] = await Promise.all([
    loadLedger(db),
    loadCarrierLedger(db),
    carrierNames(db),
    db.prepare('SELECT id FROM chuyen_xe WHERE xe_id = ?').bind(id).all<{ id: string }>(),
    loadSlips(db),
  ]);
  const links = makeLinks(c.get('user').role);
  const tripIds = new Set(trips.results.map((t) => t.id));
  const lots = ledger.lots.filter((l) => l.xeId === id);
  const items = carrier.items.filter((p) => p.kind === 'chuyen' && tripIds.has(p.id));
  const related = slips.filter((s) => tripIds.has(s.chuyenXeId));
  const t = totals(lots, items);

  const content = historyView({
    title: `Xe ${esc(xe.so_xe)} · ${esc(xe.bien_so)}`,
    subtitle: xe.cty_ten ? `Công ty vận tải: ${links.cty(xe.cty_vt_id || '', xe.cty_ten)}` : undefined,
    stats: [
      { label: 'Chuyến', value: fmtNum(tripIds.size) },
      { label: 'Kiện', value: fmtNum(t.soKien), hint: `${lots.length} phiếu` },
      { label: 'Phải thu khách', value: ccyLines(t.due, ' · ') },
      { label: 'Khách còn nợ', value: ccyLines(t.rest, ' · '), tone: 'error' },
      ...(c.get('perms').canViewCost ? [{ label: 'Còn phải trả cước', value: ccyLines(t.owe, ' · '), tone: 'error' as const }] : []),
    ],
    url: c.req.url,
    range,
    sections: [
      c.get('perms').canViewCost ? payableTable(items.filter((p) => inRange(p.ngay, range)), links, names, 'Chuyến của xe') : '',
      lotTable(lots.filter((l) => inRange(l.ngay, range)), links),
      slipTable(related.filter((s) => inRange(s.ngay, range)), links, 'Phiếu thu / chi của các chuyến'),
    ],
  });
  return page(c, `Xe ${xe.so_xe}`, content);
});

lichSuRoutes.get('/dau-muc/:name', async (c) => {
  const db = c.env.DB;
  const name = c.req.param('name');
  const range = await rangeFor(c, 'lich-su', 'all');
  const [ledger, carrier, names, slips] = await Promise.all([loadLedger(db), loadCarrierLedger(db), carrierNames(db), loadSlips(db)]);
  const links = makeLinks(c.get('user').role);
  const lots = ledger.lots.filter((l) => (name === DAU_MUC_TIEN_HANG ? l.th > 0 : l.dauMuc === name));
  const items = c.get('perms').canViewCost ? carrier.items.filter((p) => p.dauMuc === name) : [];
  const own = slips.filter((s) => s.dauMuc === name);
  const t = totals(lots, items);
  const thu: CcyMap = {};
  const chi: CcyMap = {};
  for (const s of own) addCcy(s.kind === 'thu' ? thu : chi, s.tte, s.amount);

  const stats: Stat[] = [
    { label: 'Kiện', value: fmtNum(t.soKien), hint: `${lots.length} phiếu` },
    { label: 'Đã thu', value: ccyLines(thu, ' · '), tone: 'success' },
    { label: 'Đã chi', value: ccyLines(chi, ' · ') },
    { label: 'Khách còn nợ', value: ccyLines(t.rest, ' · '), tone: 'error' },
  ];
  if (items.length) stats.push({ label: 'Còn phải trả', value: ccyLines(t.owe, ' · '), tone: 'error' });

  const sections = [lotTable(lots.filter((l) => inRange(l.ngay, range)), links)];
  if (items.length) sections.push(payableTable(items.filter((p) => inRange(p.ngay, range)), links, names));
  sections.push(slipTable(own.filter((s) => inRange(s.ngay, range)), links));

  return page(c, name, historyView({ title: `Đầu mục: ${esc(name)}`, stats, url: c.req.url, range, sections }));
});

lichSuRoutes.get('/so-tien', async (c) => {
  const db = c.env.DB;
  const amount = Number(c.req.query('so'));
  const tte = c.req.query('tte') || 'PLN';
  if (!Number.isFinite(amount) || amount === 0) return c.redirect('/doi-tac');
  const range = await rangeFor(c, 'so-tien', 'all');
  const [ledger, carrier, names, slips] = await Promise.all([loadLedger(db), loadCarrierLedger(db), carrierNames(db), loadSlips(db)]);
  const links = makeLinks(c.get('user').role);
  const { canViewCost } = c.get('perms');
  const same = (v: number, t: string) => t === tte && Math.abs(v - amount) < 0.005;
  const lots = ledger.lots.filter(
    (l) => same(l.vt, l.tteVT) || same(l.thanhTien, l.tteVT) || same(l.th, l.tteTH) || (canViewCost && same(l.giaGoc, l.tteGoc)),
  );
  const items = canViewCost ? carrier.items.filter((p) => p.kind === 'chuyen' && same(p.amount, p.tte)) : [];
  const own = slips.filter((s) => same(s.amount, s.tte));
  const label = `${fmtNum(amount)} ${tte}`;

  return page(
    c,
    label,
    historyView({
      title: `Các phiếu có số tiền ${esc(label)}`,
      stats: [
        { label: 'Phiếu hàng', value: String(lots.length) },
        ...(canViewCost ? [{ label: 'Chuyến', value: String(items.length) }] : []),
        { label: 'Phiếu thu / chi', value: String(own.length) },
      ],
      url: c.req.url,
      range,
      sections: [
        lotTable(lots.filter((l) => inRange(l.ngay, range)), links),
        canViewCost ? payableTable(items.filter((p) => inRange(p.ngay, range)), links, names, 'Chuyến cùng giá') : '',
        slipTable(own.filter((s) => inRange(s.ngay, range)), links),
      ],
    }),
  );
});
