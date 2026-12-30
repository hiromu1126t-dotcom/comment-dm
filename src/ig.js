// Instagram とのやり取り。鍵は IG_TOKEN からだけ読み、文にも記録にも出さない
const V = 'v27.0';
export class IgError extends Error { constructor(o) { super(o.message); Object.assign(this, o); } }

export function client(env) {
  const host = env.IG_HOST || 'https://graph.facebook.com', key = (env.IG_TOKEN || '').trim();
  const c = {
    calls: 0, max: 44,
    // Cloudflare の無料プランは1回の動作で50回までなので、余裕を残して止める
    room: (n = 1) => c.calls + n <= c.max,
    async call(path, { q, body } = {}) {
      if (!key) throw new IgError({ code: 'no_token', message: '鍵がありません' });
      if (c.calls >= 48) throw new IgError({ code: 'calls', message: '' });
      const u = new URL(`${host}/${V}/${path}`);
      for (const [k, v] of Object.entries(q || {})) u.searchParams.set(k, v);
      c.calls++;
      let r, j;
      try {
        r = await fetch(u, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(25000) });
        j = await r.json();
      } catch (e) { throw new IgError({ code: 'network', status: r?.status, message: '返事がありません' }); }
      if (!r.ok || j.error) { const e = j.error || {}; throw new IgError({ status: r.status, code: e.code, sub: e.error_subcode, message: String(e.error_user_msg || e.message || '').split(key).join('（鍵）').slice(0, 300) }); }
      return j;
    },
    accounts: async () => (await c.call('me/assigned_instagram_accounts', { q: { fields: 'id,username' } })).data || [],
  };
  return c;
}
