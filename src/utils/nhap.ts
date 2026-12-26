/** Reading a cash book or truck manifest (Excel or photo) into draft rows, and matching names. */
import * as XLSX from 'xlsx';
import type { Env } from '../types';
import { normImportDate } from './import-data';
import { khongDau } from './index';

export type ImportKind = 'so' | 'xe';

export interface CashDraft {
  loai: 'thu' | 'chi';
  ngay: string;
  ten: string;
  noiDung: string;
  soTien: number;
  tte: string;
  dauMuc: string;
}

export interface LotDraft {
  nguoiGui: string;
  nguoiNhan: string;
  soKien: number;
  donGia: number;
  tienVT: number;
  tte: string;
  tienHang: number;
  tteTH: string;
  ghiChu: string;
}

export interface Extracted {
  cash: CashDraft[];
  lots: LotDraft[];
  /** Closing balances written on the document, used to reconcile. */
  soChot: Record<string, number>;
}

export const emptyExtract = (): Extracted => ({ cash: [], lots: [], soChot: {} });

export const norm = (s: string) => khongDau(s || '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Accepts "1 250,50", "1.250,50", "1,250.50" and "17". */
export function parseAmount(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  let s = String(raw ?? '').replace(/[^0-9.,-]/g, '');
  if (!s) return 0;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else {
    const sep = lastComma >= 0 ? ',' : '.';
    const parts = s.split(sep);
    // A lone separator followed by exactly three digits groups thousands.
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = parts.join('');
    else s = parts.join('.');
  }
  return Number(s) || 0;
}

export function parseCcy(raw: unknown, fallback = 'PLN'): string {
  const s = String(raw ?? '').toUpperCase();
  if (s.includes('EUR') || s.includes('€')) return 'EUR';
  if (s.includes('USD') || s.includes('$')) return 'USD';
  if (s.includes('PLN') || s.includes('ZŁ') || s.includes('ZL')) return 'PLN';
  return fallback;
}

function readGrid(data: Uint8Array): string[][] {
  const wb = XLSX.read(data, { type: 'array', cellDates: true });
  const sheet = wb.Sheets[wb.SheetNames[0] || ''];
  if (!sheet) return [];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true }) as unknown[][];
  return grid.map((row) =>
    row.map((cell) => (cell instanceof Date ? new Date(cell.getTime() + 12 * 3600 * 1000).toISOString().slice(0, 10) : String(cell ?? '').trim())),
  );
}

type Columns = Record<string, number>;

const CASH_HEADERS: [string, RegExp][] = [
  ['ngay', /^(ngay|date|data)\b/],
  ['loai', /^loai( phieu| gd)?$/],
  ['soTien', /^(so tien|amount|kwota)\b/],
  ['tte', /^(tien te|loai tien|ccy|currency|waluta)$/],
  ['dauMuc', /^dau muc$/],
  ['ten', /^(ten|khach|khach hang|doi tuong|nguoi nop|nguoi nhan)\b/],
  ['noiDung', /^(noi dung|dien giai|ghi chu|mo ta)\b/],
];

const LOT_HEADERS: [string, RegExp][] = [
  ['nguoiGui', /^(nguoi gui|hang|shop|ten hang|chanh)$/],
  ['nguoiNhan', /^(nguoi nhan|khach|khach hang|ten khach|nhan)$/],
  ['soKien', /^(so kien|kien|sl|so luong)$/],
  ['donGia', /^(don gia|gia)$/],
  ['tienVT', /^(tien van tai|tien vt|van tai|cuoc|tien cuoc|thanh tien)$/],
  ['tienHang', /^(tien hang|cod)$/],
  ['tte', /^(tien te|loai tien)$/],
  ['ghiChu', /^(ghi chu|noi dung)$/],
];

/** The header row is the first row naming at least two known columns. */
function findHeader(grid: string[][], patterns: [string, RegExp][]): { row: number; cols: Columns } | null {
  for (let i = 0; i < Math.min(grid.length, 15); i++) {
    const cols: Columns = {};
    grid[i].forEach((cell, j) => {
      const h = norm(cell);
      const pair = /^(thu|chi)( (pln|eur|usd))?$/.exec(h);
      if (pair) {
        cols[`${pair[1]}:${(pair[3] || '').toUpperCase()}`] = j;
        return;
      }
      const hit = patterns.find(([key, re]) => cols[key] === undefined && re.test(h));
      if (hit) cols[hit[0]] = j;
    });
    if (Object.keys(cols).length >= 2) return { row: i, cols };
  }
  return null;
}

const CLOSING = /\b(chot so|so du cuoi|ton cuoi|ton quy|so du)\b/;

export function parseExcel(data: Uint8Array, kind: ImportKind): Extracted {
  const out = emptyExtract();
  const grid = readGrid(data);
  const header = findHeader(grid, kind === 'so' ? CASH_HEADERS : LOT_HEADERS);
  if (!header) return out;
  const { cols } = header;
  let lastDate = '';

  for (const row of grid.slice(header.row + 1)) {
    const get = (k: string) => (cols[k] === undefined ? '' : (row[cols[k]] ?? '').trim());
    if (!row.some((c) => c)) continue;
    const whole = norm(row.join(' '));
    if (/^(tong|cong)\b/.test(whole)) continue;

    if (kind === 'xe') {
      const lot: LotDraft = {
        nguoiGui: get('nguoiGui'),
        nguoiNhan: get('nguoiNhan'),
        soKien: Math.round(parseAmount(get('soKien'))),
        donGia: parseAmount(get('donGia')),
        tienVT: parseAmount(get('tienVT')),
        tte: parseCcy(get('tte') || get('tienVT')),
        tienHang: parseAmount(get('tienHang')),
        tteTH: parseCcy(get('tienHang'), 'EUR'),
        ghiChu: get('ghiChu'),
      };
      if (lot.nguoiNhan || lot.nguoiGui) out.lots.push(lot);
      continue;
    }

    const ngay = normImportDate(get('ngay'));
    if (/^\d{4}-\d{2}-\d{2}$/.test(ngay)) lastDate = ngay;
    const amounts: { loai: 'thu' | 'chi'; soTien: number; tte: string }[] = [];
    for (const [key, col] of Object.entries(cols)) {
      const m = /^(thu|chi):(PLN|EUR|USD|)$/.exec(key);
      const value = m ? parseAmount(row[col]) : 0;
      if (m && value) amounts.push({ loai: m[1] === 'chi' ? 'chi' : 'thu', soTien: value, tte: m[2] || parseCcy(get('tte') || row[col]) });
    }
    if (!amounts.length) {
      const value = parseAmount(get('soTien'));
      if (value) {
        const loai = norm(get('loai')).startsWith('chi') || value < 0 ? 'chi' : 'thu';
        amounts.push({ loai, soTien: Math.abs(value), tte: parseCcy(get('tte') || get('soTien')) });
      }
    }
    const ten = get('ten');
    const noiDung = get('noiDung');
    if (CLOSING.test(norm(`${ten} ${noiDung}`)) || CLOSING.test(whole)) {
      for (const a of amounts) out.soChot[a.tte] = a.soTien;
      continue;
    }
    for (const a of amounts) out.cash.push({ ...a, ngay: lastDate, ten, noiDung, dauMuc: get('dauMuc') });
  }
  return out;
}

export function aiConfigured(env: Env): boolean {
  return !!(env.AI_API_URL && env.AI_API_KEY);
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

/** Turns the model's JSON into drafts, ignoring anything that is not the expected shape. */
export function coerceAi(raw: unknown, kind: ImportKind): Extracted {
  const out = emptyExtract();
  if (!isRecord(raw)) return out;
  if (isRecord(raw.so_chot)) {
    for (const [tte, v] of Object.entries(raw.so_chot)) if (parseAmount(v)) out.soChot[parseCcy(tte)] = parseAmount(v);
  }
  for (const r of Array.isArray(raw.rows) ? raw.rows : []) {
    if (!isRecord(r)) continue;
    if (kind === 'so') {
      const soTien = Math.abs(parseAmount(r.so_tien));
      if (!soTien) continue;
      const ngay = normImportDate(text(r.ngay));
      out.cash.push({
        loai: norm(text(r.loai)) === 'chi' ? 'chi' : 'thu',
        ngay: /^\d{4}-\d{2}-\d{2}$/.test(ngay) ? ngay : '',
        ten: text(r.ten),
        noiDung: text(r.noi_dung),
        soTien,
        tte: parseCcy(r.tien_te),
        dauMuc: text(r.dau_muc),
      });
    } else if (text(r.nguoi_nhan) || text(r.nguoi_gui)) {
      out.lots.push({
        nguoiGui: text(r.nguoi_gui),
        nguoiNhan: text(r.nguoi_nhan),
        soKien: Math.round(parseAmount(r.so_kien)),
        donGia: parseAmount(r.don_gia),
        tienVT: parseAmount(r.tien_van_tai),
        tte: parseCcy(r.tien_te),
        tienHang: parseAmount(r.tien_hang),
        tteTH: parseCcy(r.tien_te_hang, 'EUR'),
        ghiChu: text(r.ghi_chu),
      });
    }
  }
  return out;
}

export async function readImageWithAi(env: Env, dataUrl: string, kind: ImportKind, hints: { dauMuc: string[]; names: string[] }): Promise<Extracted> {
  const shape =
    kind === 'so'
      ? '{"rows":[{"loai":"thu|chi","ngay":"YYYY-MM-DD","ten":"","noi_dung":"","so_tien":0,"tien_te":"PLN|EUR|USD","dau_muc":""}],"so_chot":{"PLN":0}}'
      : '{"rows":[{"nguoi_gui":"","nguoi_nhan":"","so_kien":0,"don_gia":0,"tien_van_tai":0,"tien_te":"PLN","tien_hang":0,"tien_te_hang":"EUR","ghi_chu":""}]}';
  const prompt = [
    `Đây là ảnh ${kind === 'so' ? 'sổ thu chi' : 'phiếu xe (danh sách hàng trên một chuyến)'} của một công ty vận tải ở Ba Lan.`,
    `Đọc từng dòng và trả về DUY NHẤT JSON dạng ${shape}.`,
    'Giữ nguyên tên như viết trong ảnh. Không bịa dòng; ô không đọc được để trống hoặc 0.',
    kind === 'so' ? 'so_chot là số dư chốt sổ ghi trên trang, nếu có.' : '',
    kind === 'so' ? `dau_muc chọn trong: ${hints.dauMuc.join(', ')}.` : '',
    `Tên hay gặp: ${hints.names.slice(0, 300).join(', ')}.`,
  ].join('\n');

  const res = await fetch(env.AI_API_URL!, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
    body: JSON.stringify({
      model: env.AI_MODEL || 'gpt-4o-mini',
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }],
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`AI trả lỗi ${res.status}`);
  const body = await res.json<{ choices?: { message?: { content?: string } }[] }>();
  const content = (body.choices?.[0]?.message?.content || '').replace(/^\s*```(json)?|```\s*$/g, '');
  return coerceAi(JSON.parse(content), kind);
}

export interface Named {
  id: string;
  ten: string;
  ma?: string;
}

/** Nickname first, then exact name or code, then a unique whole-word partial match. */
export function matchName(raw: string, list: Named[], aliases: Map<string, string>): string {
  const wanted = norm(raw);
  if (!wanted) return '';
  const alias = aliases.get(wanted);
  if (alias && list.some((x) => x.id === alias)) return alias;
  const exact = list.find((x) => norm(x.ten) === wanted || (x.ma && norm(x.ma) === wanted));
  if (exact) return exact.id;
  const partial = list.filter((x) => {
    const name = ` ${norm(x.ten)} `;
    return name.includes(` ${wanted} `) || ` ${wanted} `.includes(name);
  });
  return partial.length === 1 ? partial[0].id : '';
}

export function parsePriceList(raw: string): number[] {
  return (raw || '').split(/[,;\/\s]+/).map((s) => parseAmount(s)).filter((n) => n > 0);
}

/** Fill unit price and freight from each other and the customer's price list. */
export function applyPrice(lot: LotDraft, prices: number[]): { donGia: number; tienVT: number; warn: string } {
  const kien = lot.soKien || 0;
  let donGia = lot.donGia;
  let tienVT = lot.tienVT;
  let warn = '';
  if (!donGia && tienVT && kien) donGia = Math.round((tienVT / kien) * 100) / 100;
  if (!donGia && !tienVT && prices.length) {
    donGia = prices[0];
    if (prices.length > 1) warn = 'Khách có nhiều đơn giá, kiểm tra lại';
  }
  if (!tienVT) tienVT = Math.round(donGia * kien * 100) / 100;
  if (donGia && prices.length && !prices.some((p) => Math.abs(p - donGia) < 0.005)) warn = `Đơn giá khác bảng giá (${prices.join(' / ')})`;
  if (lot.donGia && lot.tienVT && Math.abs(lot.donGia * kien - lot.tienVT) > 0.01) warn = 'Đơn giá × số kiện khác tiền vận tải';
  return { donGia, tienVT, warn };
}
