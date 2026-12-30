/**
 * Every number on the report pages is a sum of `Entry` rows, so clicking a number
 * can list exactly the slips that produced it.
 */
import { DAU_MUC_TIEN_HANG, loadDauMuc, transportNames } from './dau-muc';
import { inRange, type DateRange } from './date-range';
import { addCcy, type CcyMap } from './finance';
import { loadSlips, type SlipView } from './history';
import {
  loadCarrierLedger,
  loadLedger,
  payableRemaining,
  remainingOf,
  type LedgerLot,
  type Payable,
} from './ledger';

export type Metric =
  /** Cash received / spent in the period. */
  | 'thu'
  | 'chi'
  /** Billed on slips dated in the period, after discounts. */
  | 'dt'
  /** Expected costs: trip prices, partner prices and other expenses. */
  | 'cp'
  /** Open balances as of now, regardless of the period. */
  | 'noVT'
  | 'noTH'
  | 'noTra';

export interface Entry {
  metric: Metric;
  dauMuc: string;
  tte: string;
  amount: number;
  kind: 'lot' | 'slip' | 'payable';
  ref: string;
}

export interface RouteActivity {
  id: string;
  ten: string;
  trips: { id: string; ngay: string; soKien: number; soXe: string; bienSo: string }[];
}

export interface Report {
  entries: Entry[];
  lots: Map<string, LedgerLot>;
  slips: Map<string, SlipView>;
  payables: Map<string, Payable>;
  ctyNames: Map<string, string>;
  routes: RouteActivity[];
  /** Đầu mục left out of profit, such as currency exchange. */
  excluded: Set<string>;
  /** Advances not yet matched to any slip, so not reflected in the debt columns. */
  advances: CcyMap;
}

export const NO_DAU_MUC = 'Chưa phân đầu mục';

export const slipKey = (s: SlipView) => `${s.kind}:${s.id}`;
export const payableKey = (p: Pick<Payable, 'kind' | 'id'>) => `${p.kind}:${p.id}`;

export async function buildReport(db: D1Database, range: DateRange): Promise<Report> {
  const [ledger, carrier, slips, dauMuc, trips, ctys] = await Promise.all([
    loadLedger(db),
    loadCarrierLedger(db),
    loadSlips(db),
    loadDauMuc(db),
    db
      .prepare(
        `SELECT cx.id, cx.ngay_di, t.id AS tuyen_id, t.ten AS tuyen_ten, x.so_xe, x.bien_so,
                (SELECT COALESCE(SUM(so_kien), 0) FROM lo_hang WHERE chuyen_xe_id = cx.id) AS so_kien
         FROM chuyen_xe cx
         LEFT JOIN tuyen t ON t.id = cx.tuyen_id
         LEFT JOIN xe x ON x.id = cx.xe_id
         WHERE cx.trang_thai <> 'huy' AND cx.id NOT LIKE '%-NT' AND cx.xe_id <> 'XE-CHO-XEP'`,
      )
      .all<{ id: string; ngay_di: string; tuyen_id: string | null; tuyen_ten: string | null; so_xe: string | null; bien_so: string | null; so_kien: number }>(),
    db.prepare('SELECT id, ten, ten_ngan FROM cty_van_tai').all<{ id: string; ten: string; ten_ngan: string | null }>(),
  ]);

  const excluded = new Set(dauMuc.filter((d) => d.ngoaiLN).map((d) => d.ten));
  const transport = new Set(transportNames(dauMuc));
  const entries: Entry[] = [];
  const add = (metric: Metric, dauMucName: string, tte: string, amount: number, kind: Entry['kind'], ref: string) => {
    if (Math.abs(amount) > 0.005) entries.push({ metric, dauMuc: dauMucName || NO_DAU_MUC, tte, amount, kind, ref });
  };

  for (const l of ledger.lots) {
    add('noVT', l.dauMuc, l.tteVT, remainingOf(l, 'vantai'), 'lot', l.id);
    add('noTH', l.dauMuc, l.tteTH, remainingOf(l, 'tienhang'), 'lot', l.id);
    if (!inRange(l.ngay, range)) continue;
    add('dt', l.dauMuc, l.tteVT, l.vt - l.discVT, 'lot', l.id);
    if (l.th > 0) add('dt', DAU_MUC_TIEN_HANG, l.tteTH, l.th - l.discTH, 'lot', l.id);
    add('cp', l.dauMuc, l.tteGoc, l.giaGoc, 'payable', payableKey({ kind: 'lo', id: l.id }));
  }

  const payables = new Map(carrier.items.map((p) => [payableKey(p), p]));
  for (const l of ledger.lots) {
    const key = payableKey({ kind: 'lo', id: l.id });
    if (l.giaGoc <= 0 || payables.has(key)) continue;
    payables.set(key, { kind: 'lo', id: l.id, ctyId: '', ngay: l.ngay, dauMuc: l.dauMuc, tte: l.tteGoc, amount: l.giaGoc, paid: 0, soKien: l.soKien, soXe: l.soXe, bienSo: l.bienSo });
  }
  for (const p of carrier.items) {
    add('noTra', p.dauMuc, p.tte, payableRemaining(p), 'payable', payableKey(p));
    if (p.kind === 'chuyen' && inRange(p.ngay, range)) add('cp', p.dauMuc, p.tte, p.amount, 'payable', payableKey(p));
  }

  const pricedTrips = new Set(carrier.items.filter((p) => p.kind === 'chuyen').map((p) => p.id));
  for (const s of slips) {
    if (!inRange(s.ngay, range)) continue;
    const key = slipKey(s);
    add(s.kind, s.dauMuc, s.tte, s.amount, 'slip', key);
    if (s.kind !== 'chi' || s.phaiThuVe) continue;
    // Paying a carrier or a priced trip settles a cost that is already counted.
    const settlesCost =
      !!s.ctyId || (pricedTrips.has(s.chuyenXeId) && (s.kieuQt === 'ung' || transport.has(s.dauMuc)));
    if (!settlesCost) add('cp', s.dauMuc, s.tte, s.amount, 'slip', key);
  }

  const routes = new Map<string, RouteActivity>();
  for (const t of trips.results) {
    if (!inRange(t.ngay_di, range)) continue;
    const id = t.tuyen_id || '';
    const route = routes.get(id) || { id, ten: t.tuyen_ten || 'Chưa có tuyến', trips: [] };
    route.trips.push({ id: t.id, ngay: t.ngay_di, soKien: Number(t.so_kien) || 0, soXe: t.so_xe || '', bienSo: t.bien_so || '' });
    routes.set(id, route);
  }

  const advances: CcyMap = {};
  for (const r of ledger.receipts) if (!r.phieuChiId) addCcy(advances, r.tte, r.du);

  return {
    entries,
    lots: ledger.lotById,
    slips: new Map(slips.map((s) => [slipKey(s), s])),
    payables,
    ctyNames: new Map(ctys.results.map((r) => [r.id, r.ten_ngan || r.ten])),
    routes: [...routes.values()].sort((a, b) => b.trips.length - a.trips.length || a.ten.localeCompare(b.ten, 'vi')),
    excluded,
    advances,
  };
}

export function sumByDauMuc(entries: Entry[], metric: Metric): Map<string, CcyMap> {
  const out = new Map<string, CcyMap>();
  for (const e of entries) {
    if (e.metric !== metric) continue;
    const m = out.get(e.dauMuc) || {};
    addCcy(m, e.tte, e.amount);
    out.set(e.dauMuc, m);
  }
  return out;
}

export function sumCcy(entries: Entry[], metric: Metric, excluded?: Set<string>): CcyMap {
  const m: CcyMap = {};
  for (const e of entries) if (e.metric === metric && !excluded?.has(e.dauMuc)) addCcy(m, e.tte, e.amount);
  return m;
}

export interface ProfitRow {
  dauMuc: string;
  tte: string;
  dt: number;
  cp: number;
  thu: number;
  chi: number;
}

/** Expected (dt − cp) and actual (thu − chi) per đầu mục and currency. */
export function profitRows(report: Report): ProfitRow[] {
  const rows = new Map<string, ProfitRow>();
  for (const e of report.entries) {
    if (report.excluded.has(e.dauMuc)) continue;
    if (e.metric !== 'dt' && e.metric !== 'cp' && e.metric !== 'thu' && e.metric !== 'chi') continue;
    const key = `${e.dauMuc}|${e.tte}`;
    const row = rows.get(key) || { dauMuc: e.dauMuc, tte: e.tte, dt: 0, cp: 0, thu: 0, chi: 0 };
    row[e.metric] += e.amount;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => a.dauMuc.localeCompare(b.dauMuc, 'vi') || a.tte.localeCompare(b.tte));
}
