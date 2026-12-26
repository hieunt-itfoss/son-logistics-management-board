import type { TienTe } from '../types';

export type CcyMap = Record<string, number>;

export const CCYS = ['PLN', 'EUR', 'USD'] as const;

const VALID_TIEN_TE = new Set<string>(CCYS);

/** Prefer tien_te_th when it is a real currency; otherwise fall back (guards corrupt DB values). */
export function resolveTienTeTh(tienTeTh: unknown, tienTe: unknown, fallback: TienTe = 'PLN'): TienTe {
  const th = String(tienTeTh || '').trim();
  if (VALID_TIEN_TE.has(th)) return th as TienTe;
  const te = String(tienTe || '').trim();
  if (VALID_TIEN_TE.has(te)) return te as TienTe;
  return fallback;
}

export function fmtCcyMap(m: CcyMap, sep = ' · '): string {
  const entries = Object.entries(m).filter(([, v]) => Math.abs(v) > 0.001);
  if (entries.length === 0) return '0';
  return entries.map(([t, v]) => `${Math.round(v).toLocaleString('vi-VN')} ${t}`).join(sep);
}

export function addCcy(target: CcyMap, tte: string, amount: number): void {
  if (!tte || !amount) return;
  target[tte] = (target[tte] || 0) + amount;
}

/** Amount with thousands separators, keeping grosze/cents when present. */
export function fmtNum(v: number): string {
  return (Math.round((v || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

export interface Opening {
  tte: string;
  soDu: number;
  ngay: string;
}

export interface CashEntry {
  loai: 'thu' | 'chi';
  ngay: string;
  tte: string;
  amount: number;
}

export async function loadCashBook(db: D1Database): Promise<{ openings: Opening[]; entries: CashEntry[] }> {
  const [openings, entries] = await Promise.all([
    db
      .prepare('SELECT tien_te AS tte, so_du AS soDu, ngay_ap_dung AS ngay FROM so_du_dau_ky')
      .all<Opening>(),
    db
      .prepare(
        `SELECT 'thu' AS loai, ngay, tien_te AS tte, so_tien AS amount FROM phieu_thu
         UNION ALL
         SELECT 'chi' AS loai, ngay, tien_te AS tte, so_tien AS amount FROM phieu_chi`,
      )
      .all<CashEntry>(),
  ]);
  return { openings: openings.results, entries: entries.results };
}

/**
 * Opening balance plus every receipt minus every expense before `date`.
 * Slips dated before a currency's opening date are already inside the opening amount.
 */
export function balanceBefore(openings: Opening[], entries: CashEntry[], date: string): CcyMap {
  const since = new Map(openings.map((o) => [o.tte, o.ngay]));
  const bal: CcyMap = {};
  for (const o of openings) bal[o.tte] = o.soDu;
  for (const e of entries) {
    const from = since.get(e.tte);
    if (e.ngay >= date || (from && e.ngay < from)) continue;
    bal[e.tte] = (bal[e.tte] || 0) + (e.loai === 'thu' ? e.amount : -e.amount);
  }
  return bal;
}

/** Cash balance = opening balance + receipts − expenses since the opening date (per currency). */
export async function computeFundBalance(db: D1Database): Promise<{
  byCcy: Record<string, { opening: number; thu: number; chi: number; balance: number }>;
}> {
  const { openings, entries } = await loadCashBook(db);
  const since = new Map(openings.map((o) => [o.tte, o.ngay]));
  const byCcy: Record<string, { opening: number; thu: number; chi: number; balance: number }> = {};
  const ensure = (tte: string) => (byCcy[tte] ||= { opening: 0, thu: 0, chi: 0, balance: 0 });

  for (const o of openings) ensure(o.tte).opening = o.soDu;
  for (const e of entries) {
    const from = since.get(e.tte);
    if (from && e.ngay < from) continue;
    ensure(e.tte)[e.loai] += e.amount;
  }
  for (const b of Object.values(byCcy)) b.balance = b.opening + b.thu - b.chi;
  return { byCcy };
}
