// 予約した画像と動画の置き場所。10MB ずつに分けて KV に入れ、投稿するときに Instagram が読みに来る
import { one, run } from './db.js';
export const PART = 10 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

export async function start(env, { type, size }) {
  if (!TYPES[type]) return { error: '画像は JPEG、動画は MP4 か MOV にしてください' };
  if (!(size > 0) || size > (type === 'image/jpeg' ? 8 : 300) * 1024 * 1024) return { error: '大きすぎます。画像は8MB、動画は300MBまでです' };
  const used = (await one(env, 'SELECT COALESCE(SUM(size), 0) AS n FROM media')).n;
  if (used + size > 950 * 1024 * 1024) return { error: '置き場所がいっぱいです（全部で950MBまで）。投稿が終わると自動で空きます。いらない予約を消してください' };
  const id = `${crypto.randomUUID().replace(/-/g, '')}.${TYPES[type]}`, chunks = Math.ceil(size / PART);
  await run(env, 'INSERT INTO media (id, type, size, chunks, made) VALUES (?, ?, ?, ?, ?)', id, type, size, chunks, Date.now());
  return { id, chunks, part: PART };
}
export async function putPart(env, id, n, req) {
  const m = await one(env, 'SELECT * FROM media WHERE id = ? AND ready = 0', id);
  if (!m || !(n >= 0 && n < m.chunks)) return { error: '送る場所が見つかりません' };
  const b = await req.arrayBuffer();
  if (b.byteLength !== (n < m.chunks - 1 ? PART : m.size - PART * (m.chunks - 1))) return { error: '途中で切れました。もう一度選んでください' };
  await env.MEDIA.put(`${id}/${n}`, b);
  if (n === m.chunks - 1) await run(env, 'UPDATE media SET ready = 1 WHERE id = ?', id);
  return { ok: true };
}
export async function dropFiles(env, ids) {
  for (const id of ids) {
    const m = await one(env, 'SELECT chunks FROM media WHERE id = ?', id);
    if (!m) continue;
    for (let i = 0; i < m.chunks; i++) await env.MEDIA.delete(`${id}/${i}`);
    await run(env, 'DELETE FROM media WHERE id = ?', id);
  }
}
export async function serve(env, id, req, ctx) {
  const m = await one(env, 'SELECT * FROM media WHERE id = ? AND ready = 1', id);
  if (!m) return new Response('見つかりません', { status: 404 });
  let a = 0, z = m.size - 1, status = 200;
  const h = { 'Content-Type': m.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  const g = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('Range') || '');
  if (g && (g[1] || g[2])) {
    if (g[1]) { a = Number(g[1]); if (g[2]) z = Math.min(z, Number(g[2])); } else a = Math.max(0, m.size - Number(g[2]));
    if (a > z) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${m.size}` } });
    status = 206; h['Content-Range'] = `bytes ${a}-${z}/${m.size}`;
  }
  h['Content-Length'] = String(z - a + 1);
  if (req.method === 'HEAD') return new Response(null, { status, headers: h });
  const { readable, writable } = new FixedLengthStream(z - a + 1);
  ctx.waitUntil((async () => {
    const w = writable.getWriter();
    try {
      for (let i = Math.floor(a / PART); i <= Math.floor(z / PART); i++) {
        const b = await env.MEDIA.get(`${id}/${i}`, 'arrayBuffer');
        if (!b) throw new Error('part');
        await w.write(new Uint8Array(b, Math.max(0, a - i * PART), Math.min(b.byteLength, z - i * PART + 1) - Math.max(0, a - i * PART)));
      }
      await w.close();
    } catch (e) { await w.abort(e).catch(() => {}); }
  })());
  return new Response(readable, { status, headers: h });
}
