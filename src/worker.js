// Serves two private trackers from one Worker and stores their shared edits
// (status, owner, next step, notes, amount awarded, and the editable "held
// now" table) in Workers KV:
//   grants.williamdeanbtc.com       -> public/index.html, KV keys g:<id>, c:<id>
//   fellowships.williamdeanbtc.com  -> public/fellowships/, KV keys fg:<id>, fc:<id>
// Cloudflare Access sits in front of each hostname, so only people on that
// hostname's Access list reach it. Each site sees only its own pages and data.
const MAX = 20000;
const GRANT_FIELDS = ['status', 'owner', 'next_step', 'note', 'awarded_usd', 'updated_at'];
const CUR_FIELDS = ['category', 'award', 'amount', 'length', 'dates', 'status', 'notes', 'removed', 'updated_at'];

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

function pick(body, fields) {
  const out = {};
  for (const k of fields) {
    if (body[k] === undefined) continue;
    const v = body[k];
    if (typeof v === 'boolean') out[k] = v;
    else out[k] = String(v).slice(0, 2000);
  }
  return out;
}

async function listAll(kv, prefix) {
  const rows = [];
  let cursor;
  do {
    const page = await kv.list({ prefix, cursor });
    const vals = await Promise.all(page.keys.map((k) => kv.get(k.name, 'json')));
    page.keys.forEach((k, i) => { if (vals[i]) rows.push({ ...vals[i], id: k.name.slice(prefix.length) }); });
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return rows;
}

const FELLOWSHIPS_HOST = 'fellowships.williamdeanbtc.com';

// Fellowships pages live under /fellowships/ in the assets; shared files
// (/vendor/) are served as they are.
function fellowshipsAsset(request, url) {
  let path = url.pathname;
  if (!path.startsWith('/vendor/')) {
    path = (path === '/' || path === '/index.html') ? '/fellowships/' : '/fellowships' + path;
  }
  const u = new URL(url); u.pathname = path;
  return new Request(u, request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const fellowships = url.hostname === FELLOWSHIPS_HOST;
    if (fellowships && !request.headers.get('cf-access-jwt-assertion')) {
      // Cloudflare Access adds this header; without it Access isn't set up yet.
      return new Response('This site needs Cloudflare Access turned on first.', { status: 403 });
    }
    if (!url.pathname.startsWith('/api/')) {
      if (fellowships) return env.ASSETS.fetch(fellowshipsAsset(request, url));
      if (url.pathname === '/fellowships' || url.pathname.startsWith('/fellowships/')) return new Response('Not found', { status: 404 });
      return env.ASSETS.fetch(request);
    }
    const pre = fellowships ? 'f' : '';

    if (url.pathname === '/api/state' && request.method === 'GET') {
      const [grants, current] = await Promise.all([listAll(env.STORE, pre + 'g:'), listAll(env.STORE, pre + 'c:')]);
      return json({ grants, current });
    }

    const m = url.pathname.match(/^\/api\/(grants|current)\/([A-Za-z0-9_-]{1,64})$/);
    if (m && request.method === 'PUT') {
      const text = await request.text();
      if (text.length > MAX) return json({ error: 'too large' }, 413);
      let body;
      try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
      if (!body || typeof body !== 'object') return json({ error: 'bad body' }, 400);
      const [, kind, id] = m;
      const row = pick(body, kind === 'grants' ? GRANT_FIELDS : CUR_FIELDS);
      const who = request.headers.get('cf-access-authenticated-user-email');
      if (who) row.updated_by = who;
      await env.STORE.put(pre + (kind === 'grants' ? 'g:' : 'c:') + id, JSON.stringify(row));
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
};
