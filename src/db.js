const TABLES = [
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, is_on INTEGER DEFAULT 0, since INTEGER, scope TEXT, media_ids TEXT, any_word INTEGER, keywords TEXT, reply_texts TEXT, follow_mode TEXT, ask INTEGER, first_text TEXT, follow_text TEXT, gift_text TEXT, gift_url TEXT, count_click INTEGER, again INTEGER, made INTEGER)`,
  `CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER, user_id TEXT, username TEXT, comment_id TEXT, comment_text TEXT, comment_at INTEGER, state TEXT, step TEXT, tries INTEGER DEFAULT 0, next_at INTEGER DEFAULT 0, seen_msg TEXT, sent_at INTEGER, replied_at INTEGER, follow INTEGER, gift_at INTEGER, click_at INTEGER, click_key TEXT, public_reply INTEGER DEFAULT 0, error TEXT, changed INTEGER, UNIQUE(rule_id, user_id))`,
  `CREATE INDEX IF NOT EXISTS people_state ON people(state, next_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS people_click ON people(click_key)`,
  `CREATE INDEX IF NOT EXISTS people_user ON people(user_id)`,
  // on_ が 1：「停止」と返信した方。番号だけを残し、以後は送らない。0：「再開」した方。2：記録を消した方（消す前のコメントに送らないための印。8日で消す）
  `CREATE TABLE IF NOT EXISTS stops (user_id TEXT PRIMARY KEY, on_ INTEGER, at INTEGER)`,
  // 記録を消したあとも、人数だけは残す
  `CREATE TABLE IF NOT EXISTS totals (rule_id INTEGER PRIMARY KEY, comments INTEGER, dm INTEGER, replied INTEGER, follow INTEGER, gift INTEGER, click INTEGER)`,
  `CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, caption TEXT, files TEXT, at INTEGER, ai INTEGER, rule_id INTEGER, state TEXT, children TEXT, container TEXT, media_id TEXT, permalink TEXT, tries INTEGER DEFAULT 0, error TEXT, changed INTEGER)`,
  `CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, type TEXT, size INTEGER, chunks INTEGER, ready INTEGER DEFAULT 0, made INTEGER)`,
  `CREATE TABLE IF NOT EXISTS logins (ip TEXT PRIMARY KEY, n INTEGER, until INTEGER)`,
];
let ready;
// 表がなければ作る。使う人が手で用意しなくてよいように、最初の1回で行う。作り終えた印（表の形ごとに変わる）があれば、読むだけで済ませる
const SHAPE = `${TABLES.length}-${TABLES.join('').length}`;
async function prepare(env) {
  const made = await env.DB.prepare(`SELECT v FROM settings WHERE k = 'shape'`).first('v').catch(() => null);
  if (made !== SHAPE) await env.DB.batch([...TABLES.map((t) => env.DB.prepare(t)), env.DB.prepare(`INSERT INTO settings (k, v) VALUES ('shape', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(SHAPE)]);
}
export const init = (env) => (ready ||= prepare(env).catch((e) => { ready = null; throw e; }));
export const all = async (env, sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results;
export const one = (env, sql, ...a) => env.DB.prepare(sql).bind(...a).first();
export const run = async (env, sql, ...a) => (await env.DB.prepare(sql).bind(...a).run()).meta;
export const stmt = (env, sql, ...a) => env.DB.prepare(sql).bind(...a);
export const settings = async (env) => Object.fromEntries((await all(env, 'SELECT k, v FROM settings')).map((x) => [x.k, x.v]));
export const set = (env, k, v) => run(env, 'INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v));
export const readRule = (r) => r && { ...r, media_ids: JSON.parse(r.media_ids), keywords: JSON.parse(r.keywords), reply_texts: JSON.parse(r.reply_texts) };
