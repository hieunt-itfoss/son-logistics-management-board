import { daysBetween, todayStr } from './dates';
import type { Ledger, LedgerLot, Receipt } from './ledger';

export const STORAGE_FEE_PLN = 5;

/** Note written by the former billing button, which recorded the fee as money already received. */
const LEGACY_FEE_NOTE = /^Phí lưu kho \d+ phiếu × [\d.]+ PLN\/kiện\/ngày$/;

/** Such a receipt is the fee money itself, so it must not settle any slip's debt. */
export function isLegacyFeeReceipt(r: Pick<Receipt, 'ghiChu' | 'loIds'>): boolean {
  return r.loIds.length > 0 && LEGACY_FEE_NOTE.test(r.ghiChu);
}

/** Last day already billed, per goods slip. */
export function billedThrough(ledger: Pick<Ledger, 'lots' | 'receipts'>): Map<string, string> {
  const billed = new Map<string, string>();
  const mark = (id: string, day: string) => {
    if (day > (billed.get(id) || '')) billed.set(id, day);
  };
  for (const l of ledger.lots) if (l.phiKhoLoId) mark(l.phiKhoLoId, l.phiKhoDen);
  for (const r of ledger.receipts) if (isLegacyFeeReceipt(r)) for (const id of r.loIds) mark(id, r.ngay);
  return billed;
}

export function unbilledDays(lot: Pick<LedgerLot, 'id' | 'ngayDen'>, billed: Map<string, string>, today = todayStr()): number {
  if (!lot.ngayDen) return 0;
  const last = billed.get(lot.id) || '';
  return Math.max(0, daysBetween(last > lot.ngayDen ? last : lot.ngayDen, today));
}
