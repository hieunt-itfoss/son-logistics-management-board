/**
 * Debt ledger. Payments are allocated to slips when data is read, so editing or
 * deleting a receipt never leaves stale balances behind.
 */
import { DAU_MUC_PHI_KHO } from './dau-muc';
import { isLegacyFeeReceipt } from './storage-fee';
import { addCcy, resolveTienTeTh, type CcyMap } from './finance';
import { daysBetween, todayStr, addDays } from './dates';

export type LoaiKhoan = 'vantai' | 'tienhang';
export type PayStatus = 'none' | 'chua' | 'mot_phan' | 'du';
export type Rating = 'tot' | 'binhthuong' | 'canhbao';

const EPS = 0.005;
export const DEFAULT_DAU_MUC = 'Vận tải khác';

export interface LedgerLot {
  id: string;
  khId: string;
  khTen: string;
  khMa: string;
  hanTT: number;
  hangId: string;
  hangTen: string;
  tripId: string;
  loaiPhieu: 'hang' | 'tien';
  ngay: string;
  ngayVe: string;
  dauMuc: string;
  soKien: number;
  daTra: number;
  donGia: number;
  thanhTien: number;
  giamGia: number;
  tteVT: string;
  vt: number;
  tteTH: string;
  th: number;
  giaGoc: number;
  tteGoc: string;
  doiTacId: string;
  /** Arrival day; empty while the trip has not arrived. */
  ngayDen: string;
  /** Set on a storage charge: the goods slip it bills and the last day billed. */
  phiKhoLoId: string;
  phiKhoDen: string;
  xeId: string;
  soXe: string;
  bienSo: string;
  tuyenId: string;
  tuyenTen: string;
  ghiChu: string;
  ngoaiSo: boolean;
  dueDate: string;
  paidVT: number;
  discVT: number;
  paidTH: number;
  discTH: number;
}

export interface Allocation {
  loId: string;
  loai: LoaiKhoan;
  tte: string;
  cash: number;
  disc: number;
}

export interface Receipt {
  id: string;
  ngay: string;
  gio: string;
  khId: string;
  dauMuc: string;
  kieuQt: 'trahet' | 'ung';
  loai: LoaiKhoan;
  loIds: string[];
  soTien: number;
  giamTru: number;
  tte: string;
  hinhThuc: string;
  ghiChu: string;
  nguoiNhap: string;
  phieuChiId: string;
  alloc: Allocation[];
  /** Cash that did not settle any slip: advances and overpayments. */
  du: number;
}

export interface Ledger {
  lots: LedgerLot[];
  lotById: Map<string, LedgerLot>;
  receipts: Receipt[];
}

export function dueOf(lot: LedgerLot, loai: LoaiKhoan): number {
  return loai === 'vantai' ? lot.vt : lot.th;
}

export function tteOf(lot: LedgerLot, loai: LoaiKhoan): string {
  return loai === 'vantai' ? lot.tteVT : lot.tteTH;
}

export function remainingOf(lot: LedgerLot, loai: LoaiKhoan): number {
  if (lot.ngoaiSo) return 0;
  const rest =
    loai === 'vantai'
      ? lot.vt - lot.paidVT - lot.discVT
      : lot.th - lot.paidTH - lot.discTH;
  return rest > EPS ? rest : 0;
}

export function remainingByCcy(lot: LedgerLot): CcyMap {
  const m: CcyMap = {};
  addCcy(m, lot.tteVT, remainingOf(lot, 'vantai'));
  addCcy(m, lot.tteTH, remainingOf(lot, 'tienhang'));
  return m;
}

export function hasDebt(lot: LedgerLot): boolean {
  return remainingOf(lot, 'vantai') > 0 || remainingOf(lot, 'tienhang') > 0;
}

export function payStatus(lot: LedgerLot): PayStatus {
  if (lot.vt <= 0 && lot.th <= 0) return 'none';
  if (!hasDebt(lot)) return 'du';
  const settled = lot.paidVT + lot.discVT + lot.paidTH + lot.discTH;
  return settled > EPS ? 'mot_phan' : 'chua';
}

/** Days past the due date; negative means days still left. */
export function overdueDays(lot: LedgerLot, today = todayStr()): number {
  return daysBetween(lot.dueDate, today);
}

function takeFrom(
  lot: LedgerLot,
  loai: LoaiKhoan,
  cash: number,
  disc: number,
): { cash: number; disc: number } {
  let need = remainingOf(lot, loai);
  const usedCash = Math.min(cash, need);
  need -= usedCash;
  const usedDisc = Math.min(disc, need);
  if (loai === 'vantai') {
    lot.paidVT += usedCash;
    lot.discVT += usedDisc;
  } else {
    lot.paidTH += usedCash;
    lot.discTH += usedDisc;
  }
  return { cash: usedCash, disc: usedDisc };
}

function byDate<T extends { ngay: string; id: string }>(a: T, b: T): number {
  return a.ngay.localeCompare(b.ngay) || a.id.localeCompare(b.id);
}

/**
 * Receipts are applied oldest first. Listed slips are settled in the listed order;
 * a non-advance receipt without slips settles the customer's oldest open slips of
 * the same kind and currency. Recoveries of expenses never touch customer debt.
 */
export function allocate(lots: LedgerLot[], receipts: Receipt[], transportGroups: Set<string>): void {
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const lotsByKh = new Map<string, LedgerLot[]>();
  for (const lot of [...lots].sort(byDate)) {
    const list = lotsByKh.get(lot.khId);
    if (list) list.push(lot);
    else lotsByKh.set(lot.khId, [lot]);
  }

  const ordered = [...receipts].sort(
    (a, b) => a.ngay.localeCompare(b.ngay) || a.gio.localeCompare(b.gio) || a.id.localeCompare(b.id),
  );
  // Receipts that name their slips go first so they are not pre-empted by unassigned money.
  const passes = [ordered.filter((r) => r.loIds.length > 0), ordered.filter((r) => r.loIds.length === 0)];

  for (const receipt of passes.flat()) {
    receipt.alloc = [];
    receipt.du = 0;
    if (receipt.phieuChiId || isLegacyFeeReceipt(receipt)) continue;
    let cash = receipt.soTien;
    let disc = receipt.giamTru;

    if (receipt.kieuQt !== 'ung') {
      const targets = receipt.loIds.length
        ? receipt.loIds
            .map((id) => lotById.get(id))
            .filter((l): l is LedgerLot => !!l)
        : (lotsByKh.get(receipt.khId) || []).filter((l) => {
            const scoped = transportGroups.has(receipt.dauMuc) || receipt.dauMuc === DAU_MUC_PHI_KHO;
            return !scoped || l.dauMuc === receipt.dauMuc;
          });
      for (const lot of targets) {
        if (cash <= EPS && disc <= EPS) break;
        if (tteOf(lot, receipt.loai) !== receipt.tte) continue;
        const used = takeFrom(lot, receipt.loai, cash, disc);
        if (used.cash <= 0 && used.disc <= 0) continue;
        cash -= used.cash;
        disc -= used.disc;
        receipt.alloc.push({ loId: lot.id, loai: receipt.loai, tte: receipt.tte, ...used });
      }
    }
    receipt.du = cash > EPS ? cash : 0;
  }
}

interface LotRow {
  id: string;
  khach_hang_id: string;
  kh_ten: string | null;
  ma_kh: string | null;
  han_tt: number | null;
  hang_id: string | null;
  hang_ten: string | null;
  chuyen_xe_id: string | null;
  loai_phieu: string | null;
  lot_ngay: string | null;
  created_day: string | null;
  lot_dau_muc: string | null;
  so_kien: number;
  da_tra_hang: number;
  don_gia: number;
  thanh_tien: number;
  giam_gia: number | null;
  tien_te: string | null;
  so_tien_hang: number | null;
  tien_te_th: string | null;
  gia_goc: number | null;
  tien_te_goc: string | null;
  doi_tac_vt_id: string | null;
  da_tt_ngoai_so: number | null;
  ly_do_thieu: string | null;
  ngay_di: string | null;
  ngay_den: string | null;
  phi_kho_lo_id?: string | null;
  phi_kho_den?: string | null;
  xe_id: string | null;
  so_xe: string | null;
  bien_so: string | null;
  tuyen_id: string | null;
  tuyen_ten: string | null;
  nhom_ten: string | null;
}

export const LEDGER_LOT_SQL = `
  SELECT lh.id, lh.khach_hang_id, kh.ten AS kh_ten, kh.ma_kh, kh.han_tt, lh.hang_id, h.ten AS hang_ten,
         lh.chuyen_xe_id, lh.loai_phieu, lh.ngay AS lot_ngay, date(lh.created_at) AS created_day,
         lh.dau_muc AS lot_dau_muc, lh.so_kien, lh.da_tra_hang, lh.don_gia, lh.thanh_tien, lh.giam_gia,
         lh.tien_te, lh.so_tien_hang, lh.tien_te_th, lh.gia_goc, lh.tien_te_goc, lh.doi_tac_vt_id,
         lh.da_tt_ngoai_so, lh.ly_do_thieu, lh.phi_kho_lo_id, lh.phi_kho_den, cx.ngay_di, cx.ngay_den, x.id AS xe_id, x.so_xe, x.bien_so,
         t.id AS tuyen_id, t.ten AS tuyen_ten,
         COALESCE(dm.ten, n.ten) AS nhom_ten
  FROM lo_hang lh
  LEFT JOIN khach_hang kh ON kh.id = lh.khach_hang_id
  LEFT JOIN hang h ON h.id = lh.hang_id
  LEFT JOIN chuyen_xe cx ON cx.id = lh.chuyen_xe_id
  LEFT JOIN tuyen t ON t.id = cx.tuyen_id
  LEFT JOIN xe x ON x.id = cx.xe_id
  LEFT JOIN dau_muc dm ON dm.nhom_id = t.dau_muc_group AND dm.nhom_id <> ''
  LEFT JOIN dau_muc_nhom n ON n.id = t.dau_muc_group`;

export function toLedgerLot(r: LotRow): LedgerLot {
  const ngay = r.ngay_di || r.lot_ngay || r.created_day || todayStr();
  const ngayVe = r.ngay_den || ngay;
  const hanTT = r.han_tt ?? 30;
  const tteVT = r.tien_te || 'PLN';
  return {
    id: r.id,
    khId: r.khach_hang_id,
    khTen: r.kh_ten || r.khach_hang_id,
    khMa: r.ma_kh || '',
    hanTT,
    hangId: r.hang_id || '',
    hangTen: r.hang_ten || '',
    tripId: r.chuyen_xe_id || '',
    loaiPhieu: r.loai_phieu === 'tien' ? 'tien' : 'hang',
    ngay,
    ngayVe,
    dauMuc: r.lot_dau_muc || r.nhom_ten || DEFAULT_DAU_MUC,
    soKien: Number(r.so_kien) || 0,
    daTra: Number(r.da_tra_hang) || 0,
    donGia: Number(r.don_gia) || 0,
    thanhTien: Number(r.thanh_tien) || 0,
    giamGia: Number(r.giam_gia) || 0,
    tteVT,
    vt: (Number(r.thanh_tien) || 0) - (Number(r.giam_gia) || 0),
    tteTH: resolveTienTeTh(r.tien_te_th, tteVT),
    th: Number(r.so_tien_hang) || 0,
    giaGoc: Number(r.gia_goc) || 0,
    tteGoc: r.tien_te_goc || 'PLN',
    doiTacId: r.doi_tac_vt_id || '',
    ngayDen: r.ngay_den || '',
    phiKhoLoId: r.phi_kho_lo_id || '',
    phiKhoDen: r.phi_kho_den || '',
    xeId: r.xe_id || '',
    soXe: r.so_xe || '',
    bienSo: r.bien_so || '',
    tuyenId: r.tuyen_id || '',
    tuyenTen: r.tuyen_ten || '',
    ghiChu: r.ly_do_thieu || '',
    ngoaiSo: !!r.da_tt_ngoai_so,
    dueDate: addDays(ngayVe, hanTT),
    paidVT: 0,
    discVT: 0,
    paidTH: 0,
    discTH: 0,
  };
}

interface ReceiptRow {
  id: string;
  ngay: string;
  gio: string | null;
  khach_hang_id: string | null;
  dau_muc: string | null;
  kieu_qt: string | null;
  loai_tien: string | null;
  lo_ids: string | null;
  so_tien: number;
  giam_tru: number | null;
  tien_te: string | null;
  hinh_thuc: string | null;
  ghi_chu: string | null;
  nguoi_nhap: string | null;
  phieu_chi_id: string | null;
}

export function parseIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function toReceipt(r: ReceiptRow): Receipt {
  return {
    id: r.id,
    ngay: r.ngay,
    gio: r.gio || '',
    khId: r.khach_hang_id || '',
    dauMuc: r.dau_muc || '',
    kieuQt: r.kieu_qt === 'ung' ? 'ung' : 'trahet',
    loai: r.loai_tien === 'tienhang' ? 'tienhang' : 'vantai',
    loIds: parseIds(r.lo_ids),
    soTien: Number(r.so_tien) || 0,
    giamTru: Number(r.giam_tru) || 0,
    tte: r.tien_te || 'PLN',
    hinhThuc: r.hinh_thuc || 'TM',
    ghiChu: r.ghi_chu || '',
    nguoiNhap: r.nguoi_nhap || '',
    phieuChiId: r.phieu_chi_id || '',
    alloc: [],
    du: 0,
  };
}

/** `skipReceiptId` computes balances as they were before that receipt (used when editing it). */
export async function loadLedger(db: D1Database, skipReceiptId = ''): Promise<Ledger> {
  const [lotRes, ptRes, groupRes] = await Promise.all([
    db.prepare(LEDGER_LOT_SQL).all<LotRow>(),
    db.prepare('SELECT * FROM phieu_thu').all<ReceiptRow>(),
    db.prepare("SELECT ten FROM dau_muc WHERE nhom_id <> ''").all<{ ten: string }>(),
  ]);
  const lots = lotRes.results.map(toLedgerLot);
  const receipts = ptRes.results.filter((r) => r.id !== skipReceiptId).map(toReceipt);
  allocate(lots, receipts, new Set(groupRes.results.map((g) => g.ten)));
  return { lots, lotById: new Map(lots.map((l) => [l.id, l])), receipts };
}

export interface DebtSummary {
  soPhieu: number;
  soKien: number;
  /** Money billed on slips. */
  due: CcyMap;
  /** Cash applied to slips. */
  paid: CcyMap;
  discount: CcyMap;
  /** Still owed on slips, before advances. */
  remaining: CcyMap;
  /** Advances and overpayments not applied to any slip. */
  credit: CcyMap;
  /** remaining − credit; negative means the customer is ahead. */
  net: CcyMap;
  maxOverdue: number;
  oldestDebtDays: number;
  lastPayment: string;
}

export function netOf(remaining: CcyMap, credit: CcyMap): CcyMap {
  const net: CcyMap = {};
  for (const k of new Set([...Object.keys(remaining), ...Object.keys(credit)])) {
    net[k] = (remaining[k] || 0) - (credit[k] || 0);
  }
  return net;
}

export function summarize(lots: LedgerLot[], receipts: Receipt[], today = todayStr()): DebtSummary {
  const s: DebtSummary = {
    soPhieu: lots.length,
    soKien: 0,
    due: {},
    paid: {},
    discount: {},
    remaining: {},
    credit: {},
    net: {},
    maxOverdue: 0,
    oldestDebtDays: 0,
    lastPayment: '',
  };
  for (const l of lots) {
    s.soKien += l.soKien;
    addCcy(s.due, l.tteVT, l.vt);
    addCcy(s.due, l.tteTH, l.th);
    addCcy(s.paid, l.tteVT, l.paidVT + (l.ngoaiSo ? l.vt - l.paidVT - l.discVT : 0));
    addCcy(s.paid, l.tteTH, l.paidTH + (l.ngoaiSo ? l.th - l.paidTH - l.discTH : 0));
    addCcy(s.discount, l.tteVT, l.discVT);
    addCcy(s.discount, l.tteTH, l.discTH);
    if (!hasDebt(l)) continue;
    addCcy(s.remaining, l.tteVT, remainingOf(l, 'vantai'));
    addCcy(s.remaining, l.tteTH, remainingOf(l, 'tienhang'));
    s.maxOverdue = Math.max(s.maxOverdue, overdueDays(l, today));
    s.oldestDebtDays = Math.max(s.oldestDebtDays, daysBetween(l.ngay, today));
  }
  for (const r of receipts) {
    if (r.phieuChiId) continue;
    addCcy(s.credit, r.tte, r.du);
    if (r.ngay > s.lastPayment) s.lastPayment = r.ngay;
  }
  s.net = netOf(s.remaining, s.credit);
  if (!Object.values(s.net).some((v) => v > EPS)) {
    s.maxOverdue = 0;
    s.oldestDebtDays = 0;
  }
  return s;
}

export function summarizeCustomer(ledger: Ledger, khId: string): DebtSummary {
  return summarize(
    ledger.lots.filter((l) => l.khId === khId),
    ledger.receipts.filter((r) => r.khId === khId),
  );
}

/** Customer summaries for every customer, in one pass over the ledger. */
export function summarizeByCustomer(ledger: Ledger): Map<string, DebtSummary> {
  const lots = new Map<string, LedgerLot[]>();
  const receipts = new Map<string, Receipt[]>();
  for (const l of ledger.lots) (lots.get(l.khId) ?? lots.set(l.khId, []).get(l.khId)!).push(l);
  for (const r of ledger.receipts) (receipts.get(r.khId) ?? receipts.set(r.khId, []).get(r.khId)!).push(r);
  const out = new Map<string, DebtSummary>();
  for (const khId of new Set([...lots.keys(), ...receipts.keys()])) {
    out.set(khId, summarize(lots.get(khId) || [], receipts.get(khId) || []));
  }
  return out;
}

const RATING_RANK: Record<Rating, number> = { tot: 0, binhthuong: 1, canhbao: 2 };

export function autoRating(maxOverdue: number): Rating {
  if (maxOverdue > 60) return 'canhbao';
  return maxOverdue > 0 ? 'binhthuong' : 'tot';
}

/** A manual rating can make a customer look worse than the debt does, never better. */
export function rating(manual: string | null | undefined, maxOverdue: number): Rating {
  const auto = autoRating(maxOverdue);
  if (manual !== 'binhthuong' && manual !== 'canhbao') return auto;
  return RATING_RANK[manual] > RATING_RANK[auto] ? manual : auto;
}

// ── Carrier companies (money we owe) ──────────────────────────────────────────

export interface Payable {
  kind: 'chuyen' | 'lo';
  id: string;
  ctyId: string;
  ngay: string;
  dauMuc: string;
  tte: string;
  amount: number;
  paid: number;
  soKien: number;
  soXe: string;
  bienSo: string;
}

export interface CarrierPayment {
  id: string;
  ngay: string;
  ctyId: string;
  tte: string;
  amount: number;
}

export function payableRemaining(p: Payable): number {
  const rest = p.amount - p.paid;
  return rest > EPS ? rest : 0;
}

/** Payments not tied to a trip settle the company's oldest open items first. */
export function allocateCarrier(items: Payable[], payments: CarrierPayment[]): void {
  const ordered = [...items].sort(byDate);
  for (const pay of [...payments].sort(byDate)) {
    let cash = pay.amount;
    for (const item of ordered) {
      if (cash <= EPS) break;
      if (item.ctyId !== pay.ctyId || item.tte !== pay.tte) continue;
      const used = Math.min(cash, payableRemaining(item));
      item.paid += used;
      cash -= used;
    }
  }
}

export interface CarrierLedger {
  items: Payable[];
  payments: CarrierPayment[];
}

export async function loadCarrierLedger(db: D1Database): Promise<CarrierLedger> {
  const [trips, lots, pays, advances] = await Promise.all([
    db
      .prepare(
        `SELECT cx.id, cx.ngay_di, cx.gia_chuyen, cx.tien_te, cx.da_thanh_toan,
                COALESCE(NULLIF(cx.cty_vt_id, ''), x.cty_vt_id, '') AS cty_id, x.so_xe, x.bien_so,
                COALESCE(dm.ten, n.ten) AS nhom_ten,
                (SELECT COALESCE(SUM(so_kien), 0) FROM lo_hang WHERE chuyen_xe_id = cx.id) AS so_kien
         FROM chuyen_xe cx
         LEFT JOIN xe x ON x.id = cx.xe_id
         LEFT JOIN tuyen t ON t.id = cx.tuyen_id
         LEFT JOIN dau_muc dm ON dm.nhom_id = t.dau_muc_group AND dm.nhom_id <> ''
         LEFT JOIN dau_muc_nhom n ON n.id = t.dau_muc_group
         WHERE cx.gia_chuyen > 0 AND cx.trang_thai <> 'huy'`,
      )
      .all<Record<string, string | number | null>>(),
    db
      .prepare(`${LEDGER_LOT_SQL} WHERE lh.gia_goc > 0 AND lh.doi_tac_vt_id <> ''`)
      .all<LotRow>(),
    db
      .prepare(
        `SELECT id, ngay, cty_vt_id, tien_te, so_tien FROM phieu_chi
         WHERE cty_vt_id <> '' AND COALESCE(chuyen_xe_id, '') = ''`,
      )
      .all<{ id: string; ngay: string; cty_vt_id: string; tien_te: string; so_tien: number }>(),
    // Part-payments of one trip (advances, or a slip naming the carrier).
    db
      .prepare(
        `SELECT chuyen_xe_id, tien_te, SUM(so_tien) AS so_tien FROM phieu_chi
         WHERE COALESCE(chuyen_xe_id, '') <> '' AND (kieu_qt = 'ung' OR cty_vt_id <> '') AND COALESCE(phai_thu_ve, 0) = 0
         GROUP BY chuyen_xe_id, tien_te`,
      )
      .all<{ chuyen_xe_id: string; tien_te: string; so_tien: number }>(),
  ]);

  const items: Payable[] = [];
  for (const t of trips.results) {
    const amount = Number(t.gia_chuyen) || 0;
    const advanced = advances.results.find((a) => a.chuyen_xe_id === t.id && (a.tien_te || 'PLN') === (t.tien_te || 'PLN'));
    items.push({
      kind: 'chuyen',
      id: String(t.id),
      ctyId: String(t.cty_id || ''),
      ngay: String(t.ngay_di || ''),
      dauMuc: String(t.nhom_ten || DEFAULT_DAU_MUC),
      tte: String(t.tien_te || 'PLN'),
      amount,
      paid: Number(t.da_thanh_toan) ? amount : Math.min(amount, Number(advanced?.so_tien) || 0),
      soKien: Number(t.so_kien) || 0,
      soXe: String(t.so_xe || ''),
      bienSo: String(t.bien_so || ''),
    });
  }
  for (const row of lots.results) {
    const l = toLedgerLot(row);
    items.push({
      kind: 'lo',
      id: l.id,
      ctyId: l.doiTacId,
      ngay: l.ngay,
      dauMuc: l.dauMuc,
      tte: l.tteGoc,
      amount: l.giaGoc,
      paid: 0,
      soKien: l.soKien,
      soXe: l.soXe,
      bienSo: l.bienSo,
    });
  }
  const payments = pays.results.map((p) => ({
    id: p.id,
    ngay: p.ngay,
    ctyId: p.cty_vt_id,
    tte: p.tien_te || 'PLN',
    amount: Number(p.so_tien) || 0,
  }));
  allocateCarrier(items, payments);
  return { items, payments };
}
