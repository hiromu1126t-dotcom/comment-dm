// 通信をしない決まりごと。test/core.test.mjs で確かめる
export const DAY = 864e5, MIN = 6e4;

// 全角と半角、大文字と小文字、ひらがなとカタカナ、空白の違いをそろえる
export const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');

export function matchRule(rules, mediaId, text) {
  const t = norm(text);
  const ok = rules.filter((r) => (r.scope === 'all' || r.media_ids.includes(mediaId)) && (r.any_word || r.keywords.some((k) => norm(k) && t.includes(norm(k)))));
  // 投稿を選んだ設定を先に、次に言葉が決まっている設定を先に使う
  return ok.sort((a, b) => (a.scope === 'all') - (b.scope === 'all') || a.any_word - b.any_word || a.id - b.id)[0] || null;
}

export const bytes = (s) => new TextEncoder().encode(s).length;
// 最初の DM に必ず付ける文。自動で送っていることと、止め方を伝える（Meta の決まり）
export const NOTE = '※自動でお送りしています。今後いらない方は「停止」と返信してください。';
export const firstBody = (text) => `${text}\n\n${NOTE}`;
// プレゼントは全員に渡す。フォローは案内だけで、受け取る条件にはしない
export const giftBody = (r, url, follows) => [r.gift_text, url, r.follow_mode === 'guide' && !follows ? r.follow_text : ''].filter(Boolean).join('\n\n');
// 返信が「もう送らないで」か「また送って」かを見る
const STOP = ['停止', '停止希望', '停止して', '停止してください', '停止お願いします', '停止でお願いします', '配信停止', '配信停止希望', 'ストップ', 'stop', 'unsubscribe', '解除', '配信解除', 'やめて', 'やめてください', '不要', '不要です', 'いらない', 'いらないです', 'いりません'].map(norm);
export function wish(text) {
  const t = norm(text).replace(/[「」『』"'。、.,!?・※~〜ー-]/g, '');
  if (STOP.some((x) => x.replace(/ー/g, '') === t) || (t.length <= 30 && /停止(して|希望|お願い|をお願い)|送らないで|送ってこないで|dmしないで|dmは?(いらない|いりません|不要)/.test(t))) return 'stop';
  return ['再開', '再開して', '再開してください', '再開希望'].includes(t) ? 'start' : '';
}
export const pick = (list, seed) => list[Math.abs(seed) % list.length];

export function checkRule(b) {
  const list = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean);
  const r = {
    name: String(b.name || '').trim().slice(0, 60), scope: b.scope === 'pick' ? 'pick' : 'all', media_ids: list(b.media_ids).filter((x) => /^\d+$/.test(x)),
    any_word: b.any_word ? 1 : 0, keywords: list(b.keywords), reply_texts: list(b.reply_texts),
    follow_mode: b.follow_mode === 'none' ? 'none' : 'guide', ask: b.ask ? 1 : 0,
    first_text: String(b.first_text || '').trim(), follow_text: String(b.follow_text || '').trim(), gift_text: String(b.gift_text || '').trim(), gift_url: String(b.gift_url || '').trim(),
    count_click: b.count_click ? 1 : 0, again: b.again ? 1 : 0,
  };
  const e = [];
  if (!r.name) e.push('名前を入れてください');
  if (!r.any_word && !r.keywords.length) e.push('反応する言葉を1つ以上入れてください');
  for (const [n, k, m] of [['反応する言葉', 'keywords', 100], ['コメントへの返事', 'reply_texts', 50], ['選ぶ投稿', 'media_ids', 100]]) if (r[k].length > m) e.push(`${n}は${m}個までにしてください`);
  if (!r.gift_text) e.push('プレゼントを渡す文を入れてください');
  if (r.gift_url) { let u; try { u = new URL(r.gift_url); } catch {} if (!u || u.protocol !== 'https:') e.push('プレゼントのURLは https:// から入れてください'); }
  if (r.ask && !r.first_text) e.push('最初のDMの文を入れてください');
  if (r.follow_mode !== 'none' && !r.follow_text) e.push('フォローの案内の文を入れてください');
  // Instagram の DM は1通 1,000 バイトまで（日本語でおよそ330文字）。数える用のURLの分として80を足して見る
  for (const [n, t] of [['最初のDM', r.ask ? firstBody(r.first_text) : ''], ['プレゼントのDM', (r.ask ? giftBody(r, r.gift_url) : firstBody(giftBody(r, r.gift_url))) + (r.count_click ? ' '.repeat(80) : '')]]) if (bytes(t) > 1000) e.push(`${n}が長すぎます。URLとフォローの案内を合わせて、日本語で270文字くらいまでにしてください`);
  if (r.reply_texts.some((t) => t.length > 300)) e.push('コメントへの返事は300文字までにしてください');
  return { rule: r, errors: e };
}

export function checkPost(b, now) {
  const p = { kind: ['reel', 'image', 'carousel', 'story'].includes(b.kind) ? b.kind : '', caption: String(b.caption || '').trim(), files: (Array.isArray(b.files) ? b.files : []).map(String), at: Number(b.at), ai: b.ai ? 1 : 0, rule_id: Number(b.rule_id) || null };
  const e = [];
  if (!p.kind) e.push('投稿の種類を選んでください');
  if (p.kind === 'carousel' ? p.files.length < 2 || p.files.length > 20 : p.files.length !== 1) e.push(p.kind === 'carousel' ? '画像か動画を2〜20個選んでください' : '画像か動画を1つ選んでください');
  if (!Number.isFinite(p.at) || p.at < now - MIN) e.push('日時は、これからの時刻にしてください');
  if ([...p.caption].length > 2200) e.push('文は2,200文字までにしてください');
  if ((p.caption.match(/[#＃][^\s#＃]+/g) || []).length > 30) e.push('ハッシュタグは30個までにしてください');
  return { post: p, errors: e };
}

// Meta から返る番号を、次にすることが分かる文にする
export function explain(e) {
  const c = e.code, s = e.status;
  if (c === 190) return '鍵が使えなくなっています。Meta の画面で鍵を作り直し、Cloudflare の IG_TOKEN に入れ直してください。';
  if ([4, 17, 32, 613, 80002, 80006].includes(c) || s === 429) return 'Instagram の回数の上限に届きました。10分ほど待ってから自動で続けます。';
  if (c === 10900) return 'このコメントには、もう DM を送っています。';
  if (c === 200 || c === 10 || c === 3) return '許可が足りません。Instagram のアプリの「メッセージへのアクセスを許可」がオンか、Meta のアプリの許可がそろっているかを見てください。';
  if (c === 'no_account') return 'つないだ Instagram が見つかりません。鍵を作るときに、Instagram のアカウントを選んだかを見てください。';
  if (c === 'booked') return '前のアカウントの予約が残っています。「投稿の予約」で消してから、アカウントを変えてください。';
  if (c === 'many') return '「つなぐ」の画面で「確かめる」を押し、使うアカウントを選んでください。';
  if (c === 'late') return '出たかどうかを、1時間たっても確かめられませんでした。';
  if (c === 'busy') return 'いま動いているところです。1分ほど待ってから、もう一度押してください。';
  if (c === 'calls') return '1回に見に行ける回数を使い切りました。次の回で続けます。';
  if (c === 'no_token') return '鍵（IG_TOKEN）がまだ入っていません。';
  if (e.sub === 2207042) return '24時間に投稿できる件数に届きました。時間をあけて、もう一度出してください。';
  if (c === 'network' || s >= 500) return 'Instagram から返事がありませんでした。';
  return `Instagram から断られました（番号 ${c ?? '-'}/${e.sub ?? '-'}）：${e.message}`;
}
export const isLimit = (e) => [4, 17, 32, 613, 80002, 80006].includes(e.code) || e.status === 429;
export const isUnsure = (e) => e.code === 'network' || e.status >= 500 || e.code === 1 || e.code === 2;

export function checkOwner(b) {
  const o = { owner_name: String(b.owner_name || '').trim().slice(0, 100), owner_contact: String(b.owner_contact || '').trim().slice(0, 200) }, e = [];
  if (!o.owner_name) e.push('運営者の名前を入れてください');
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(o.owner_contact) && !/^https:\/\/[^\s<>"]+\.[^\s<>"]+$/.test(o.owner_contact)) e.push('連絡先は、メールアドレスか、https:// で始まる問い合わせページのURLを入れてください');
  return { owner: o, errors: e };
}
