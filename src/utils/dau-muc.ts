import { khongDau } from './index';

export interface DauMuc {
  id: string;
  ten: string;
  loai: 'thu' | 'chi' | 'ca_hai';
  nhomId: string;
  tuKhoa: string;
  ngoaiLN: boolean;
  an: boolean;
  thuTu: number;
}

export const DAU_MUC_TIEN_HANG = 'Tiền hàng';
/** Storage-fee income: it never settles what a slip owes for transport. */
export const DAU_MUC_PHI_KHO = 'Phí lưu kho';
export const DAU_MUC_KHAC = 'Vận tải khác';

export async function loadDauMuc(db: D1Database): Promise<DauMuc[]> {
  const { results } = await db
    .prepare('SELECT * FROM dau_muc ORDER BY thu_tu, ten')
    .all<Record<string, string | number>>();
  return results.map((r) => ({
    id: String(r.id),
    ten: String(r.ten),
    loai: r.loai === 'thu' || r.loai === 'chi' ? r.loai : 'ca_hai',
    nhomId: String(r.nhom_id || ''),
    tuKhoa: String(r.tu_khoa || ''),
    ngoaiLN: !!r.ngoai_ln,
    an: !!r.an,
    thuTu: Number(r.thu_tu) || 0,
  }));
}

/** Names selectable on a slip; the slip's current value stays selectable even when hidden. */
export function dauMucNames(list: DauMuc[], kind: 'thu' | 'chi', current = ''): string[] {
  const names = list
    .filter((d) => !d.an && (d.loai === 'ca_hai' || d.loai === kind))
    .map((d) => d.ten);
  if (current && !names.includes(current)) names.push(current);
  return names;
}

export function transportNames(list: DauMuc[]): string[] {
  return list.filter((d) => d.nhomId).map((d) => d.ten);
}

/** First đầu mục whose keyword appears in the text (accent-insensitive, whole words). */
export function guessDauMuc(list: DauMuc[], text: string, kind: 'thu' | 'chi'): string {
  const hay = ` ${khongDau(text).replace(/[^a-z0-9]+/g, ' ')} `;
  let best = '';
  let bestLen = 0;
  for (const d of list) {
    if (d.an || (d.loai !== 'ca_hai' && d.loai !== kind)) continue;
    for (const raw of [...d.tuKhoa.split(','), d.ten]) {
      const word = khongDau(raw).trim();
      if (word && word.length > bestLen && hay.includes(` ${word} `)) {
        best = d.ten;
        bestLen = word.length;
      }
    }
  }
  return best;
}
