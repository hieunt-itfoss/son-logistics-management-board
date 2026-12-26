/** Per-user UI preferences (column layouts, remembered date ranges). */

export async function getPref(db: D1Database, userId: string, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT gia_tri FROM user_prefs WHERE user_id = ? AND khoa = ?')
    .bind(userId, key)
    .first<{ gia_tri: string }>();
  return row?.gia_tri ?? null;
}

export async function getPrefsByPrefix(
  db: D1Database,
  userId: string,
  prefix: string,
): Promise<Record<string, string>> {
  const { results } = await db
    .prepare('SELECT khoa, gia_tri FROM user_prefs WHERE user_id = ? AND khoa LIKE ?')
    .bind(userId, `${prefix}%`)
    .all<{ khoa: string; gia_tri: string }>();
  return Object.fromEntries(results.map((r) => [r.khoa, r.gia_tri]));
}

export async function setPref(db: D1Database, userId: string, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO user_prefs (user_id, khoa, gia_tri) VALUES (?, ?, ?)
       ON CONFLICT(user_id, khoa) DO UPDATE SET gia_tri = excluded.gia_tri, updated_at = datetime('now')`,
    )
    .bind(userId, key, value)
    .run();
}

export async function deletePref(db: D1Database, userId: string, key: string): Promise<void> {
  await db.prepare('DELETE FROM user_prefs WHERE user_id = ? AND khoa = ?').bind(userId, key).run();
}
