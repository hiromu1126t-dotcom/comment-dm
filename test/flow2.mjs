// 一度にたくさん来たとき、返事が切れたとき、アカウントを変えたときなど、取りこぼしと二重の送信がないかを通す
import { G, ME, U, PW, api, tick, st, comment, say, to, person, ok, iso, go, assert, base, cookies, hurry } from './mock.mjs';
const z = (n) => new Promise((r) => setTimeout(r, n));
await go(async () => {
  await api('login', { password: PW }); await api('check', {}); await api('owner', { owner_name: '試し', owner_contact: 'https://example.com/' });
  G.media = [{ id: '1', timestamp: iso(), list: [] }, { id: '2', timestamp: iso(), list: [] }];
  const r1 = (await api('rule', base)).id; await api('rule/on', { id: r1, on: true });
  for (let i = 0; i < 330; i++) comment('1', i % 60 === 59 ? ME : String(7000 + i), 'チェックリスト'); const t0 = G.reads; await tick(); assert.ok(G.reads - t0 <= 48, '呼び出し ' + (G.reads - t0));
  for (let i = 0; i < 3; i++) await tick(); assert.equal((await st()).rules[0].sum.comments, 325); ok('自分のコメントが混ざった330件を、取りこぼさずに受け取る');
  G.media.push({ id: '4', timestamp: iso(), list: [] }); for (let i = 0; i < 90; i++) comment('4', String(6000 + i), 'チェックリスト'); G.fail.page = 1; await tick(); assert.match((await st()).last_error, /コメント：/); await tick(); assert.equal((await st()).rules[0].sum.comments, 415); G.media.pop(); ok('途中で通信が切れても、続きから読む');
  await api('rule/on', { id: r1, on: false }); const deep = await api('rule', { ...base, name: '前のコメント', scope: 'pick', media_ids: ['2'], ask: 0 });
  for (let i = 0; i < 130; i++) comment('2', String(8000 + i), 'チェックリスト', Date.now() - 36e5 + i * 1000); await api('rule/on', { id: deep.id, on: true, old: true }); await tick(); await tick();
  assert.equal((await st()).rules.find((x) => x.id === deep.id).sum.comments, 130); await api('rule/on', { id: deep.id, on: false }); ok('「7日前までのコメントにも送る」で、130件全部を受け取る');
  for (const x of [r1, deep.id]) await api('rule/delete', { id: x });
  G.media.push({ id: '3', timestamp: iso(), list: [] }); const r2 = (await api('rule', { ...base, name: '返信', scope: 'pick', media_ids: ['3'], count_click: 0, reply_texts: [] })).id; await api('rule/on', { id: r2, on: true });
  comment('3', '1', 'チェックリスト'); comment('3', '2', 'チェックリスト'); comment('3', '3', 'チェックリスト'); await tick(); assert.equal(to('1').length, 1); assert.equal(to('2').length, 1); assert.equal(to('3').length, 1);
  await z(1100); for (const w of ['1', '2', '3']) G.follow[w] = true; const at = Date.now(); say('1', '停止', at); say('3', 'OK', at); await z(1100); for (let i = 0; i < 450; i++) say('x' + i, 'こんにちは', Date.now() + 1000);
  for (let i = 0; i < 9; i++) say('1', 'あ' + i, at + 900);
  comment('3', '1', 'チェックリスト'); comment('3', '4', 'チェックリスト', Date.now() + 3000); for (let i = 0; i < 4; i++) await tick();
  assert.equal((await person('1')).state, 'stopped'); assert.equal(to('1').length, 1); assert.equal(to('3').length, 2); assert.equal(to('4').length, 1); ok('やり取りが450件あっても、「停止」と返信を全部読んでから送る');
  say('2', 'OK', Date.now() + 5000); comment('3', '2', 'チェックリスト', Date.now() + 5000); await tick(); await tick(); assert.deepEqual(to('2').map((x) => x.slice(0, 2)), ['最初', 'プレ']); ok('返信とコメントが同時に来ても、最初の DM を2回送らない');
  // 届いたのに返事が切れ、そのあいだに返信が来た
  comment('3', '5', 'チェックリスト'); G.follow['5'] = true; G.fail.dm = { code: 2, status: 500, n: 1, after: true }; await tick(); assert.equal((await person('5')).state, 'new'); await z(1100); say('5', 'OK', Date.now()); await tick(); assert.equal(to('5').length, 1); for (const k in G.convs) if (k[0] === 'x') delete G.convs[k];
  await hurry(); await tick(); assert.equal((await person('5')).state, 'waiting'); await tick(); assert.deepEqual(to('5').map((x) => x.slice(0, 2)), ['最初', 'プレ']); ok('届いたのに返事だけが切れ、そのあいだに返信が来ても、最初の DM は1通だけで、続きを渡す');
  await api('rule/on', { id: r2, on: false });
  // ログインを同時に何度も試す
  const many = await Promise.all(Array.from({ length: 20 }, () => api('login', { password: 'x' }))); assert.equal(many.filter((x) => x.s === 401).length, 8); ok('同時に20回試しても、パスワードを確かめるのは8回まで');
  // 日本語を含むリンクと、記録を消したあとのリンク
  const r4 = (await api('rule', { ...base, name: 'リンク', scope: 'pick', media_ids: ['3'], ask: 0, gift_url: 'https://example.com/資料', reply_texts: [] })).id; await api('rule/on', { id: r4, on: true }); comment('3', '6', 'チェックリスト', Date.now() + 6000); await tick();
  const l = /http:\S+\/g\/\S+/.exec(to('6')[0])[0]; let g = await fetch(l, { redirect: 'manual' }); assert.equal(g.status, 302); assert.equal(g.headers.get('location'), encodeURI('https://example.com/資料')); await api('person/delete', { id: (await person('6')).id }); g = await fetch(l, { redirect: 'manual' }); assert.equal(g.status, 302); ok('日本語のリンクも、記録を消したあとのリンクも開ける');
  assert.equal((await api('rule', { ...base, keywords: Array.from({ length: 101 }, (_, i) => 'a' + i) })).s, 400); ok('多すぎる言葉は、消さずに知らせる');
  // 投稿：出たかどうか分からないまま失敗し、「もう一度出す」を押しても、2回出さない
  const jpg = async () => { const u = await api('upload', { type: 'image/jpeg', size: 3 }); await fetch(`${U}/api/upload/${u.id}/0`, { method: 'PUT', headers: { 'X-Tool': '1', Cookie: cookies() }, body: new Uint8Array(3) }); return u.id; };
  const r3 = (await api('rule', { ...base, name: '予約用', scope: 'pick', media_ids: [], ask: 0 })).id; await api('rule/on', { id: r3, on: true });
  const p1 = (await api('post', { kind: 'image', caption: '同じ文', files: [await jpg()], at: Date.now(), rule_id: r3 })).id; G.media.unshift({ id: '70', caption: '同じ文', timestamp: iso(Date.now() - 864e5), list: [] }); G.fail.pub = 1;
  await tick(); await tick(); assert.equal(G.published.length, 1); G.media.unshift({ id: '71', caption: '同じ文', timestamp: iso(Date.now() + 1000), list: [] }); comment('71', '9', 'チェックリスト', Date.now() + 2000); await tick(); await tick();
  let S = await st(); assert.equal(S.posts.find((x) => x.id === p1).media_id, '71'); assert.equal(G.published.length, 1); assert.equal(to('9').length, 1); ok('同じ文の古い投稿とまちがえない・出た直後のコメントにも送る・2回出さない');
  const p2 = (await api('post', { kind: 'image', caption: '作り直し', files: [await jpg()], at: Date.now() })).id; G.status = 'ERROR'; await tick(); await tick(); assert.equal((await st()).posts.find((x) => x.id === p2).state, 'failed'); delete G.status; const pub = G.published.length;
  G.accounts = [{ id: '200', username: 'other' }]; let c = await api('check', {}); assert.match(c.steps[1].note, /予約が残っています/); assert.equal((await st()).account, 'mine'); ok('予約が残っているあいだは、別のアカウントに変わらない'); delete G.accounts;
  await api('post/retry', { id: p2 }); await tick(); await tick(); await tick(); assert.equal(G.published.length, pub + 1); assert.equal((await st()).posts.find((x) => x.id === p2).state, 'done'); ok('失敗した予約を、もう一度出せる');
  G.accounts = [{ id: '200', username: 'other' }]; await api('check', {}); S = await st(); assert.equal(S.account, 'other'); assert.ok(S.rules.every((x) => !x.is_on)); ok('アカウントを変えると、前の自動返信は止まる');
  // 20個の投稿と古い投稿が重なっても、1回の呼び出しは50回まで
  delete G.accounts; await api('check', {}); G.media.length = 0; const files = []; for (let i = 0; i < 20; i++) files.push(await jpg());
  const r5 = (await api('rule', { ...base, name: '古い投稿', scope: 'pick', media_ids: Array.from({ length: 30 }, (_, i) => String(600 + i)) })).id; await api('rule/on', { id: r5, on: true }); await api('post', { kind: 'carousel', caption: '20個', files, at: Date.now() }); let max = 0;
  for (let i = 0; i < 26; i++) { const n = G.reads; await tick(); max = Math.max(max, G.reads - n); } assert.ok(max <= 48, '呼び出し ' + max); assert.equal((await st()).posts[0].state, 'done'); assert.equal((await st()).last_error, ''); ok('20個の投稿と、古い投稿30件が重なっても、1回の呼び出しは ' + max);
  const both = await Promise.all([api('tick', {}), api('tick', {})]); assert.equal(both.filter((x) => x.busy).length, 1); ok('同時に2つ動かない');
});
