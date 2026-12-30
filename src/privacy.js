// だれでも開ける「記録の扱い」のページ。このアドレスを Meta のアプリの設定に入れる
import { KEEP } from './tick.js';
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export function privacy(s) {
  const top = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  if (!s.owner_name || !s.owner_contact) return new Response('まだ用意されていません', { status: 404, headers: { ...top, 'Content-Type': 'text/plain; charset=utf-8' } });
  const c = s.owner_contact, link = `<a href="${h(c.startsWith('https://') ? c : 'mailto:' + c)}">${h(c)}</a>`, at = s.ig_name ? `Instagram の @${h(s.ig_name)} ` : 'Instagram ';
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>プライバシーポリシー</title><link rel="stylesheet" href="/style.css"></head><body><main class="doc">
<h1>プライバシーポリシー</h1><p>${h(s.owner_name)}は、${at}の投稿にコメントした方へ、DM を自動で送っています。そのときに預かる情報の扱いは、次のとおりです。</p>
<h2>預かる情報</h2><ul><li>コメントした方の Instagram のユーザーネームと番号</li><li>コメントの文と日時</li><li>DM を送った日時、返信があった日時、フォロー中かどうか</li><li>DM の中のリンクを開いた日時（数えているときだけ）</li></ul><p>DM の返信は、続きの DM を送るためと、停止の希望を受け取るために読みます。返信の文は保存しません。</p>
<h2>使いみち</h2><p>コメントした方に、案内したものを DM で届けるためと、届いた人数を数えるために使います。ほかの目的には使わず、売ることも、人に渡すこともありません。</p>
<h2>預ける先</h2><p>情報は、Cloudflare, Inc. のサーバーに保存します。DM の送受信には、Meta Platforms, Inc. の Instagram を使います。</p>
<h2>保存する期間</h2><p>最後のやり取りから${KEEP}日で、自動で消します。</p>
<h2>DM を止めたいとき</h2><p>届いた DM に「停止」と返信してください。以後は自動の DM を送りません。送らないようにするため、番号だけを残します。また受け取りたいときは「再開」と返信してください。</p>
<h2>情報を消してほしいとき</h2><p>下の連絡先に、Instagram のユーザーネームを添えてお知らせください。確かめたうえで消します。</p>
<h2>連絡先</h2><p>${h(s.owner_name)}<br>${link}</p></main></body></html>`, { headers: top });
}
