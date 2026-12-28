import { describe, expect, it } from 'vitest';
import { allocate, allocateCarrier, summarize, toLedgerLot, toReceipt, type Payable } from './ledger';
import { balanceBefore } from './finance';
import { applyPrice, matchName, parseAmount } from './nhap';
import { billedThrough, unbilledDays } from './storage-fee';

type LotRow = Parameters<typeof toLedgerLot>[0];
type ReceiptRow = Parameters<typeof toReceipt>[0];

function lot(id: string, thanhTien: number, extra: Partial<LotRow> = {}) {
  return toLedgerLot({
    id, khach_hang_id: 'K1', kh_ten: 'ALEX', ma_kh: 'KH1', han_tt: 30, hang_id: 'H1', hang_ten: 'H',
    chuyen_xe_id: 'C1', loai_phieu: 'hang', lot_ngay: null, created_day: '2026-01-01', lot_dau_muc: '',
    so_kien: 10, da_tra_hang: 0, don_gia: 0, thanh_tien: thanhTien, giam_gia: 0, tien_te: 'PLN',
    so_tien_hang: 0, tien_te_th: 'EUR', gia_goc: 0, tien_te_goc: 'PLN', doi_tac_vt_id: '', da_tt_ngoai_so: 0,
    ly_do_thieu: '', ngay_di: '2026-01-01', ngay_den: null, xe_id: 'X1', so_xe: '1', bien_so: 'W', tuyen_id: 'T1',
    tuyen_ten: 'Prato-Wólka', nhom_ten: 'Vận tải Ý', ...extra,
  });
}

function receipt(id: string, soTien: number, extra: Partial<ReceiptRow> = {}) {
  return toReceipt({
    id, ngay: '2026-02-01', gio: '10:00', khach_hang_id: 'K1', dau_muc: 'Vận tải Ý', kieu_qt: 'trahet',
    loai_tien: 'vantai', lo_ids: '[]', so_tien: soTien, giam_tru: 0, tien_te: 'PLN', hinh_thuc: 'TM',
    ghi_chu: '', nguoi_nhap: '', phieu_chi_id: '', ...extra,
  });
}

const TRANSPORT = new Set(['Vận tải Ý', 'Vận tải Pháp']);

describe('debt ledger', () => {
  it('books slips and payments under the route đầu mục', () => {
    const lots = [lot('A', 10000), lot('B', 6960)];
    const receipts = [receipt('P1', 4150)];
    allocate(lots, receipts, TRANSPORT);
    expect(lots.map((l) => l.dauMuc)).toEqual(['Vận tải Ý', 'Vận tải Ý']);
    const sum = summarize(lots, receipts, '2026-02-02');
    expect(sum.due.PLN).toBe(16960);
    expect(sum.paid.PLN).toBe(4150);
    expect(sum.net.PLN).toBe(12810);
  });

  it('keeps advances apart and subtracts them from the total', () => {
    const lots = [lot('A', 500)];
    const receipts = [receipt('U', 200, { kieu_qt: 'ung' })];
    allocate(lots, receipts, TRANSPORT);
    const sum = summarize(lots, receipts, '2026-01-02');
    expect(sum.remaining.PLN).toBe(500);
    expect(sum.credit.PLN).toBe(200);
    expect(sum.net.PLN).toBe(300);
  });

  it('settles chosen slips, applies Bớt and never mixes currencies', () => {
    const lots = [lot('A', 100), lot('B', 121), lot('C', 50, { so_tien_hang: 300 })];
    const receipts = [
      receipt('P1', 210, { lo_ids: '["A","B"]', giam_tru: 11 }),
      receipt('P2', 100, { lo_ids: '["C"]', loai_tien: 'tienhang', tien_te: 'EUR' }),
    ];
    allocate(lots, receipts, TRANSPORT);
    const sum = summarize(lots, receipts, '2026-01-02');
    expect(sum.remaining).toEqual({ PLN: 50, EUR: 200 });
    expect(sum.discount.PLN).toBe(11);
  });

  it('turns overpayment into credit', () => {
    const lots = [lot('A', 100)];
    const receipts = [receipt('P1', 130)];
    allocate(lots, receipts, TRANSPORT);
    expect(receipts[0].du).toBe(30);
  });

  it('pays a carrier oldest first', () => {
    const item = (id: string, ngay: string, amount: number): Payable => ({ kind: 'chuyen', id, ctyId: 'V', ngay, dauMuc: '', tte: 'PLN', amount, paid: 0, soKien: 0, soXe: '', bienSo: '' });
    const items = [item('new', '2026-02-01', 100), item('old', '2026-01-01', 100)];
    allocateCarrier(items, [{ id: 'c', ngay: '2026-03-01', ctyId: 'V', tte: 'PLN', amount: 130 }]);
    expect(items.map((i) => i.paid)).toEqual([30, 100]);
  });
});

describe('cash book', () => {
  it('carries everything before the day into its opening balance', () => {
    const balance = balanceBefore(
      [{ tte: 'PLN', soDu: 1000, ngay: '2026-01-01' }],
      [
        { loai: 'thu', ngay: '2026-01-05', tte: 'PLN', amount: 500 },
        { loai: 'chi', ngay: '2026-03-01', tte: 'PLN', amount: 200 },
        { loai: 'thu', ngay: '2025-12-31', tte: 'PLN', amount: 999 },
      ],
      '2026-03-02',
    );
    expect(balance.PLN).toBe(1300);
  });
});

describe('import helpers', () => {
  it('reads amounts in Polish and English notation', () => {
    expect(['1 250,50', '1.250,50', '1,250.50', '25.000', '17'].map(parseAmount)).toEqual([1250.5, 1250.5, 1250.5, 25000, 17]);
  });

  it('matches nicknames and leaves ambiguous names unmatched', () => {
    const list = [{ id: '1', ten: 'Nguyễn Văn Alex' }, { id: '2', ten: 'Trần Hùng' }, { id: '3', ten: 'Lê Hùng' }];
    expect(matchName('alex', list, new Map())).toBe('1');
    expect(matchName('Hùng', list, new Map())).toBe('');
    expect(matchName('Hùng béo', list, new Map([['hung beo', '3']]))).toBe('3');
  });

  it('prices parcels from the customer list', () => {
    const lotDraft = { nguoiGui: '', nguoiNhan: '', soKien: 3, donGia: 0, tienVT: 0, tte: 'PLN', tienHang: 0, tteTH: 'EUR', ghiChu: '' };
    expect(applyPrice(lotDraft, [30])).toMatchObject({ donGia: 30, tienVT: 90, warn: '' });
    expect(applyPrice({ ...lotDraft, donGia: 20 }, [17, 30]).warn).not.toBe('');
  });
});

describe('storage fees', () => {
  const legacyNote = 'Phí lưu kho 1 phiếu × 5 PLN/kiện/ngày';
  const charge = (id: string) =>
    lot(id, 300, { loai_phieu: 'tien', lot_dau_muc: 'Phí lưu kho', so_kien: 0, phi_kho_lo_id: 'L1', phi_kho_den: '2026-03-10' });

  it('does not let a receipt from the old billing button settle transport debt', () => {
    const lots = [lot('L1', 1000)];
    const old = receipt('PT-OLD', 500, { dau_muc: 'Vận tải Balan', lo_ids: '["L1"]', ghi_chu: legacyNote });
    allocate(lots, [old], TRANSPORT);
    expect(summarize(lots, [old]).net).toEqual({ PLN: 1000 });
  });

  it('counts a charge as debt and pays it through a normal receipt', () => {
    const lots = [lot('L1', 1000), charge('PK1')];
    expect(summarize(lots, []).net).toEqual({ PLN: 1300 });
    const listed = receipt('PT-1', 100, { dau_muc: 'Phí lưu kho', lo_ids: '["PK1"]' });
    const unlisted = receipt('PT-2', 250, { dau_muc: 'Phí lưu kho' });
    allocate(lots, [listed, unlisted], TRANSPORT);
    expect([lots[0].paidVT, lots[1].paidVT]).toEqual([0, 300]);
    expect(unlisted.du).toBe(50);
  });

  it('bills only the days after the last charge or old receipt', () => {
    const goods = lot('L1', 1000, { ngay_den: '2026-03-01' });
    const old = receipt('PT-OLD', 500, { ngay: '2026-03-05', lo_ids: '["L1"]', ghi_chu: legacyNote });
    expect(unbilledDays(goods, billedThrough({ lots: [goods], receipts: [] }), '2026-03-12')).toBe(11);
    expect(unbilledDays(goods, billedThrough({ lots: [goods], receipts: [old] }), '2026-03-12')).toBe(7);
    expect(unbilledDays(goods, billedThrough({ lots: [goods, charge('PK1')], receipts: [old] }), '2026-03-12')).toBe(2);
  });
});
