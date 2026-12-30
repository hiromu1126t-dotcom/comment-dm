// にせの Instagram を立て、ツールを手元で動かす。本物には何も送らない
import http from 'node:http'; import { spawn } from 'node:child_process'; import { mkdtempSync, readdirSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import assert from 'node:assert/strict';
const ME = '100', G = { media: [], convs: {}, sent: [], replies: [], follow: {}, contained: {}, published: [], fail: {}, reads: 0 };
const iso = (t = Date.now()) => new Date(t).toISOString().replace(/\.\d+Z/, '+0000'); let seq = 1000;
const mock = http.createServer(async (q, a) => {
  let b = ''; for await (const c of q) b += c; b = b ? JSON.parse(b) : null;
  const u = new URL(q.url, 'http://x'), p = u.pathname.split('/').slice(2), out = (o, s = 200) => { a.writeHead(s, { 'Content-Type': 'application/json' }); a.end(JSON.stringify(o)); }, err = (code, s = 400) => out({ error: { code, message: 'mock ' + code } }, s);
  G.reads++;
  if (q.headers.authorization !== 'Bearer fake-token') return err(190, 401);
  if (p[0] === 'me') return out({ data: G.accounts || [{ id: ME, username: 'mine' }] });
  if (p[0] === ME && p[1] === 'media' && !b) return out({ data: G.media.map((m) => ({ ...m, comments: m.list.length ? { data: [...m.list].reverse().slice(0, 50), paging: m.list.length > 50 ? { next: 'x', cursors: { after: '50' } } : {} } : undefined, list: undefined })) });
  if (p[1] === 'comments' && G.fail.page) { delete G.fail.page; return err(2, 500); }
  if (p[1] === 'comments') { const m = G.media.find((x) => x.id === p[0]), s = Number(u.searchParams.get('after') || 0); return m ? out({ data: [...m.list].reverse().slice(s, s + 50), paging: m.list.length > s + 50 ? { next: 'x', cursors: { after: String(s + 50) } } : {} }) : err(100); }
  if (p[1] === 'conversations') { const s = Number(u.searchParams.get('after') || 0), l = Object.entries(G.convs).map(([w, l]) => ({ id: 'c' + w, updated_time: l.at(-1).created_time, participants: { data: [{ id: ME }, { id: w }] }, messages: { data: [...l].reverse().slice(0, 20) } })).sort((x, y) => Date.parse(y.updated_time) - Date.parse(x.updated_time)); return out({ data: l.slice(s, s + 20), paging: l.length > s + 20 ? { next: 'x', cursors: { after: String(s + 20) } } : {} }); }
  if (p[1] === 'messages') {
    const c = b.recipient.comment_id, who = c ? G.media.flatMap((m) => m.list).find((x) => x.id === c)?.from.id : b.recipient.id;
    if (c && G.sent.some((x) => x.c === c)) return err(10900);
    if (G.fail.dm) { const f = G.fail.dm; if (--f.n <= 0) delete G.fail.dm; if (f.after) G.sent.push({ c, who, text: b.message.text }); return err(f.code, f.status || 400); }
    G.sent.push({ c, who, text: b.message.text }); (G.convs[who] ||= []).push({ id: 'm' + seq++, created_time: iso(), from: { id: ME }, message: b.message.text }); return out({ message_id: 'm' });
  }
  if (p[1] === 'replies') { G.replies.push({ c: p[0], t: b.message }); return out({ id: 'r' }); }
  if (p[1] === 'media' && b) { const id = 'k' + seq++; G.contained[id] = { ...b, n: 0 }; return out({ id }); }
  if (p[1] === 'media_publish') { G.published.push(b.creation_id); G.contained[b.creation_id].done = 1; if (G.fail.pub) { delete G.fail.pub; return err(2, 500); } return out({ id: '900' + G.published.length }); }
  if (p[1] === 'content_publishing_limit') return out({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
  if (G.contained[p[0]]) { const c = G.contained[p[0]]; if (G.status) return out({ status_code: G.status }); return out({ status_code: c.done ? 'PUBLISHED' : c.n++ ? 'FINISHED' : 'IN_PROGRESS' }); }
  if (u.searchParams.get('fields') === 'permalink') return out({ permalink: 'https://www.instagram.com/p/x/' });
  if (p[0] in G.follow) return G.follow[p[0]] === null ? err(230, 403) : out({ is_user_follow_business: G.follow[p[0]] });
  return err(100);
}).listen(0, '127.0.0.1');
await new Promise((r) => mock.once('listening', r));
const port = 20000 + Math.floor(Math.random() * 20000), dir = mkdtempSync(join(tmpdir(), 'igdm-')), PW = 'test-only-' + crypto.randomUUID(), U = `http://127.0.0.1:${port}`;
const w = spawn('npx', ['wrangler', 'dev', '--test-scheduled', '--port', String(port), '--inspector-port', String(port + 1), '--persist-to', dir, '--var', `IG_HOST:http://127.0.0.1:${mock.address().port}`, '--var', 'IG_TOKEN:fake-token', '--var', `ADMIN_PASSWORD:${PW}`], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let log = ''; w.stdout.on('data', (x) => (log += x)); w.stderr.on('data', (x) => (log += x));
let cookie = '';
const api = async (path, body, h = {}) => { const r = await fetch(`${U}/api/${path}`, { method: body ? 'POST' : 'GET', headers: { 'X-Tool': '1', Cookie: cookie, ...h }, body: body && JSON.stringify(body) }); const j = await r.json(); if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]; return { s: r.status, ...(Array.isArray(j) ? { list: j } : j) }; };
const tick = async () => { const r = await api('tick', {}); assert.equal(r.s, 200); return r; }, st = () => api('state');
const comment = (m, who, text, t) => { const id = 'c' + seq++; G.media.find((x) => x.id === m).list.push({ id, text, timestamp: iso(t ?? Date.now() + 1000), from: { id: who, username: 'u' + who } }); return id; };
const say = (who, text, t) => (G.convs[who] ||= []).push({ id: 'm' + seq++, created_time: iso(t ?? Date.now() + 1000), from: { id: who }, message: text });
const to = (who) => G.sent.filter((x) => x.who === who).map((x) => x.text);
const person = async (who) => (await st()).people.find((x) => x.username === 'u' + who);
const ok = (n) => console.log('合格', n);
const wait = async () => { for (let i = 0; ; i++) { try { await fetch(U + '/api/state'); break; } catch { if (i > 100 || /failed to start/.test(log)) throw new Error('ツールが立ち上がりません\n' + log); await new Promise((r) => setTimeout(r, 300)); } } };
const base = { name: '試し', scope: 'all', keywords: ['チェックリスト'], reply_texts: ['送りました'], follow_mode: 'guide', ask: 1, first_text: '最初', follow_text: 'フォロー案内', gift_text: 'プレゼント', gift_url: 'https://example.com/gift', count_click: 1 };
async function go(f) {
  let code = 0;
  try { await wait(); await f(); console.log('全部合格'); } catch (e) { code = 1; console.error('不合格', e.stack, '\n', log.split('\n').filter((l) => /rror/.test(l)).slice(-8).join('\n')); }
  finally { try { process.kill(-w.pid); } catch {} mock.closeAllConnections(); mock.close(); rmSync(dir, { recursive: true, force: true }); process.exit(code); }
}
export { G, ME, U, PW, api, tick, st, comment, say, to, person, ok, iso, go, assert, base };
// 待ち時間を飛ばす
export const hurry = async () => { const { DatabaseSync } = await import('node:sqlite'); for (const f of readdirSync(dir, { recursive: true }).filter((x) => /D1.*\.sqlite$/.test(x))) { const d = new DatabaseSync(join(dir, f)); try { d.exec('PRAGMA busy_timeout = 3000; UPDATE people SET next_at = 0'); } catch {} d.close(); } };
export const cookies = () => cookie;
