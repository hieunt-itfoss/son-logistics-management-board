/** The one date filter used by every list: presets + from/to, remembered per user. */
import type { Context } from 'hono';
import type { Env, AppVariables } from '../types';
import { addDays, addMonths, fmtDay, todayStr } from './dates';
import { getPref, setPref } from './prefs';
import { esc } from './html';

export const RANGE_PRESETS = [
  ['7d', '7 ngày'],
  ['30d', '30 ngày'],
  ['3m', '3 tháng'],
  ['1y', '1 năm'],
  ['all', 'Tất cả'],
] as const;

export type Preset = (typeof RANGE_PRESETS)[number][0] | 'custom';

export interface DateRange {
  preset: Preset;
  /** Empty string means unbounded. */
  from: string;
  to: string;
  label: string;
}

const PRESETS = new Set<string>([...RANGE_PRESETS.map(([k]) => k), 'custom']);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export function computeRange(preset: Preset, from = '', to = '', today = todayStr()): DateRange {
  if (preset === 'custom') {
    const f = isDate(from) ? from : '';
    const t = isDate(to) ? to : '';
    const label = f && t ? `${fmtDay(f)} – ${fmtDay(t)}` : f ? `Từ ${fmtDay(f)}` : t ? `Đến ${fmtDay(t)}` : 'Tất cả';
    return { preset, from: f, to: t, label };
  }
  const starts: Record<Exclude<Preset, 'custom'>, string> = {
    '7d': addDays(today, -6),
    '30d': addDays(today, -29),
    '3m': addMonths(today, -3),
    '1y': addMonths(today, -12),
    all: '',
  };
  const label = RANGE_PRESETS.find(([k]) => k === preset)![1];
  return { preset, from: starts[preset], to: '', label };
}

export function inRange(date: string, range: DateRange): boolean {
  const d = (date || '').slice(0, 10);
  if (range.from && d < range.from) return false;
  if (range.to && d > range.to) return false;
  return true;
}

export async function rangeFor(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  key: string,
  fallback: Preset = '30d',
): Promise<DateRange> {
  const user = c.get('user');
  const qRange = c.req.query('range') || '';
  const from = c.req.query('from') || '';
  const to = c.req.query('to') || '';

  if (PRESETS.has(qRange) || from || to) {
    const preset = PRESETS.has(qRange) ? (qRange as Preset) : 'custom';
    await setPref(c.env.DB, user.id, `range:${key}`, JSON.stringify({ preset, from, to }));
    return computeRange(preset, from, to);
  }

  const saved = await getPref(c.env.DB, user.id, `range:${key}`);
  if (saved) {
    try {
      const v = JSON.parse(saved) as { preset?: string; from?: string; to?: string };
      if (v.preset && PRESETS.has(v.preset)) return computeRange(v.preset as Preset, v.from, v.to);
    } catch {
      return computeRange(fallback);
    }
  }
  return computeRange(fallback);
}

/** Preset pills and a from/to form. Other query parameters of the page are preserved. */
export function rangeBar(requestUrl: string, range: DateRange): string {
  const url = new URL(requestUrl);
  const keep = [...url.searchParams].filter(([k]) => !['range', 'from', 'to', 'collapsed'].includes(k));
  const href = (preset: string) => {
    const p = new URLSearchParams(keep);
    p.set('range', preset);
    return `${url.pathname}?${p.toString()}`;
  };
  const pills = RANGE_PRESETS.map(
    ([k, label]) =>
      `<a href="${esc(href(k))}" class="htql-pill${range.preset === k ? ' htql-pill-active' : ''}">${label}</a>`,
  ).join('');
  const hidden = keep.map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return `<div class="htql-range print:hidden">
    <div class="htql-pills">${pills}</div>
    <form method="get" action="${esc(url.pathname)}" class="htql-range-form${range.preset === 'custom' ? ' htql-range-custom' : ''}">
      ${hidden}<input type="hidden" name="range" value="custom">
      <label>Từ <input type="date" name="from" value="${esc(range.from)}" class="htql-date"></label>
      <label>đến <input type="date" name="to" value="${esc(range.to)}" class="htql-date"></label>
      <button type="submit" class="htql-pill">Xem</button>
    </form>
  </div>`;
}
