/** Shared by the Thu / Chi modules (not a router). */
import type { Context } from 'hono';
import type { Env, AppVariables } from '../types';
import { parseIds } from '../utils/ledger';

export type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

export function denyUnlessCanEdit(c: AppContext): Response | null {
  return c.get('perms').canEdit ? null : c.json({ error: 'Không có quyền sửa' }, 403);
}

export function nowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export interface Recoverable {
  id: string;
  ngay: string;
  dauMuc: string;
  ghiChu: string;
  tte: string;
  soTien: number;
  daThu: number;
  conLai: number;
  chuyenXeId: string;
  khId: string;
  nhanVienId: string;
  ctyId: string;
}

/** Expense slips flagged "Phải thu về" with what has been collected back so far. */
export async function loadRecoverables(db: D1Database, skipReceiptId = ''): Promise<Recoverable[]> {
  const { results } = await db
    .prepare(
      `SELECT pc.*, COALESCE((SELECT SUM(pt.so_tien) FROM phieu_thu pt
         WHERE pt.phieu_chi_id = pc.id AND pt.tien_te = pc.tien_te AND pt.id <> ?), 0) AS da_thu
       FROM phieu_chi pc WHERE pc.phai_thu_ve = 1 ORDER BY pc.ngay DESC, pc.gio DESC`,
    )
    .bind(skipReceiptId)
    .all<Record<string, string | number | null>>();
  return results.map((r) => {
    const soTien = Number(r.so_tien) || 0;
    const daThu = Number(r.da_thu) || 0;
    return {
      id: String(r.id),
      ngay: String(r.ngay),
      dauMuc: String(r.dau_muc || ''),
      ghiChu: String(r.ghi_chu || ''),
      tte: String(r.tien_te || 'PLN'),
      soTien,
      daThu,
      conLai: Math.max(0, Math.round((soTien - daThu) * 100) / 100),
      chuyenXeId: String(r.chuyen_xe_id || ''),
      khId: String(r.khach_hang_id || ''),
      nhanVienId: String(r.nhan_vien_id || ''),
      ctyId: String(r.cty_vt_id || ''),
    };
  });
}

export { parseIds };
