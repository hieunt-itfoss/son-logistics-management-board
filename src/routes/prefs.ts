import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Env, AppVariables } from '../types';
import { deletePref, getPrefsByPrefix, setPref } from '../utils/prefs';
import { scriptJson } from '../utils/html';

export const prefsRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

/** Column layouts only; date ranges are remembered server-side by the pages themselves. */
prefsRoutes.post('/', async (c) => {
  const body = await c.req.json<{ key?: string; value?: string | null }>();
  const key = String(body.key || '');
  if (!key.startsWith('cols:') || key.length > 200) return c.json({ error: 'Khoá không hợp lệ' }, 400);
  if (body.value == null) {
    await deletePref(c.env.DB, c.get('user').id, key);
  } else {
    const value = String(body.value);
    if (value.length > 8000) return c.json({ error: 'Giá trị quá dài' }, 400);
    await setPref(c.env.DB, c.get('user').id, key, value);
  }
  return c.json({ success: true });
});

/** Inline the viewer's column layouts into every HTML page so tables render without a flash. */
export const injectPrefs = createMiddleware<{ Bindings: Env; Variables: AppVariables }>(async (c, next) => {
  await next();
  if (!c.res.headers.get('content-type')?.includes('text/html')) return;
  const prefs = await getPrefsByPrefix(c.env.DB, c.get('user').id, 'cols:');
  const html = await c.res.text();
  const headers = new Headers(c.res.headers);
  headers.delete('content-length');
  c.res = new Response(
    html.replace('</head>', `<script>window.HTQL_PREFS=${scriptJson(prefs)};</script>\n</head>`),
    { status: c.res.status, headers },
  );
});
