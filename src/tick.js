// 1分ごとの動き：予約の投稿 → 新しいコメントを読む → 返信を読む（停止・プレゼント）→ 新しい方へ DM を送る
import { DAY, MIN, matchRule, giftBody, firstBody, wish, pick, explain, isLimit, isUnsure } from './core.js';
import { client, IgError } from './ig.js';
import { init, all, one, run, stmt, set, readRule } from './db.js';
import { dropFiles } from './media.js';

export async function accountId(env, ig, s) {
  if (s.ig_id) return s.ig_id;
  const l = await ig.accounts();
  if (!l.length) throw new IgError({ code: 'no_account', message: '見つかりません' });
  if (l.length > 1) throw new IgError({ code: 'many', message: '「つなぐ」の画面で、使うアカウントを選んでください' });
  await useAccount(env, l[0], '');
  return l[0].id;
}

// 使うアカウントを決める。別のアカウントに変えるときは、前のアカウントの予約や返信が混ざらないようにする
export async function useAccount(env, a, before) {
  if (before && before !== a.id) {
    // 予約が残っていないときだけ、番号の変更と、前の設定の解除をまとめて行う
    const free = `NOT EXISTS (SELECT 1 FROM posts WHERE state <> 'done')`;
    const [moved] = await env.DB.batch([
      stmt(env, `UPDATE settings SET v = ? WHERE k = 'ig_id' AND ${free}`, a.id), stmt(env, `UPDATE rules SET is_on = 0 WHERE ${free}`),
      stmt(env, `UPDATE people SET state = 'closed' WHERE state IN ('new', 'sending', 'waiting', 'hand', 'failed', 'unsure') AND ${free}`),
      stmt(env, `DELETE FROM settings WHERE k IN ('last_reply_check', 'reply_pass', 'more', 'deep') AND ${free}`),
    ]);
    if (!moved.meta.changes) throw new IgError({ code: 'booked', message: '' });
  }
  await set(env, 'ig_id', a.id); await set(env, 'ig_name', a.username);
}

// index.js の Runner から、いつも1つずつ動く
export async function tick(env) {
  await init(env);
  const now = Date.now();
  // 毎分の読み込みは1回にまとめる
  const [conf, due, on, sent] = await env.DB.batch([
    stmt(env, 'SELECT k, v FROM settings'),
    stmt(env, `SELECT * FROM posts WHERE state IN ('booked', 'making', 'ready', 'publishing') AND at <= ? ORDER BY at LIMIT 3`, now + 5 * MIN),
    stmt(env, 'SELECT * FROM rules WHERE is_on = 1'),
    stmt(env, 'SELECT 1 AS x FROM people WHERE sent_at IS NOT NULL LIMIT 1'),
  ]);
  const errs = [];
  try {
    const s = Object.fromEntries(conf.results.map((x) => [x.k, x.v]));
    if (Number(s.wait_until || 0) > now) return { waiting: true };
    const ig = client(env), id = await accountId(env, ig, s);
    let rules = on.results.map(readRule);
    const part = async (name, max, f) => { ig.max = max; try { await f(); } catch (e) { if (isLimit(e) || e.code === 190 || !(e instanceof IgError)) throw e; errs.push(`${name}：${explain(e)}`); } };
    // 1回に外へ聞ける回数を、順に分け合う
    await part('投稿の予約', 26, () => posts(env, ig, id, now, s, due.results));
    if (s.paused !== '1') {
      await run(env, `UPDATE people SET state = 'unsure', error = '送ったかどうかを確かめられませんでした。Instagram の DM を見てください。', changed = ? WHERE state = 'sending' AND changed < ?`, now, now - 10 * MIN);
      let linking = false;
      if (due.results.length) {
        rules = (await all(env, 'SELECT * FROM rules WHERE is_on = 1')).map(readRule);
        // 出たばかりの投稿に自動返信をつなぎ終えるまで、コメントを読むのを待つ
        linking = !!(await one(env, `SELECT 1 AS x FROM posts WHERE state = 'publishing' AND rule_id IS NOT NULL LIMIT 1`));
      }
      // 「停止」「再開」と返信を先に読み終えてから、コメントを読み、新しい DM を送る
      let read = !sent.results.length;
      if (!read) await part('返信', 32, async () => { read = await replies(env, ig, id, now, s); });
      if (read && rules.length) {
        if (!linking) await part('コメント', 40, () => comments(env, ig, id, now, rules, s));
        await part('DM', 44, () => first(env, ig, id, now, s, rules));
      }
    }
    if (new Date(now).getUTCMinutes() === 7) await clean(env, now);
  } catch (e) {
    if (isLimit(e)) await set(env, 'wait_until', now + 10 * MIN);
    if (!(e instanceof IgError)) console.error(e.stack || e.message);
    errs.push(e instanceof IgError ? explain(e) : 'ツールの中で止まりました。Cloudflare の記録（Logs）を見てください。');
  } finally {
    await run(env, `INSERT INTO settings (k, v) VALUES ('last_error', ?), ('last_tick', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, errs.join('\n'), String(now));
  }
  return { errors: errs };
}

async function comments(env, ig, id, now, rules, s) {
  const F = 'id,text,timestamp,from,username', since = Math.max(Math.min(...rules.map((r) => r.since)), now - 7 * DAY), time = (c) => Date.parse(c.timestamp);
  const media = (await ig.call(`${id}/media`, { q: { fields: `id,timestamp,comments_count,comments.limit(50){${F}}`, limit: '25' } })).data || [];
  // 選んだ投稿が新しい25件に入っていないときは、1つずつ読む。多いときは、毎分ずらして順番に読む
  const older = [...new Set(rules.filter((r) => r.scope === 'pick').flatMap((r) => r.media_ids))].filter((x) => !media.some((m) => m.id === x)), from = older.length > 12 ? (Math.floor(now / MIN) * 4) % older.length : 0;
  // 「7日前までのコメントにも送る」のときは、見たことのあるコメントに当たっても7日前まで読む。left はまだ読んでいない古い投稿
  const left = s.deep === 'new' ? older : JSON.parse(s.deep || '[]').filter((m) => older.includes(m));
  // next は読み切れなかった続き。コメントの記録と一緒に残すので、途中で切れても次の回に続きから読める
  const next = JSON.parse(s.more || '[]'), text = () => (next.length ? JSON.stringify(next) : ''), key = (x) => x.m + ' ' + (x.after || '');
  const add = (x) => { if (!next.some((y) => key(y) === key(x))) next.push(x); }, drop = (x) => { const i = next.indexOf(x); if (i >= 0) next.splice(i, 1); };
  const get = (m, after) => ig.call(`${m}/comments`, { q: { fields: F, limit: '50', ...(after && { after }) } });
  let list = media.map((m) => ({ m: m.id, page: m.comments, deep: s.deep === 'new' }));
  const done = new Set();
  let saved = s.more || '';
  for (const m of [...new Set([...left, ...older.slice(from), ...older.slice(0, from)])].slice(0, 12)) {
    if (!ig.room(4)) break;
    // 消された投稿は番号100で返るので、飛ばす
    try { list.push({ m, page: await get(m), deep: left.includes(m) }); } catch (e) { if (e.code !== 100) throw e; }
    done.add(m);
  }
  for (;;) {
    list = list.filter((x) => { if (x.page?.data?.length) return true; drop(x.src); return false; });
    const fresh = list.map((x) => x.page.data.filter((c) => time(c) >= since && c.from?.id !== id)), ids = fresh.flat().map((c) => c.id);
    const known = new Set(ids.length ? (await all(env, 'SELECT id FROM seen WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))).map((x) => x.id) : []);
    for (const [i, x] of list.entries()) {
      const news = fresh[i].filter((c) => !known.has(c.id)).reverse(), last = fresh[i].at(-1), after = x.page.paging?.next && x.page.paging.cursors?.after;
      drop(x.src);
      // いちばん古いコメントがまだ新しい範囲で、見たことがなければ、次のページへ続く
      if (after && time(x.page.data.at(-1)) >= since && (x.deep || !last || !known.has(last.id))) add({ m: x.m, after, deep: x.deep });
      if (news.length) { const more = text(); await take(env, rules, x.m, news, time, now, more); saved = more; }
    }
    list = [];
    for (const x of next.slice(0, 10)) {
      if (!ig.room(1)) break;
      try { list.push({ m: x.m, page: await get(x.m, x.after), deep: x.deep, src: x }); } catch (e) {
        if (e.code !== 100) throw e;
        // 続きの場所が古くなったときは、その投稿を先頭から読み直す
        drop(x); if (x.after) add({ m: x.m, deep: true });
      }
    }
    if (!list.length) break;
  }
  const rest = left.filter((m) => !done.has(m)), deep = rest.length ? JSON.stringify(rest) : '';
  if (text() !== saved) await set(env, 'more', text());
  if (deep !== (s.deep || '')) await set(env, 'deep', deep);
}

async function take(env, rules, mediaId, list, time, now, more) {
  const hit = list.map((c) => [c, time(c), c.from?.id && matchRule(rules.filter((x) => time(c) >= x.since), mediaId, c.text)]).filter((x) => x[2]);
  const off = new Map(hit.length ? (await all(env, 'SELECT user_id, on_, at FROM stops WHERE on_ > 0 AND user_id IN (SELECT value FROM json_each(?))', JSON.stringify(hit.map(([c]) => c.from.id)))).map((x) => [x.user_id, x]) : []);
  const stopped = (c, at) => { const x = off.get(c.from.id); return x && (x.on_ === 1 || x.at >= at); };
  // 受け取り済みの方には送らない（「何度でも送る」のときは送る）。まだの方がもう一度コメントしたら、新しいコメントから送り直す
  await env.DB.batch([stmt(env, `INSERT INTO settings (k, v) VALUES ('more', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, more), stmt(env, 'INSERT OR IGNORE INTO seen (id, at) SELECT value, ? FROM json_each(?)', now, JSON.stringify(list.map((c) => c.id))), ...hit.filter(([c, at]) => !stopped(c, at)).map(([c, at, r]) => stmt(env, `INSERT INTO people (rule_id, user_id, username, comment_id, comment_text, comment_at, state, changed) VALUES (?, ?, ?, ?, ?, ?, 'new', ?)
    ON CONFLICT(rule_id, user_id) DO UPDATE SET comment_id = excluded.comment_id, comment_text = excluded.comment_text, comment_at = excluded.comment_at, state = 'new', tries = 0, next_at = 0, public_reply = 0, error = NULL, changed = excluded.changed
    WHERE people.state NOT IN ('new', 'sending') AND (people.state <> 'done' OR ?)`, r.id, c.from.id, c.from.username || c.username || '', c.id, String(c.text || '').slice(0, 200), at, now, r.again))]);
}

const say = (ig, id, to, text) => ig.call(`${id}/messages`, { body: { recipient: to, message: { text } } });
const hold = async (env, p, step, now) => (await run(env, `UPDATE people SET state = 'sending', step = ?, changed = ? WHERE id = ? AND state = ?`, step, now, p.id, p.state)).changes === 1;

async function giftText(env, r, p, s, follows) {
  if (!r.gift_url || !r.count_click || !s.origin) return giftBody(r, r.gift_url, follows);
  const key = p.click_key || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  if (!p.click_key) await run(env, 'UPDATE people SET click_key = ? WHERE id = ?', key, p.id);
  return giftBody(r, `${s.origin}/g/${r.id}-${key}`, follows);
}

const late = (env, now) => run(env, `UPDATE people SET state = 'late', error = 'コメントから7日を過ぎたので、DM を送れません。', changed = ? WHERE state = 'new' AND comment_at < ?`, now, now - 7 * DAY);

async function first(env, ig, id, now, s, rules) {
  await late(env, now);
  // DM は1時間750通までなので、1分に12通までにする
  for (const p of await all(env, `SELECT p.* FROM people p JOIN rules r ON r.id = p.rule_id AND r.is_on = 1 WHERE p.state = 'new' AND p.next_at <= ? ORDER BY p.comment_at LIMIT 12`, now)) {
    if (!ig.room(3)) break;
    const r = rules.find((x) => x.id === p.rule_id);
    if (!r) continue;
    const ask = r.ask === 1, text = firstBody(ask ? r.first_text : await giftText(env, r, p, s));
    if (!(await hold(env, p, 'first', now))) continue;
    let t = Date.now();
    try { await say(ig, id, { comment_id: p.comment_id }, text); } catch (e) {
      if (e.code !== 10900) {
        // 1つのコメントに届く DM は1通だけなので、送れたか分からないときも送り直してよい
        const again = isLimit(e) || (isUnsure(e) && p.tries < 4);
        // 届いていたのに返事だけが切れたときのために、最初に送った時刻を残す
        await run(env, 'UPDATE people SET state = ?, tries = tries + ?, sent_at = CASE WHEN ? THEN ? ELSE sent_at END, next_at = ?, error = ?, changed = ? WHERE id = ?', again ? 'new' : 'failed', isLimit(e) ? 0 : 1, isUnsure(e) && !p.tries ? 1 : 0, t, now + (p.tries + 1) * 2 * MIN, explain(e), now, p.id);
        if (isLimit(e) || e.code === 190) throw e;
        continue;
      }
      // もう届いていた。待っているあいだに来た返信も読めるように、返信を読む範囲を戻す
      if (p.tries && p.sent_at) { t = p.sent_at; await run(env, `UPDATE settings SET v = ? WHERE k = 'last_reply_check' AND CAST(v AS INTEGER) > ?`, String(t), t); }
    }
    await run(env, `UPDATE people SET state = ?, sent_at = ?, gift_at = ?, tries = 0, error = NULL, changed = ? WHERE id = ?`, ask ? 'waiting' : 'done', t, ask ? null : t, t, p.id);
    if (r.reply_texts.length) try {
      await ig.call(`${p.comment_id}/replies`, { body: { message: pick(r.reply_texts, p.id) } });
      await run(env, 'UPDATE people SET public_reply = 1 WHERE id = ?', p.id);
    } catch (e) { await run(env, 'UPDATE people SET error = ? WHERE id = ?', 'DM は送れました。コメントへの返事は送れませんでした。' + explain(e), p.id); if (isLimit(e)) throw e; }
  }
}

// 1回で全部読み終えたときだけ true。読み切れなかったら、続きの場所を残して次の回に読む
async function replies(env, ig, id, now, s) {
  const last = Number(s.last_reply_check || 0) || (await one(env, 'SELECT MIN(sent_at) AS t FROM people')).t, until = last - 2 * MIN;
  const pass = s.reply_pass ? JSON.parse(s.reply_pass) : { start: now };
  let after = pass.after, whole = false;
  while (ig.room(3)) {
    let c;
    // 1つのやり取りで中身を読めるのは、新しい20件まで（Instagram の決まり）
    try { c = await ig.call(`${id}/conversations`, { q: { platform: 'instagram', fields: 'id,updated_time,participants,messages.limit(20){id,created_time,from,message}', limit: '20', ...(after && { after }) } }); } catch (e) { if (e.code === 100 && after) { await set(env, 'reply_pass', ''); return false; } throw e; }
    const list = (c.data || []).map((x) => ({ who: x.participants?.data?.find((p) => p.id !== id)?.id, msgs: x.messages?.data || [] })).filter((x) => x.who);
    await stops(env, list, now);
    let full = true;
    for (const p of list.length ? await all(env, `SELECT * FROM people WHERE state = 'waiting' AND next_at <= ? AND user_id IN (SELECT value FROM json_each(?))`, now, JSON.stringify(list.map((x) => x.who))) : []) {
      if (!ig.room(2)) { full = false; break; }
      // 相手本人が、こちらの DM のあとに送った、いちばん新しい返信だけを見る（Instagram の時刻は秒まで）
      const m = list.find((x) => x.who === p.user_id).msgs.filter((y) => y.from?.id === p.user_id && Date.parse(y.created_time) >= p.sent_at - 1000 && y.id !== p.seen_msg).sort((a, b) => Date.parse(b.created_time) - Date.parse(a.created_time))[0];
      if (m) await answer(env, ig, id, p, m, now, s);
    }
    // 送った方のやり取りは一覧の先頭に動くので、次の回は先頭から読み直す（送り終えた方には、もう送らない）
    if (!full) { after = undefined; break; }
    const next = c.paging?.next && c.paging.cursors?.after;
    if (!next || Date.parse(c.data.at(-1)?.updated_time) < until) { whole = true; break; }
    after = next;
  }
  if (whole) await set(env, 'last_reply_check', pass.start);
  if (!whole || s.reply_pass) await set(env, 'reply_pass', whole ? '' : JSON.stringify({ start: pass.start, after }));
  // 何回かに分けて読んだときは、そのあいだに来た「停止」を次の回で読んでから送る
  return whole && !s.reply_pass;
}

async function stops(env, list, now) {
  // 相手本人の返信のうち、いちばん新しい「停止」か「再開」に合わせる
  const w = list.map((x) => ({ who: x.who, ...x.msgs.filter((y) => y.from?.id === x.who).map((y) => ({ at: Date.parse(y.created_time), w: wish(y.message) })).filter((y) => y.w).sort((a, b) => b.at - a.at)[0] })).filter((x) => x.w);
  if (!w.length) return;
  const known = new Set((await all(env, `SELECT DISTINCT user_id FROM people WHERE user_id IN (${w.map(() => '?').join(',')}) UNION SELECT user_id FROM stops WHERE user_id IN (${w.map(() => '?').join(',')})`, ...w.map((x) => x.who), ...w.map((x) => x.who))).map((x) => x.user_id));
  const q = [];
  for (const x of w) if (known.has(x.who)) {
    q.push(stmt(env, 'INSERT INTO stops (user_id, on_, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET on_ = excluded.on_, at = excluded.at WHERE excluded.at > stops.at', x.who, x.w === 'stop' ? 1 : 0, x.at));
    if (x.w === 'stop') q.push(stmt(env, `UPDATE people SET state = 'stopped', error = NULL, changed = ? WHERE user_id = ? AND state <> 'stopped' AND EXISTS (SELECT 1 FROM stops WHERE user_id = people.user_id AND on_ = 1)`, now, x.who));
  }
  if (q.length) await env.DB.batch(q);
}

async function answer(env, ig, id, p, m, now, s) {
  const r = readRule(await one(env, 'SELECT * FROM rules WHERE id = ?', p.rule_id)), at = Date.parse(m.created_time);
  if (!r || !r.is_on) return;
  if (at < now - DAY) return run(env, `UPDATE people SET state = 'late', replied_at = ?, error = '返信から24時間を過ぎたので、自動では送れません。', changed = ? WHERE id = ?`, at, now, p.id);
  // フォロー中の方には、フォローの案内を付けない。読めないときも、プレゼントは渡す
  let follows = null;
  if (r.follow_mode === 'guide') try { follows = (await ig.call(p.user_id, { q: { fields: 'is_user_follow_business' } })).is_user_follow_business === true; } catch (e) { if (isLimit(e) || e.code === 190) throw e; }
  await deliver(env, ig, id, p, r, follows, m.id, at, now, s);
}

export async function deliver(env, ig, id, p, r, follows, msg, at, now, s) {
  const text = await giftText(env, r, p, s, follows);
  if (!(await hold(env, p, 'gift', now))) return;
  try { await say(ig, id, { id: p.user_id }, text); } catch (e) {
    // 続きの DM は2通届くおそれがあるので、送れたか分からないときは自動で送り直さない
    const st = isLimit(e) ? 'waiting' : isUnsure(e) ? 'unsure' : 'failed';
    await run(env, 'UPDATE people SET state = ?, error = ?, changed = ? WHERE id = ?', st, st === 'unsure' ? '送ったかどうかを確かめられませんでした。Instagram の DM を見てください。' : explain(e), now, p.id);
    if (isLimit(e) || e.code === 190) throw e;
    return;
  }
  const t = Date.now();
  await run(env, `UPDATE people SET state = 'done', tries = 0, seen_msg = COALESCE(?, seen_msg), sent_at = ?, replied_at = COALESCE(?, replied_at), follow = COALESCE(?, follow), gift_at = ?, error = NULL, changed = ? WHERE id = ?`, msg, t, at, follows === null ? null : follows ? 1 : 0, t, t, p.id);
}

async function posts(env, ig, id, now, s, due) {
  // 動画の準備に時間がかかるので、5分前から用意を始める
  for (const p of due) {
    if (!ig.room(14)) break;
    const put = (o) => run(env, `UPDATE posts SET ${Object.keys(o).map((k) => k + ' = ?').join(', ')}, changed = ? WHERE id = ?`, ...Object.values(o), now, p.id);
    try { await onePost(env, ig, id, now, s, p, put); } catch (e) {
      if (!(e instanceof IgError)) throw e;
      if (isLimit(e) || e.code === 190) { await put({ error: explain(e) }); throw e; }
      const again = isUnsure(e) && p.tries < 10;
      const maybe = !again && e.code !== 'media' && (await one(env, 'SELECT state FROM posts WHERE id = ?', p.id))?.state === 'publishing';
      await put({ tries: p.tries + 1, error: explain(e) + (maybe ? ' もう出ているかもしれないので、Instagram を見てください。' : ''), ...(again ? {} : { state: 'failed' }), ...(e.code === 'media' && { container: '', children: '[]' }) });
    }
  }
}

async function onePost(env, ig, id, now, s, p, put) {
  const files = JSON.parse(p.files), url = (f) => `${s.origin}/m/${f}`, isV = (f) => /\.(mp4|mov)$/.test(f), src = (f) => (isV(f) ? { video_url: url(f) } : { image_url: url(f) });
  const status = async (c) => ig.call(c, { q: { fields: 'status_code,status' } });
  const bad = (x) => { if (['ERROR', 'EXPIRED'].includes(x.status_code)) throw new IgError({ status: 400, code: 'media', message: x.status || x.status_code }); };
  // 用意を頼んでから1時間たっても終わらないときは、あきらめる
  const slow = (t, out) => { if (now > t + 60 * MIN) throw new IgError({ status: 400, code: out ? 'late' : 'media', message: '準備が1時間たっても終わりませんでした' }); };
  let { state, container } = p, asked = p.changed;
  if (state === 'booked') {
    const base = { ...(p.caption && p.kind !== 'story' && { caption: p.caption }), ...(p.ai && { is_ai_generated: true }) };
    if (p.kind === 'carousel') {
      const kids = JSON.parse(p.children || '[]');
      for (const f of files.slice(kids.length)) { if (!ig.room(2)) return; kids.push((await ig.call(`${id}/media`, { body: { is_carousel_item: true, ...(isV(f) && { media_type: 'VIDEO' }), ...src(f) } })).id); asked = now; await put({ children: JSON.stringify(kids) }); }
      if (!ig.room(kids.length + 1)) return;
      for (const k of kids) { const x = await status(k); bad(x); if (x.status_code !== 'FINISHED') return slow(asked); }
      container = (await ig.call(`${id}/media`, { body: { media_type: 'CAROUSEL', children: kids.join(','), ...base } })).id;
    } else container = (await ig.call(`${id}/media`, { body: { ...(p.kind === 'reel' ? { media_type: 'REELS', share_to_feed: true } : p.kind === 'story' ? { media_type: 'STORIES' } : {}), ...src(files[0]), ...base } })).id;
    asked = now; await put({ state: state = 'making', container });
  }
  if (state === 'making' || state === 'publishing') {
    const x = await status(container);
    // 出す合図のあとで返事が切れたときは、もう出ているかをここで確かめ、2回出さない
    if (x.status_code === 'PUBLISHED') return finish(env, ig, id, p, null, put);
    // 出ていないと分かったときだけ、作り直す
    if (state === 'publishing' && ['ERROR', 'EXPIRED'].includes(x.status_code)) return put({ state: 'booked', container: '', children: '[]' });
    bad(x);
    if (x.status_code !== 'FINISHED') return slow(asked, state === 'publishing');
    await put({ state: state = 'ready' });
  }
  if (state === 'ready' && p.at <= now) {
    if ((await run(env, `UPDATE posts SET state = 'publishing', changed = ? WHERE id = ? AND state = 'ready'`, now, p.id)).changes !== 1) return;
    const r = await ig.call(`${id}/media_publish`, { body: { creation_id: container } });
    await finish(env, ig, id, p, r.id, put);
  }
}

async function finish(env, ig, id, p, mediaId, put) {
  let link = '', error = '';
  // 番号が分からないときは、予約の時刻よりあとに出た、同じ文の、まだつないでいない投稿を探す
  if (!mediaId && p.kind !== 'story') {
    const used = new Set((await all(env, `SELECT media_id FROM posts WHERE media_id <> ''`)).map((x) => x.media_id));
    const hit = ((await ig.call(`${id}/media`, { q: { fields: 'id,caption,timestamp', limit: '10' } })).data || []).filter((m) => (m.caption || '') === (p.caption || '') && Date.parse(m.timestamp) >= p.at - 5 * MIN && !used.has(m.id));
    if (hit.length === 1) mediaId = hit[0].id;
    else if (p.rule_id && p.tries < 5) return put({ tries: p.tries + 1 });
    else if (p.rule_id) error = '投稿は出ましたが、自動返信をつなげませんでした。「自動返信」の「直す」で、この投稿を選んでください。';
  }
  if (mediaId) try { link = (await ig.call(mediaId, { q: { fields: 'permalink' } })).permalink || ''; } catch {}
  // 予約のときに選んだ自動返信を、出た投稿につなぐ
  if (p.rule_id && mediaId) {
    const r = readRule(await one(env, 'SELECT * FROM rules WHERE id = ?', p.rule_id));
    if (r && r.scope === 'pick' && !r.media_ids.includes(mediaId)) await run(env, 'UPDATE rules SET media_ids = ? WHERE id = ?', JSON.stringify([...r.media_ids, mediaId]), r.id);
  }
  await put({ state: 'done', media_id: mediaId || '', permalink: link, error });
  await dropFiles(env, JSON.parse(p.files));
}

// コメントした方の記録は、最後の動きから90日で消す。人数だけを足して残す
export const KEEP = 90;
export async function forget(env, where, ...a) {
  await env.DB.batch([
    stmt(env, `INSERT INTO totals (rule_id, comments, dm, replied, follow, gift, click) SELECT rule_id, COUNT(*), COUNT(sent_at), COUNT(replied_at), COALESCE(SUM(follow = 1), 0), COUNT(gift_at), COUNT(click_at) FROM people WHERE ${where} GROUP BY rule_id
      ON CONFLICT(rule_id) DO UPDATE SET comments = comments + excluded.comments, dm = dm + excluded.dm, replied = replied + excluded.replied, follow = follow + excluded.follow, gift = gift + excluded.gift, click = click + excluded.click`, ...a),
    stmt(env, `DELETE FROM people WHERE ${where}`, ...a),
  ]);
}

async function clean(env, now) {
  await late(env, now);
  await forget(env, 'changed < ?', now - KEEP * DAY);
  await run(env, 'DELETE FROM seen WHERE at < ?', now - 9 * DAY);
  await run(env, 'DELETE FROM stops WHERE on_ = 2 AND at < ?', now - 8 * DAY);
  await run(env, 'DELETE FROM logins WHERE until < ?', now - DAY);
  const used = new Set((await all(env, `SELECT files FROM posts WHERE state <> 'done'`)).flatMap((x) => JSON.parse(x.files)));
  await dropFiles(env, (await all(env, 'SELECT id FROM media WHERE made < ?', now - 2 * DAY)).map((x) => x.id).filter((x) => !used.has(x)));
}
