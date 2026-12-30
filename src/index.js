import { DurableObject } from 'cloudflare:workers';
import { checkRule, checkPost, checkOwner, explain, DAY, MIN } from './core.js';
import { client, IgError } from './ig.js';
import { init, all, one, run, settings, set, readRule } from './db.js';
import { tick, accountId, useAccount, deliver, forget } from './tick.js';
import { privacy } from './privacy.js';
import { start, putPart, serve, dropFiles } from './media.js';

const enc = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h } });
const no = (m, status = 400) => json({ error: m }, status);
const sign = async (env, t) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode('comment-dm:' + env.ADMIN_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(t)));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return d === 0; };
const strong = (env) => (env.ADMIN_PASSWORD || '').length >= 12;

async function signedIn(env, req) {
  const m = /(?:^|; )s=(\d+)\.([0-9a-f]+)/.exec(req.headers.get('Cookie') || '');
  return !!m && Number(m[1]) > Date.now() && same(await sign(env, m[1]), m[2]);
}
async function login(env, req) {
  const ip = req.headers.get('CF-Connecting-IP') || 'local', now = Date.now();
  // 先に1回と数えてから確かめる。同時に何度送られても、10分に8回まで
  const t = await one(env, 'INSERT INTO logins (ip, n, until) VALUES (?1, 1, ?2) ON CONFLICT(ip) DO UPDATE SET n = CASE WHEN until < ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until < ?3 OR n < 8 THEN ?2 ELSE until END RETURNING n', ip, now + 10 * MIN, now);
  if (t.n > 8) return no('間違いが続いたので、10分待ってからもう一度入れてください', 429);
  const { password } = await req.json();
  if (!same(await sign(env, 'p' + String(password ?? '')), await sign(env, 'p' + env.ADMIN_PASSWORD))) return no('パスワードが違います', 401);
  await run(env, 'DELETE FROM logins WHERE ip = ?', ip);
  const exp = String(now + 30 * DAY);
  return json({ ok: true }, 200, { 'Set-Cookie': `s=${exp}.${await sign(env, exp)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict` });
}

// 毎分の仕事の途中では、アカウントを変えない
async function change(env, a, before) {
  if (before && before !== a.id && (await runner(env).busy())) throw new IgError({ code: 'busy', message: '' });
  await useAccount(env, a, before);
}

// つながっているかを、1つずつ確かめる（読むだけ）
async function check(env) {
  const ig = client(env), out = [];
  const step = async (name, f) => { try { out.push({ name, ok: true, note: (await f()) || '' }); return true; } catch (e) { out.push({ name, ok: false, note: e instanceof IgError ? explain(e) : 'ツールの中で止まりました' }); if (!(e instanceof IgError)) console.error(e.stack); return false; } };
  let list = [], id;
  if (!(await step('鍵が使える', async () => { list = await ig.accounts(); }))) return { steps: out, accounts: [] };
  await step('Instagram が見える', async () => {
    const s = await settings(env);
    if (!list.length) throw new IgError({ code: 'no_account', message: '' });
    if (!list.some((x) => x.id === s.ig_id)) { if (list.length > 1) throw new IgError({ code: 'many', message: '' }); await change(env, list[0], s.ig_id); s.ig_id = list[0].id; }
    id = await accountId(env, ig, s); return '@' + list.find((x) => x.id === id).username;
  });
  if (id) {
    await step('投稿とコメントを読める', async () => { await ig.call(`${id}/media`, { q: { fields: 'id,comments.limit(1){id}', limit: '3' } }); });
    await step('DM を読める', async () => { await ig.call(`${id}/conversations`, { q: { platform: 'instagram', fields: 'id', limit: '1' } }); });
    await step('投稿の予約が使える', async () => { const q = (await ig.call(`${id}/content_publishing_limit`, { q: { fields: 'config,quota_usage' } })).data?.[0]; return q ? `24時間で ${q.config?.quota_total ?? 100} 件まで（いま ${q.quota_usage} 件）` : ''; });
  }
  return { steps: out, accounts: list };
}

async function state(env) {
  const [s, rules, sums, posts, people, old] = await Promise.all([settings(env), all(env, 'SELECT * FROM rules ORDER BY id DESC'),
    all(env, `SELECT rule_id, COUNT(*) AS comments, SUM(sent_at IS NOT NULL) AS dm, SUM(replied_at IS NOT NULL) AS replied, SUM(follow = 1) AS follow, SUM(gift_at IS NOT NULL) AS gift, SUM(click_at IS NOT NULL) AS click, SUM(sent_at IS NULL AND state IN ('new', 'sending')) AS soon FROM people GROUP BY rule_id`),
    all(env, 'SELECT * FROM posts ORDER BY at DESC LIMIT 100'), all(env, 'SELECT id, rule_id, username, comment_text, comment_at, state, step, follow, gift_at, click_at, public_reply, error, changed FROM people ORDER BY state IN (\'hand\', \'failed\', \'unsure\', \'late\') DESC, comment_at DESC LIMIT 300'), all(env, 'SELECT * FROM totals')]);
  const sum = (id) => { const a = sums.find((x) => x.rule_id === id) || {}, b = old.find((x) => x.rule_id === id) || {}; return { soon: a.soon || 0, ...Object.fromEntries(['comments', 'dm', 'replied', 'follow', 'gift', 'click'].map((k) => [k, (a[k] || 0) + (b[k] || 0)])) }; };
  return { now: Date.now(), account: s.ig_name || '', paused: s.paused === '1', last_tick: Number(s.last_tick || 0), last_error: s.last_error || '', owner_name: s.owner_name || '', owner_contact: s.owner_contact || '', rules: rules.map((r) => ({ ...readRule(r), sum: sum(r.id) })), posts: posts.map((p) => ({ ...p, files: JSON.parse(p.files) })), people };
}

async function api(env, req, url) {
  const path = url.pathname.slice(5), M = req.method;
  if (M !== 'GET' && req.headers.get('X-Tool') !== '1') return no('この画面からだけ使えます', 403);
  if (!strong(env)) return no('ADMIN_PASSWORD が入っていないか、短すぎます。Cloudflare の画面で、12文字以上のパスワードを入れてください', 503);
  await init(env);
  if (path === 'login' && M === 'POST') return login(env, req);
  if (path === 'logout' && M === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': 's=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict' });
  if (!(await signedIn(env, req))) return no('ログインしてください', 401);
  const now = Date.now(), up = /^upload\/([0-9a-f]{32}\.\w{3})\/(\d+)$/.exec(path);
  if (up && M === 'PUT') { const r = await putPart(env, up[1], Number(up[2]), req); return json(r, r.error ? 400 : 200); }
  if (M === 'GET') {
    if (path === 'state') return json(await state(env));
    if (path === 'media') { const ig = client(env), id = await accountId(env, ig, await settings(env)); return json((await ig.call(`${id}/media`, { q: { fields: 'id,caption,timestamp,media_type,media_url,thumbnail_url,permalink,comments_count', limit: '30' } })).data || []); }
    return no('見つかりません', 404);
  }
  if (M !== 'POST') return no('使えません', 405);
  await set(env, 'origin', url.origin);
  const b = await req.json().catch(() => ({})), id = Number(b.id);
  switch (path) {
    case 'check': return json(await check(env));
    case 'tick': return json(await runner(env).tick());
    case 'account': { const a = (await client(env).accounts()).find((x) => x.id === b.ig_id); if (!a) return no('アカウントが見つかりません'); await change(env, a, (await settings(env)).ig_id); return json({ ok: true }); }
    case 'pause': await set(env, 'paused', b.on ? '1' : '0'); return json({ ok: true });
    case 'owner': { const { owner, errors } = checkOwner(b); if (errors.length) return no(errors.join('\n')); for (const k in owner) await set(env, k, owner[k]); return json({ ok: true }); }
    case 'rule': {
      const { rule: r, errors } = checkRule(b); if (errors.length) return no(errors.join('\n'));
      const v = Object.values({ ...r, media_ids: JSON.stringify(r.media_ids), keywords: JSON.stringify(r.keywords), reply_texts: JSON.stringify(r.reply_texts) }), k = Object.keys(r);
      if (id) { await run(env, `UPDATE rules SET ${k.map((x) => x + ' = ?').join(', ')} WHERE id = ?`, ...v, id); return json({ id }); }
      return json({ id: (await run(env, `INSERT INTO rules (${k.join(', ')}, since, made) VALUES (${k.map(() => '?').join(', ')}, ?, ?)`, ...v, now, now)).last_row_id });
    }
    // 動かした時刻からあとのコメントだけが対象。「前のコメントにも」のときは7日前まで
    case 'rule/on':
      // 記録の扱いを書いたページ（/privacy）が開けるようになってから動かす
      if (b.on && !(await settings(env)).owner_contact) return no('先に「つなぐ」の「運営者の情報」を入れてください。記録の扱いを書いたページに載ります');
      await run(env, 'UPDATE rules SET is_on = ?, since = CASE WHEN ? THEN ? ELSE since END WHERE id = ?', b.on ? 1 : 0, b.on ? 1 : 0, b.old ? now - 7 * DAY : now, id);
      if (b.on && b.old) { await run(env, 'DELETE FROM seen WHERE id NOT IN (SELECT comment_id FROM people)'); await set(env, 'deep', 'new'); }
      return json({ ok: true });
    case 'rule/delete': await env.DB.batch([env.DB.prepare('DELETE FROM people WHERE rule_id = ?').bind(id), env.DB.prepare('DELETE FROM totals WHERE rule_id = ?').bind(id), env.DB.prepare('DELETE FROM rules WHERE id = ?').bind(id)]); return json({ ok: true });
    // 記録を消してほしいと頼まれたとき。その方の記録を、全部の自動返信から消す
    case 'person/delete': { const p = await one(env, 'SELECT user_id FROM people WHERE id = ?', id); if (!p) return no('見つかりません'); await run(env, 'INSERT INTO stops (user_id, on_, at) VALUES (?, 2, ?) ON CONFLICT(user_id) DO UPDATE SET on_ = 2, at = excluded.at WHERE stops.on_ <> 1', p.user_id, now); await forget(env, 'user_id = ?', p.user_id); return json({ ok: true }); }
    case 'person/gift': case 'person/skip': {
      const p = await one(env, `SELECT * FROM people WHERE id = ? AND state IN ('hand', 'failed', 'unsure', 'waiting')`, id); if (!p) return no('この方は、いま変えられません');
      if (path === 'person/skip') { await run(env, `UPDATE people SET state = 'closed', changed = ? WHERE id = ?`, now, id); return json({ ok: true }); }
      const s = await settings(env), ig = client(env), r = readRule(await one(env, 'SELECT * FROM rules WHERE id = ?', p.rule_id));
      await deliver(env, ig, await accountId(env, ig, s), p, r, null, null, null, now, s);
      const q = await one(env, 'SELECT state, error FROM people WHERE id = ?', id); return q.state === 'done' ? json({ ok: true }) : no(q.error || '送れませんでした');
    }
    case 'upload': { const r = await start(env, b); return json(r, r.error ? 400 : 200); }
    case 'post': {
      const { post: p, errors } = checkPost(b, now);
      for (const f of p.files) { const m = await one(env, 'SELECT ready, type FROM media WHERE id = ?', f); if (!m?.ready) errors.push('画像か動画を、もう一度選んでください'); else if (p.kind === 'reel' && m.type.startsWith('image')) errors.push('リールには動画を選んでください'); else if (p.kind === 'image' && !m.type.startsWith('image')) errors.push('画像を選んでください'); }
      if (errors.length) return no([...new Set(errors)].join('\n'));
      return json({ id: (await run(env, `INSERT INTO posts (kind, caption, files, at, ai, rule_id, state, changed) VALUES (?, ?, ?, ?, ?, ?, 'booked', ?)`, p.kind, p.caption, JSON.stringify(p.files), p.at, p.ai, p.rule_id, now)).last_row_id });
    }
    // 出たかどうか分からないものは、作り直す前に、出ているかを確かめる
    case 'post/retry': return (await run(env, `UPDATE posts SET state = CASE WHEN container <> '' THEN 'publishing' ELSE 'booked' END, children = CASE WHEN container <> '' THEN children END, tries = 0, error = '', at = CASE WHEN container <> '' THEN at ELSE MAX(at, ?) END, changed = ? WHERE id = ? AND state = 'failed'`, now, now, id)).changes ? json({ ok: true }) : no('この投稿は、いま変えられません');
    case 'post/delete': {
      const p = await one(env, 'SELECT * FROM posts WHERE id = ?', id); if (!p) return no('見つかりません');
      if (!(await run(env, `DELETE FROM posts WHERE id = ? AND state <> 'publishing'`, id)).changes) return no('いま投稿しているところなので、消せません');
      await dropFiles(env, JSON.parse(p.files)); return json({ ok: true });
    }
  }
  return no('見つかりません', 404);
}

// 1分ごとの仕事をする場所。ふつうの Worker は無料プランだと1回10ミリ秒までなので、長く計算できる Durable Object で動かす。1つだけ動かすので、仕事が重ならない
export class Runner extends DurableObject {
  async tick() {
    if (this.busy()) return { busy: true };
    // 返事を待つ長さと回数の上限から、30分を超えて続くことはない
    const mine = (this.until = Date.now() + 30 * MIN);
    try { return await tick(this.env); } finally { if (this.until === mine) this.until = 0; }
  }
  busy() { return this.until > Date.now(); }
}
const runner = (env) => env.RUNNER.get(env.RUNNER.idFromName('main'));

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(env, req, url);
      const m = /^\/m\/([0-9a-f]{32}\.\w{3})$/.exec(url.pathname); if (m) { await init(env); return await serve(env, m[1], req, ctx); }
      const g = /^\/g\/(\d+)-([0-9a-f]{16})$/.exec(url.pathname);
      if (g) {
        await init(env);
        // 記録を消したあとも、渡したリンクは開けるようにする
        const r = await one(env, 'SELECT gift_url FROM rules WHERE id = ?', Number(g[1]));
        if (!r?.gift_url) return new Response('このリンクは使えません', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        // リンクの見え方を作るために読みに来る機械は、人が開いた数に入れない
        if (req.method === 'GET' && !/bot|facebookexternalhit|meta-external|crawler|preview/i.test(req.headers.get('User-Agent') || '')) await run(env, 'UPDATE people SET click_at = COALESCE(click_at, ?) WHERE click_key = ?', Date.now(), g[2]);
        return new Response(null, { status: 302, headers: { Location: new URL(r.gift_url).href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }
      if (url.pathname === '/privacy') { await init(env); return privacy(await settings(env)); }
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof IgError) return no(explain(e), 502);
      console.error(e.stack || e.message); return no('ツールの中で止まりました。もう一度試してください', 500);
    }
  },
  async scheduled(_, env, ctx) { ctx.waitUntil(runner(env).tick()); },
};
