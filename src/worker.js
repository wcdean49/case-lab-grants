// Serves the tracker and stores the shared edits (status, owner, next step,
// notes, amount awarded, and current-funding cells) in Workers KV.
// Cloudflare Access sits in front of the whole site, so only people on the
// Access list reach any of this.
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

// ---- Weekly email -------------------------------------------------------
// The weekly update writes public/data/weekly.json. On the cron in
// wrangler.jsonc this Worker emails it once per week to ALERT_TO.
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SITE = 'https://grants.williamdeanbtc.com';

async function weekly(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/data/weekly.json'));
  if (!r.ok) return null;
  return r.json();
}

function buildEmail(w) {
  const sections = [['New grants found', w.new], ['Changed', w.changed], ['Deadlines moved to the next cycle', w.rolled_forward], ['Removed', w.removed]]
    .filter(([, l]) => Array.isArray(l) && l.length);
  const n = (w.new || []).length;
  const subject = n ? `${n} new grant${n === 1 ? '' : 's'} for the Case Lab (week of ${w.week})` : `Case Lab grants: weekly update (week of ${w.week})`;
  let html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.45;color:#1f1e1b">`;
  html += `<h2 style="font-weight:600">Case Lab grants: week of ${esc(w.week)}</h2>`;
  if (w.summary) html += `<p>${esc(w.summary)}</p>`;
  if (!sections.length) html += `<p>No new grants or changes this week.</p>`;
  let text = `Case Lab grants: week of ${w.week}\n\n${w.summary ? w.summary + '\n\n' : ''}`;
  for (const [title, list] of sections) {
    html += `<h3 style="margin:18px 0 6px">${esc(title)} (${list.length})</h3><ul style="padding-left:20px;margin:0">`;
    text += `${title} (${list.length})\n`;
    for (const it of list) {
      const link = /^https?:\/\//.test(it.link || '') ? it.link : '';
      html += `<li style="margin-bottom:6px">${link ? `<a href="${esc(link)}">${esc(it.opportunity)}</a>` : esc(it.opportunity)}${it.detail ? ` &middot; ${esc(it.detail)}` : ''}</li>`;
      text += `- ${it.opportunity}${it.detail ? ' · ' + it.detail : ''}${link ? ' (' + link + ')' : ''}\n`;
    }
    html += `</ul>`; text += '\n';
  }
  html += `<p style="margin-top:20px"><a href="${SITE}">Open the grant tracker</a></p></div>`;
  text += `Open the grant tracker: ${SITE}\n`;
  return { subject, html, text };
}

async function sendWeekly(env, force) {
  const w = await weekly(env);
  if (!w || !w.week) return { sent: 0, reason: 'no weekly update yet' };
  const mark = 'sent:' + w.week;
  if (!force && await env.STORE.get(mark)) return { sent: 0, reason: 'already sent for ' + w.week };
  const to = String(env.ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return { sent: 0, reason: 'ALERT_TO is not set' };
  const from = env.ALERT_FROM || 'grants@williamdeanbtc.com';
  const msg = buildEmail(w);
  let sent = 0; const errors = [];
  for (const addr of to) {
    try { await env.EMAIL.send({ to: addr, from, subject: msg.subject, html: msg.html, text: msg.text }); sent++; }
    catch (e) { errors.push(`${addr}: ${e && e.message ? e.message : e}`); }
  }
  if (sent) await env.STORE.put(mark, new Date().toISOString());
  return { sent, errors, week: w.week };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendWeekly(env, false).then((r) => console.log('weekly email', JSON.stringify(r))));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (url.pathname === '/api/state' && request.method === 'GET') {
      const [grants, current] = await Promise.all([listAll(env.STORE, 'g:'), listAll(env.STORE, 'c:')]);
      return json({ grants, current });
    }

    // Send (or re-send) this week's email now; only signed-in users reach this.
    if (url.pathname === '/api/send-weekly' && request.method === 'POST') {
      return json(await sendWeekly(env, true));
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
      await env.STORE.put((kind === 'grants' ? 'g:' : 'c:') + id, JSON.stringify(row));
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
};
