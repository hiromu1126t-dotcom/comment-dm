const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)], app = $('#app');
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let S = null, tab = 'rules', edit = null, media = null, tested = null, busy = false;
const say = (m, ng) => { const t = $('#toast'); t.textContent = m; t.className = 'on' + (ng ? ' n' : ''); clearTimeout(say.t); say.t = setTimeout(() => (t.className = ''), ng ? 7000 : 3000); };
async function api(path, body) {
  let r, j; try { r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Tool': '1' }, body: body && JSON.stringify(body) }); j = await r.json(); } catch { throw new Error('つながりませんでした。電波を見て、もう一度押してください'); }
  if (r.status === 401 && path !== 'login') { S = null; login(); throw new Error('もう一度ログインしてください'); }
  if (!r.ok) throw new Error(j.error); return j;
}
const act = async (b, f) => { if (b?.disabled) return; if (b) b.disabled = true; try { await f(); } catch (e) { say(e.message, true); } finally { if (b) b.disabled = false; } };
const when = (t) => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const local = (t) => new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

function login(msg) {
  app.innerHTML = `<form class="login card"><h1>コメントからDM</h1>${msg ? `<p class="note n">${h(msg)}</p>` : ''}<div><label class="l" for="pw">パスワード</label><input class="f" id="pw" type="password" autocomplete="current-password" required></div><button class="btn go">開く</button></form>`;
  $('form').onsubmit = (e) => { e.preventDefault(); act($('.btn'), async () => { await api('login', { password: $('#pw').value }); await load(); if (!S.account) tab = 'link'; draw(); }); };
}
const load = async () => { S = await api('state'); };

const TABS = [['rules', '自動返信'], ['people', 'やり取り'], ['posts', '投稿の予約'], ['link', 'つなぐ']];
function draw() {
  const care = S.people.filter((p) => ['hand', 'failed', 'unsure', 'late'].includes(p.state)).length, late = S.last_tick && S.now - S.last_tick > 5 * 6e4;
  app.innerHTML = `<header><div class="in"><div class="top"><b>コメントからDM</b><span class="sub grow">${S.account ? '@' + h(S.account) : 'まだつないでいません'}</span><button class="btn s" data-a="pause">${S.paused ? '動かす' : '全部を止める'}</button><button class="btn s" data-a="logout">ログアウト</button></div>
    <nav aria-label="画面">${TABS.map(([k, n]) => `<button data-tab="${k}"${tab === k ? ' aria-current="page"' : ''}>${n}${k === 'people' && care ? `（${care}）` : ''}</button>`).join('')}</nav></div></header>
    <main>${S.paused ? '<p class="note a">自動返信を全部止めています。投稿の予約は動きます。</p>' : ''}${late ? `<p class="note a">最後に動いたのは ${when(S.last_tick)} です。Cloudflare の画面で、1分ごとの合図（Cron Triggers）があるかを見てください。</p>` : ''}${S.last_error ? `<p class="note n">${h(S.last_error)}</p>` : ''}${edit ? ruleForm() : { rules, people, posts, link }[tab]()}</main>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { if (edit && !confirmLeave()) return; edit = null; tab = b.dataset.tab; draw(); scrollTo(0, 0); refresh(); }));
  $$('[data-a]').forEach((b) => (b.onclick = () => act(b, () => A[b.dataset.a](Number(b.dataset.id), b))));
  if (edit) wireRule(); else if (tab === 'posts') wirePost(); else if (tab === 'link') $('#of').onsubmit = (e) => { e.preventDefault(); act($('#of .btn'), async () => { await api('owner', { owner_name: $('#oname').value, owner_contact: $('#ocon').value }); await again('保存しました'); }); };
}
// 書きかけがあるときだけ、2回押してもらう
let leave = 0; const confirmLeave = () => { if (!edit.dirty || Date.now() - leave < 4000) return true; leave = Date.now(); say('保存していません。もう一度押すと、保存せずに移ります', true); return false; };
let sure = {}; const twice = (k, m) => { if (Date.now() - (sure[k] || 0) < 5000) return true; sure[k] = Date.now(); say(m, true); return false; };

const STEPS = [['comments', 'コメント'], ['dm', 'DMを送れた'], ['replied', '返信が来た'], ['gift', 'プレゼントを渡した'], ['click', 'リンクを開いた']];
function flow(r) {
  const use = STEPS.filter(([k]) => (r.ask || k !== 'replied') && (r.count_click || k !== 'click')), n = (k) => r.sum[k] || 0;
  // これから送る分は「減った」に数えない
  let low = -1, max = 0; use.forEach(([k], i) => { const d = i ? n(use[i - 1][0]) - n(k) - (k === 'dm' ? n('soon') : 0) : 0; if (d > max) { max = d; low = i; } });
  return `<div class="flow">${use.map(([k, t], i) => `<div class="${i === low ? 'low' : ''}"><b>${n(k)}</b><span>${t}${i === low ? `<br>ここで${max}人減りました` : ''}</span></div>`).join('')}</div>${n('soon') ? `<p class="sub">これからDMを送る方：${n('soon')}人</p>` : ''}${r.ask && r.follow_mode === 'guide' ? `<p class="sub">返信をくれた方のうち、フォロー中の方：${n('follow')}人</p>` : ''}`;
}
const rules = () => `<div class="row"><h1 class="grow">自動返信</h1><button class="btn go" data-a="newRule">新しく作る</button></div>` + (S.rules.map((r) => `<section class="card"><div class="row"><h2 class="grow">${h(r.name)}</h2><span class="pill ${r.is_on ? 'g' : ''}">${r.is_on ? '動いています' : '止まっています'}</span></div>
  <p class="sub">${r.any_word ? 'どんなコメントにも反応' : '反応する言葉：' + r.keywords.map((k) => '「' + h(k) + '」').join(' ')} ／ ${r.scope === 'all' ? 'すべての投稿' : `選んだ投稿 ${r.media_ids.length}件`} ／ ${r.ask ? '返信をもらってから渡す' : 'すぐに渡す'} ／ ${r.follow_mode === 'guide' ? 'フォローの案内あり' : 'フォローの案内なし'}</p>${flow(r)}
  <div class="row">${r.is_on ? `<button class="btn s" data-a="off" data-id="${r.id}">止める</button>` : `<button class="btn s go" data-a="on" data-id="${r.id}">いまから動かす</button><button class="btn s" data-a="onOld" data-id="${r.id}">7日前までのコメントにも送る</button>`}<button class="btn s" data-a="editRule" data-id="${r.id}">直す</button><button class="btn s ng" data-a="delRule" data-id="${r.id}">消す</button></div></section>`).join('') || `<section class="card"><h2>コメントした方に、DMでプレゼントを届けます</h2><p>「新しく作る」から、反応する言葉と、送る文を決めてください。</p></section>`);

const DEF = { name: '', scope: 'all', media_ids: [], any_word: 0, keywords: [], follow_mode: 'guide', ask: 0, count_click: 0, again: 0, gift_url: '',
  reply_texts: ['ありがとうございます！DMをお送りしました。', 'コメントありがとうございます！DMを見てみてください。', 'ありがとうございます！DMが見当たらないときは「リクエスト」の中を見てください。'],
  first_text: 'コメントありがとうございます！\nプレゼントを受け取るには、このメッセージに「OK」と返信してください。',
  follow_text: 'これからも役に立つことを投稿します。よかったら、フォローしてください。',
  gift_text: 'ありがとうございます！\nお約束のプレゼントです。こちらから受け取ってください。' };
const NOTE = '※自動でお送りしています。今後いらない方は「停止」と返信してください。';
const radio = (n, v, now, t, s) => `<label class="opt"><input type="radio" name="${n}" value="${v}"${now === v ? ' checked' : ''}><span>${t}${s ? `<small>${s}</small>` : ''}</span></label>`;
const check = (n, on, t, s) => `<label class="opt"><input type="checkbox" name="${n}"${on ? ' checked' : ''}><span>${t}${s ? `<small>${s}</small>` : ''}</span></label>`;
const area = (n, t, v, rows, s = '') => `<div data-f="${n}"><label class="l" for="${n}">${t}</label><textarea class="f" id="${n}" name="${n}" rows="${rows}">${h(v)}</textarea><p class="hint">${s}</p></div>`;
function ruleForm() {
  const r = edit;
  return `<h1>${r.id ? '自動返信を直す' : '自動返信を作る'}</h1><div class="two"><form id="rf" class="card">
  <div><label class="l" for="name">名前（自分用）</label><input class="f" id="name" name="name" value="${h(r.name)}" maxlength="60" placeholder="例：チェックリストのプレゼント"></div>
  <div><label class="l" for="keywords">反応する言葉</label><input class="f" id="keywords" name="keywords" value="${h(r.keywords.join('、'))}" placeholder="例：チェックリスト、リスト"><p class="hint">「、」で区切ると、100個まで入れられます。ひらがなとカタカナ、文の途中の言葉にも反応します。</p>${check('any_word', r.any_word, 'どんなコメントにも反応する', '投稿に「コメントした方へDMをお送りします」と書いておきます')}</div>
  <fieldset><legend>反応する投稿</legend>${radio('scope', 'all', r.scope, 'すべての投稿', '新しい25件までのコメントを見ます')}${radio('scope', 'pick', r.scope, '投稿を選ぶ')}<div id="pics"></div></fieldset>
  <fieldset><legend>プレゼントの渡し方</legend>${radio('ask', '0', String(r.ask), 'すぐに渡す', '最初のDMで、プレゼントを渡します')}${radio('ask', '1', String(r.ask), '返信をもらってから渡す', '「OK」などの返信が来たら、プレゼントを渡します')}</fieldset>
  <fieldset><legend>フォローの案内</legend>${radio('follow_mode', 'guide', r.follow_mode, '案内する', 'プレゼントのDMの終わりに添えます。プレゼントは、フォローしていない方にも渡します')}${radio('follow_mode', 'none', r.follow_mode, '案内しない')}</fieldset>
  ${area('first_text', '最初のDM', r.first_text, 6, '返信をもらうと、24時間以内に続きのDMを送れます。')}
  ${area('gift_text', 'プレゼントを渡すDM', r.gift_text, 4, '最初のDMの終わりには、「自動でお送りしています」と「停止」の案内が必ず付きます。Instagram の決まりで、止め方を伝えるためです。')}
  ${area('follow_text', 'フォローの案内', r.follow_text, 3)}
  <div><label class="l" for="gift_url">プレゼントのURL</label><input class="f" id="gift_url" name="gift_url" type="url" value="${h(r.gift_url)}" placeholder="https://"><p class="hint">プレゼントのページか、メルマガ・LINEの登録ページを入れます。DMの中で、有料の商品を直接売ることはできません。</p>${check('count_click', r.count_click, 'リンクを開いた人数を数える', 'DMのリンクが、このツールのアドレスに変わります')}</div>
  ${area('reply_texts', 'コメントへの返事', r.reply_texts.join('\n'), 5, '1行に1つ書くと、順番に使います。空にすると、返事はせずにDMだけ送ります。')}
  ${check('again', r.again, '同じ方が何度コメントしても送る')}
  <div class="row"><button class="btn go">保存する</button><button type="button" class="btn" id="back">やめる</button></div></form><aside class="phone" id="pv" aria-label="届き方の見本"></aside></div>`;
}
function readForm() {
  const f = new FormData($('#rf')), g = (k) => String(f.get(k) ?? '');
  return { id: edit.id, name: g('name'), scope: g('scope'), media_ids: edit.media_ids, any_word: f.has('any_word'), keywords: g('keywords').split(/[、,，\n]/).map((x) => x.trim()).filter(Boolean), follow_mode: g('follow_mode'), ask: Number(g('ask')), first_text: g('first_text'), follow_text: g('follow_text'), gift_text: g('gift_text'), gift_url: g('gift_url').trim(), count_click: f.has('count_click'), again: f.has('again'), reply_texts: g('reply_texts').split('\n').map((x) => x.trim()).filter(Boolean) };
}
function wireRule() {
  const form = $('#rf');
  const show = () => {
    const r = readForm(), word = r.any_word ? 'ほしいです' : r.keywords[0] || '（反応する言葉）', url = r.gift_url || '（プレゼントのURL）', b = (t, me) => `<p class="bub${me ? '' : ' me'}">${h(t)}</p>`;
    $('[data-f=first_text]').hidden = !r.ask; $('[data-f=follow_text]').hidden = r.follow_mode === 'none';
    $('#pv').innerHTML = `<h3>届き方の見本</h3><p class="sub">コメント</p>${b(word, 1)}${r.reply_texts[0] ? b(r.reply_texts[0]) : ''}<p class="sub">DM</p>` + (r.ask ? b(r.first_text + '\n\n' + NOTE) + b('OK', 1) : '') + b([r.gift_text, url, r.follow_mode === 'guide' ? r.follow_text : '', r.ask ? '' : NOTE].filter(Boolean).join('\n\n')) + (r.ask && r.follow_mode === 'guide' ? '<p class="sub">フォロー中の方には、フォローの案内を付けません。</p>' : '');
    if (r.scope === 'pick') pics(); else { $('#pics').innerHTML = ''; delete $('#pics').dataset.on; }
  };
  form.oninput = (e) => {
    edit.dirty = true;
    if (e.target.name === 'pic') { edit.media_ids = e.target.checked ? [...edit.media_ids, e.target.value] : edit.media_ids.filter((x) => x !== e.target.value); return; }
    show();
  };
  form.onsubmit = (e) => { e.preventDefault(); act($('.btn.go', form), async () => { const b = readForm(); await api('rule', b); edit = null; await load(); draw(); scrollTo(0, 0); say(b.id ? '保存しました' : '保存しました。「いまから動かす」を押すと始まります'); }); };
  $('#back').onclick = () => { if (confirmLeave()) { edit = null; draw(); } };
  show();
}
async function pics() {
  const box = $('#pics'); if (box.dataset.on && media) return; box.dataset.on = 1;
  if (!media) { box.innerHTML = '<p class="sub">投稿を読んでいます…</p>'; try { media = await api('media'); } catch (e) { box.innerHTML = `<p class="note n">${h(e.message)}</p>`; delete box.dataset.on; return; } }
  if (!$('#pics') || $('[name=scope]:checked')?.value !== 'pick') return delete box.dataset.on;
  const gone = edit.media_ids.filter((x) => !media.some((m) => m.id === x));
  $('#pics').innerHTML = `<div class="pics">${media.map((m) => `<label><img loading="lazy" alt="" referrerpolicy="no-referrer" src="${h(m.thumbnail_url || (m.media_type === 'VIDEO' ? '' : m.media_url) || '')}"><input type="checkbox" name="pic" value="${h(m.id)}"${edit.media_ids.includes(m.id) ? ' checked' : ''} aria-label="${h((m.caption || '文のない投稿').slice(0, 40))}"><small>${h((m.caption || when(m.timestamp)).slice(0, 22))}</small></label>`).join('')}</div><p class="hint">新しい30件です。${gone.length ? `ほかに、前の投稿を${gone.length}件選んでいます。` : ''}これから出す投稿は、「投稿の予約」でこの自動返信を選べます。</p>`;
}

const ST = { new: ['これから送ります', ''], sending: ['送っています', ''], waiting: ['返信を待っています', ''], done: ['渡しました', 'g'], hand: ['手で返してください', 'a'], unsure: ['届いたか見てください', 'a'], failed: ['送れませんでした', 'n'], late: ['期限を過ぎました', 'n'], closed: ['終わりにしました', ''], stopped: ['停止の希望がありました', ''] };
const people = () => `<h1>やり取り</h1><p class="sub">「停止」と返信した方には、以後の自動のDMを送りません。記録は、最後の動きから90日で自動で消えます。</p><section class="card"><div>${S.people.sort((a, b) => (ST[b.state][1] === 'a' || ST[b.state][1] === 'n') - (ST[a.state][1] === 'a' || ST[a.state][1] === 'n') || b.comment_at - a.comment_at).map((p) => `<div class="item"><div class="grow"><div class="row"><b>@${h(p.username || '名前なし')}</b><span class="pill ${ST[p.state][1]}">${ST[p.state][0]}</span>${p.follow === 1 ? '<span class="pill g">フォロー中</span>' : p.follow === 0 ? '<span class="pill">まだフォローしていません</span>' : ''}</div><p class="sub">${when(p.comment_at)}「${h(p.comment_text)}」</p>${p.error ? `<p class="sub">${h(p.error)}</p>` : ''}</div>${['hand', 'failed', 'unsure'].includes(p.state) ? `<div class="row"><button class="btn s" data-a="gift" data-id="${p.id}">プレゼントを送る</button><button class="btn s" data-a="skip" data-id="${p.id}">終わりにする</button></div>` : ''}<button class="btn s" data-a="forget" data-id="${p.id}">記録を消す</button></div>`).join('') || '<p>まだコメントがありません。自動返信を動かすと、ここに出ます。</p>'}</div></section>`;

const PS = { booked: ['予約しました', ''], making: ['用意しています', ''], ready: ['用意できました', ''], publishing: ['投稿しています', ''], done: ['投稿しました', 'g'], failed: ['投稿できませんでした', 'n'] }, KIND = { reel: 'リール', image: '画像1枚', carousel: '画像・動画を複数', story: 'ストーリーズ' };
const posts = () => `<h1>投稿の予約</h1><form id="pf" class="card"><fieldset><legend>種類</legend>${Object.entries(KIND).map(([k, t], i) => `<label class="opt" style="display:inline-flex;margin-right:18px"><input type="radio" name="kind" value="${k}"${i ? '' : ' checked'}><span>${t}</span></label>`).join('')}</fieldset>
  <div><label class="l" for="file">画像・動画</label><input class="f" id="file" type="file"><p class="hint" id="fh"></p></div>
  <div data-c><label class="l" for="caption">投稿の文</label><textarea class="f" id="caption" rows="6" maxlength="2200"></textarea></div>
  <div><label class="l" for="at">日時</label><input class="f" id="at" type="datetime-local" value="${local(Date.now() + 36e5)}" required></div>
  <div data-c><label class="l" for="rule">この投稿につける自動返信</label><select class="f" id="rule"><option value="">つけない</option>${S.rules.filter((r) => r.scope === 'pick').map((r) => `<option value="${r.id}">${h(r.name)}</option>`).join('')}</select><p class="hint">「投稿を選ぶ」にした自動返信を選べます。「すべての投稿」の自動返信は、選ばなくても反応します。</p></div>
  <section class="notes"><h2>投稿の注意点</h2><ul>
    <li>コメントした方に DM を送る投稿には、「コメントした方へ、DM でお送りします」と書きます。</li>
    <li>コメントしなくても、プロフィールのリンクから同じプレゼントを受け取れることも書きます。</li>
    <li>「フォローした方だけに渡します」と書いたり、友だちのタグ付けやシェアを条件にしたりしません。</li>
    <li>仕事の投稿には、許可のある曲だけを使います。</li>
    <li>人の写真・動画・文を、許可なく使いません。</li>
    <li>「必ず稼げる」「だれでも楽に月100万円」のように、楽に大金を得られると言いません。</li>
    <li>企業から報酬や商品を受け取って出す投稿は、ここで予約せず、Instagram のアプリで「タイアップ」の表示を付けて出します。</li>
  </ul></section>
  ${check('ai', false, 'AIで作った画像・動画として表示する', '本物の写真や映像のように見えるもの、人が話しているように聞こえる声を、AIで作ったり大きく変えたりしたときは、必ずチェックを入れます')}<button class="btn go">予約する</button></form>
  <section class="card"><h2>予約と、投稿したもの</h2><div>${S.posts.map((p) => `<div class="item"><div class="grow"><div class="row"><b>${when(p.at)}</b><span class="pill ${PS[p.state][1]}">${PS[p.state][0]}</span><span class="sub">${KIND[p.kind]}</span></div><p class="sub">${h(p.caption.slice(0, 80))}</p>${p.error ? `<p class="sub">${h(p.error)}</p>` : ''}${/^https:\/\/www\.instagram\.com\//.test(p.permalink) ? `<a href="${h(p.permalink)}" target="_blank" rel="noopener">Instagramで見る</a>` : ''}</div><div class="row">${p.state === 'failed' ? `<button class="btn s" data-a="retry" data-id="${p.id}">もう一度出す</button>` : ''}<button class="btn s ng" data-a="delPost" data-id="${p.id}">${p.state === 'done' ? '一覧から消す' : '予約を消す'}</button></div></div>`).join('') || '<p>まだ予約はありません。</p>'}</div></section>`;
// Instagram の画像は JPEG だけなので、ここで直す
async function toJpeg(f) {
  if (!f.type.startsWith('image/')) return f;
  const b = await createImageBitmap(f).catch(() => { throw new Error('この画像は開けません。JPEG か PNG にしてください'); }), k = Math.min(1, 1440 / b.width), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob((z) => ok(new File([z], 'a.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.92));
}
async function upload(f, tell) {
  f = await toJpeg(f); const m = await api('upload', { type: f.type, size: f.size });
  for (let i = 0; i < m.chunks; i++) { tell(Math.round((i / m.chunks) * 100)); const r = await fetch(`/api/upload/${m.id}/${i}`, { method: 'PUT', headers: { 'X-Tool': '1' }, body: f.slice(i * m.part, (i + 1) * m.part) }).catch(() => null); if (!r?.ok) throw new Error((await r?.json().catch(() => null))?.error || '送っている途中で切れました。もう一度押してください'); }
  return m.id;
}
function wirePost() {
  const form = $('#pf'), file = $('#file');
  const kind = () => { const k = $('[name=kind]:checked').value; file.multiple = k === 'carousel'; file.accept = k === 'reel' ? 'video/mp4,video/quicktime' : k === 'image' ? 'image/*' : 'image/*,video/mp4,video/quicktime'; $('#fh').textContent = { reel: '縦の動画（9:16）。MP4 か MOV で300MBまで。', image: '縦横の比は 4:5 から 1.91:1 まで。', carousel: '2〜20個を選びます。選んだ順に並びます。', story: '縦の画像か動画（9:16）。' }[k]; $$('[data-c]').forEach((x) => (x.hidden = k === 'story')); };
  $$('[name=kind]').forEach((x) => (x.onchange = () => { file.value = ''; kind(); })); kind();
  form.onsubmit = (e) => { e.preventDefault(); const b = $('.btn.go', form); act(b, async () => {
    const fs = [...file.files], k = $('[name=kind]:checked').value; if (!fs.length) throw new Error('画像か動画を選んでください'); if (k === 'carousel' && (fs.length < 2 || fs.length > 20)) throw new Error('画像か動画を2〜20個選んでください');
    const at = new Date($('#at').value).getTime(); if (!(at > Date.now() - 6e4)) throw new Error('日時は、これからの時刻にしてください');
    const p = { kind: k, caption: k === 'story' ? '' : $('#caption').value, at, ai: $('[name=ai]').checked, rule_id: k === 'story' ? null : $('#rule').value };
    busy = true; try { const ids = []; for (const [i, f] of fs.entries()) ids.push(await upload(f, (n) => (b.textContent = `送っています（${i + 1}/${fs.length}）${n}%`))); await api('post', { ...p, files: ids }); } finally { busy = false; b.textContent = '予約する'; }
    await load(); if (!edit) draw(); say('予約しました'); }); };
}

const link = () => `<h1>つなぐ</h1><section class="card"><h2>${S.account ? '@' + h(S.account) + ' につないでいます' : 'Instagram につながっているかを確かめます'}</h2><p>押すと、5つのことを順に確かめます。コメントやDMは送りません。</p><button class="btn go" data-a="check">確かめる</button>
  ${tested ? `<ul class="steps">${tested.steps.map((x) => `<li><span class="pill ${x.ok ? 'g' : 'n'}">${x.ok ? 'できました' : 'まだです'}</span><div><b>${h(x.name)}</b>${x.note ? `<p class="sub">${h(x.note)}</p>` : ''}</div></li>`).join('')}</ul>${tested.accounts.length > 1 ? `<div><label class="l" for="acc">使うアカウント</label><div class="row"><select class="f grow" id="acc">${tested.accounts.map((a) => `<option value="${h(a.id)}"${a.username === S.account ? ' selected' : ''}>@${h(a.username)}</option>`).join('')}</select><button class="btn" data-a="account">これを使う</button></div></div>` : ''}` : ''}</section>
  <form class="card" id="of"><h2>運営者の情報</h2><p>コメントした方の記録をどう扱うかを書いたページに載ります。このページは、だれでも開けます。</p><div><label class="l" for="oname">名前（会社名・屋号・お名前）</label><input class="f" id="oname" value="${h(S.owner_name)}" maxlength="100"></div><div><label class="l" for="ocon">連絡先（メールか、問い合わせページのURL）</label><input class="f" id="ocon" value="${h(S.owner_contact)}" maxlength="200"></div><div class="row"><button class="btn">保存する</button>${S.owner_contact ? '<a href="/privacy" target="_blank" rel="noopener">プライバシーポリシーを開く</a>' : ''}</div>${S.owner_contact ? `<p class="hint pre">次のアドレスを、Meta のアプリの設定の「プライバシーポリシーのURL」と「データの削除手順URL」に入れます。\n${h(location.origin)}/privacy</p>` : ''}</form>
  <section class="card"><h2>いますぐ見に行く</h2><p>ふだんは1分ごとに、新しいコメントと返信を自動で見に行きます。試すときは、ここを押すとすぐに動きます。</p><div class="row"><button class="btn" data-a="tick">いますぐ動かす</button><span class="sub">${S.last_tick ? '最後に動いた時刻：' + when(S.last_tick) : 'まだ動いていません'}</span></div></section>`;

const again = async (m) => { await load(); if (edit && $('#rf')) edit = { ...edit, ...readForm() }; draw(); if (m) say(m); };
const A = {
  logout: async () => { await api('logout', {}); S = null; edit = null; login(); }, pause: async () => { const on = !S.paused; await api('pause', { on }); await again(on ? '全部止めました' : '動かしました'); },
  newRule: () => { edit = { ...structuredClone(DEF) }; draw(); scrollTo(0, 0); }, editRule: (id) => { edit = structuredClone(S.rules.find((r) => r.id === id)); draw(); scrollTo(0, 0); },
  on: async (id) => { await api('rule/on', { id, on: true }); await again('動かしました。これからのコメントに送ります'); }, off: async (id) => { await api('rule/on', { id, on: false }); await again('止めました'); },
  onOld: async (id) => { if (!twice('o' + id, '7日前までの、言葉が合うコメント全部にDMを送ります。よければ、もう一度押してください')) return; await api('rule/on', { id, on: true, old: true }); await again('動かしました。前のコメントから順に送ります'); },
  delRule: async (id) => { if (!twice('r' + id, 'この自動返信と、やり取りの記録が消えます。元には戻せません。消すときは、もう一度押してください')) return; await api('rule/delete', { id }); await again('消しました'); },
  gift: async (id) => { await api('person/gift', { id }); await again('送りました'); }, skip: async (id) => { await api('person/skip', { id }); await again(); },
  forget: async (id) => { if (!twice('f' + id, 'この方の記録を全部消します。元には戻せません。消すときは、もう一度押してください')) return; await api('person/delete', { id }); await again('消しました'); },
  retry: async (id) => { await api('post/retry', { id }); await again('もう一度出します'); }, delPost: async (id) => { if (!twice('p' + id, '一覧から消えます（Instagram に出た投稿は残ります）。もう一度押してください')) return; await api('post/delete', { id }); await again('消しました'); },
  check: async () => { tested = await api('check', {}); await again(); }, account: async () => { await api('account', { ig_id: $('#acc').value }); media = null; tested = await api('check', {}); await again('つなぎました'); },
  tick: async () => { const r = await api('tick', {}); await again(r.busy ? 'いま動いているところです' : r.waiting ? '回数の上限に届いたので、少し休んでいます' : '見に行きました'); },
};
// 書いている途中の画面は、かってに描き直さない
async function refresh() { if (!S || edit || busy || document.hidden) return; try { const t = tab; await load(); if (!edit && tab === t && !['posts', 'link'].includes(t)) draw(); } catch {} }
setInterval(refresh, 20000);
addEventListener('beforeunload', (e) => { if (edit?.dirty || busy) e.preventDefault(); });
load().then(() => { if (!S.account) tab = 'link'; draw(); }).catch((e) => { if (!$('form')) login(e.message); });
