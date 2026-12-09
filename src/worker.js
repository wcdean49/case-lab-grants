// Serves two private trackers from one Worker and stores their shared edits
// (status, owner, next step, notes, amount awarded, and the editable "held
// now" table) in Workers KV:
//   grants.williamdeanbtc.com       -> public/index.html, KV keys g:<id>, c:<id>
//   fellowships.williamdeanbtc.com  -> public/fellowships/, KV keys fg:<id>, fc:<id>
// Cloudflare Access sits in front of each hostname, so only people on that
// hostname's Access list reach it. Each site sees only its own pages and data.
const MAX = 20000;
// requested_usd, submitted_on and decided_on feed the Progress tab; name,
// category_short and removed are for applications added there by hand.
const GRANT_FIELDS = ['status', 'owner', 'next_step', 'note', 'awarded_usd', 'requested_usd', 'submitted_on', 'decided_on', 'name', 'category_short', 'removed', 'resub_score', 'resub_critiques', 'resub_plan', 'resub_on', 'checklist', 'hours', 'partners', 'updated_at'];
const CUR_FIELDS = ['category', 'award', 'amount', 'length', 'dates', 'status', 'total_usd', 'start', 'end', 'notes', 'removed', 'updated_at'];
// Lab roster (fellowships site): who is in the lab, for matching fellowships.
const ROSTER_FIELDS = ['name', 'role', 'phd', 'start', 'us', 'holds', 'ends', 'f_usd', 'f_from', 'goal', 'topic', 'phd_from', 'visa', 'notes', 'removed', 'updated_at'];
// Program officer contacts and honors/nominations (grants site): one record each.
const LOG_FIELDS = ['type', 'date', 'who', 'funder', 'topic', 'said', 'next_on', 'name', 'deadline', 'link', 'nominator', 'ask_by', 'status', 'notes', 'reviewer', 'went_to', 'removed', 'updated_at'];
const KIND = { grants: ['g:', GRANT_FIELDS], current: ['c:', CUR_FIELDS], roster: ['r:', ROSTER_FIELDS], log: ['l:', LOG_FIELDS] };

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

// ---- Weekly email -------------------------------------------------------
// The weekly updates write public/data/weekly.json (grants) and
// public/fellowships/data/weekly.json (fellowships). On the cron in
// wrangler.jsonc this Worker sends one combined email per week to ALERT_TO.
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SITE = 'https://grants.williamdeanbtc.com';
const FSITE = 'https://' + FELLOWSHIPS_HOST;

async function readJson(env, path) {
  try {
    const r = await env.ASSETS.fetch(new Request(SITE + path));
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// "Needs attention" items for the email, from each site's list and saved edits:
// MIT internal deadlines, resubmission dates, Lindsay's letters (fellowships)
// and eligibility windows closing (fellowships).
const DAY = 864e5;
const fmtDay = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
async function actionItems(env, fel) {
  const pre = fel ? 'f' : '';
  try {
    const r = await env.ASSETS.fetch(new Request(SITE + (fel ? '/fellowships' : '') + '/data/opportunities.csv'));
    const opps = r.ok ? parseCsv(await r.text()) : [];
    const st = new Map((await listAll(env.STORE, pre + 'g:')).map((x) => [String(x.id), x]));
    const now = new Date(); const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const items = [];
    for (const o of opps) {
      const s0 = (st.get(o.id) || {}).status || 'Not started';
      if (!(o.limited === 'yes' || o.internal_deadline) || ['Declined', 'Not pursuing', 'Submitted', 'Awarded', 'Rejected'].includes(s0)) continue;
      const exact = /^\d{4}-\d{2}-\d{2}$/.test(o.internal_deadline || '');
      if (!exact && !o.deadline_date) continue;
      const t = exact ? Date.parse(o.internal_deadline + 'T00:00:00Z') : Date.parse(o.deadline_date + 'T00:00:00Z') - 70 * DAY;
      if (t < today && today - t <= 60 * DAY && !exact && Date.parse(o.deadline_date + 'T00:00:00Z') >= today) items.push([today, { opportunity: 'MIT internal deadline may have passed: ' + o.opportunity, link: o.link, detail: 'estimated about ' + fmtDay(t) + '; check with the MIT office that runs the nomination whether a slot is open' }]);
      if (t >= today && t - today <= 45 * DAY) items.push([t, { opportunity: 'MIT internal deadline: ' + o.opportunity, link: o.link, detail: (exact ? '' : 'about ') + fmtDay(t) + (exact ? '' : " (estimate; check MIT's internal call)") }]);
    }
    const byId = new Map(opps.map((o) => [o.id, o]));
    for (const [id, x] of st) {
      if (x.removed || x.resub_plan === 'Drop' || !/^\d{4}-\d{2}-\d{2}$/.test(x.resub_on || '')) continue;
      const t = Date.parse(x.resub_on + 'T00:00:00Z');
      if (t >= today && t - today <= 60 * DAY) items.push([t, { opportunity: 'Resubmit: ' + ((byId.get(id) || {}).opportunity || x.name || 'application') + (fel && x.owner ? ' (' + x.owner + ')' : ''), detail: 'by ' + fmtDay(t) }]);
    }
    if (!fel) {
      for (const x of await listAll(env.STORE, 'l:')) {
        if (x.removed) continue;
        const d = x.type === 'po' ? x.next_on : x.type === 'honor' && !['Nominated', 'Won', 'Not this year'].includes(x.status) ? x.ask_by : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) continue;
        const t = Date.parse(d + 'T00:00:00Z');
        if (t >= today - 7 * DAY && t - today <= 21 * DAY) items.push([t, x.type === 'po'
          ? { opportunity: 'Follow up with ' + (x.who || 'the program officer') + (x.funder ? ' (' + x.funder + ')' : ''), detail: 'by ' + fmtDay(t) + (x.topic ? ' · ' + x.topic : '') }
          : { opportunity: 'Ask for a nomination: ' + (x.name || 'honor'), link: x.link, detail: 'by ' + fmtDay(t) + (x.nominator ? ' · ask ' + x.nominator : '') }]);
      }
    }
    if (fel) {
      const letters = [];
      for (const o of opps) {
        const x = st.get(o.id) || {};
        if (!o.deadline_date || !['Planned', 'Drafting'].includes(x.status)) continue;
        const dl = Date.parse(o.deadline_date + 'T00:00:00Z'); if (dl < today) continue;
        const due = Math.max(today, dl - 14 * DAY);
        if (due - today <= 21 * DAY) letters.push([due, { opportunity: 'Letter from Lindsay: ' + o.opportunity + (x.owner ? ' (' + x.owner + ')' : ''), link: o.link, detail: 'letter by ' + fmtDay(due) + ', deadline ' + fmtDay(dl) }]);
      }
      items.push(...letters);
      // Postdocs whose years-since-PhD window closes within 6 months, nothing planned.
      const rr = await env.ASSETS.fetch(new Request(SITE + '/fellowships/data/roster.csv'));
      const seed = rr.ok ? parseCsv(await rr.text()) : [];
      const edits = new Map((await listAll(env.STORE, 'fr:')).map((e) => [String(e.id), e]));
      const ids = new Set(seed.map((x) => String(x.id)));
      const ppl = seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}) })).concat([...edits.values()].filter((e) => !ids.has(String(e.id))))
        .filter((p) => !p.removed && (p.name || '').trim() && p.role === 'Postdoc');
      for (const p of ppl) {
        const m = /^(\d{4})-(\d{1,2})$/.exec(String(p.phd || '').trim()); if (!m) continue;
        const phd = Date.UTC(+m[1], +m[2] - 1, 1); const name = p.name.trim();
        for (const o of opps) {
          if (!o.max_phd_years || !String(o.roles || '').split(';').includes('postdoc') || !o.deadline_date || Date.parse(o.deadline_date + 'T00:00:00Z') < today) continue;
          if (o.us_only === 'yes' && p.us === 'No') continue;
          const x = st.get(o.id) || {}; if (x.owner === name && x.status && x.status !== 'Not started' && x.status !== 'Considering') continue;
          const close = phd + Number(o.max_phd_years) * 365.25 * DAY;
          if (Date.parse(o.deadline_date + 'T00:00:00Z') > close + 30 * DAY) continue; // next deadline is after the window
          if (close > today && close - today <= 183 * DAY) items.push([close, { opportunity: `Window closing for ${name}: ${o.opportunity}`, link: o.link, detail: 'eligibility ends about ' + fmtDay(close) + ', next deadline ' + fmtDay(Date.parse(o.deadline_date + 'T00:00:00Z')) }]);
        }
      }
    }
    return items.sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, 15);
  } catch (e) { return []; }
}

function buildEmail(g, f, todo = {}) {
  const parts = [
    { name: 'grants', w: g, site: SITE, link: 'Open the grant tracker', todo: todo.grants, lists: [['New grants found', 'new'], ['Changed', 'changed'], ['Deadlines moved to the next cycle', 'rolled_forward'], ['Removed', 'removed']] },
    { name: 'fellowships', w: f, site: FSITE, link: 'Open the fellowships tracker', todo: todo.fellowships, lists: [['New fellowships found', 'new'], ['Changed', 'changed'], ['Deadlines moved to the next cycle', 'rolled_forward'], ['Removed', 'removed']] },
  ].filter((p) => p.w && p.w.week);
  const week = (g && g.week) || (f && f.week);
  const count = (p, k) => (p.w[k] || []).length;
  const ng = parts.find((p) => p.name === 'grants'); const nf = parts.find((p) => p.name === 'fellowships');
  const bits = [];
  if (ng && count(ng, 'new')) bits.push(`${count(ng, 'new')} new grant${count(ng, 'new') === 1 ? '' : 's'}`);
  if (nf && count(nf, 'new')) bits.push(`${count(nf, 'new')} new fellowship${count(nf, 'new') === 1 ? '' : 's'}`);
  const subject = bits.length ? `${bits.join(' and ')} for the Case Lab (week of ${week})` : `Case Lab grants and fellowships: weekly update (week of ${week})`;
  let html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.45;color:#1f1e1b">`;
  let text = '';
  for (const p of parts) {
    const title = `Case Lab ${p.name}: week of ${p.w.week}`;
    html += `<h2 style="font-weight:600;margin-top:24px">${esc(title)}</h2>`;
    text += `${title}\n\n`;
    if (p.w.summary) { html += `<p>${esc(p.w.summary)}</p>`; text += p.w.summary + '\n\n'; }
    const sections = [['Needs attention', p.todo]].concat(p.lists.map(([t, k]) => [t, p.w[k]])).filter(([, l]) => Array.isArray(l) && l.length);
    if (!sections.some(([t]) => t !== 'Needs attention')) { html += `<p>No new ${p.name} or changes this week.</p>`; text += `No new ${p.name} or changes this week.\n\n`; }
    for (const [t, list] of sections) {
      html += `<h3 style="margin:18px 0 6px">${esc(t)} (${list.length})</h3><ul style="padding-left:20px;margin:0">`;
      text += `${t} (${list.length})\n`;
      for (const it of list) {
        const link = /^https?:\/\//.test(it.link || '') ? it.link : '';
        html += `<li style="margin-bottom:6px">${link ? `<a href="${esc(link)}">${esc(it.opportunity)}</a>` : esc(it.opportunity)}${it.detail ? ` &middot; ${esc(it.detail)}` : ''}</li>`;
        text += `- ${it.opportunity}${it.detail ? ' · ' + it.detail : ''}${link ? ' (' + link + ')' : ''}\n`;
      }
      html += `</ul>`; text += '\n';
    }
    html += `<p style="margin-top:14px"><a href="${p.site}">${p.link}</a></p>`;
    text += `${p.link}: ${p.site}\n\n`;
  }
  html += `</div>`;
  return { subject, html, text };
}

async function sendWeekly(env, force) {
  const [g, f] = await Promise.all([readJson(env, '/data/weekly.json'), readJson(env, '/fellowships/data/weekly.json')]);
  const week = (g && g.week) || (f && f.week);
  if (!week) return { sent: 0, reason: 'no weekly update yet' };
  const mark = 'sent:' + week;
  if (!force && await env.STORE.get(mark)) return { sent: 0, reason: 'already sent for ' + week };
  const to = String(env.ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return { sent: 0, reason: 'ALERT_TO is not set' };
  const from = env.ALERT_FROM || 'grants@williamdeanbtc.com';
  // Only include a tracker whose update is for this week.
  const [tg, tf] = await Promise.all([actionItems(env, false), actionItems(env, true)]);
  const msg = buildEmail(g && g.week === week ? g : null, f && f.week === week ? f : null, { grants: tg, fellowships: tf });
  let sent = 0; const errors = [];
  for (const addr of to) {
    try { await env.EMAIL.send({ to: addr, from, subject: msg.subject, html: msg.html, text: msg.text }); sent++; }
    catch (e) { errors.push(`${addr}: ${e && e.message ? e.message : e}`); }
  }
  if (sent) await env.STORE.put(mark, new Date().toISOString());
  return { sent, errors, week };
}

// Test email: built from the current grant list (next 5 deadlines), so the
// email setup can be checked before the first weekly update exists.
async function sendTest(env, kind) {
  const fel = kind === 'fellowships';
  const to = String(env.ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return { sent: 0, reason: 'ALERT_TO is not set' };
  const r = await env.ASSETS.fetch(new Request(SITE + (fel ? '/fellowships' : '') + '/data/opportunities.csv'));
  if (!r.ok) return { sent: 0, reason: 'could not read the ' + (fel ? 'fellowship' : 'grant') + ' list' };
  const today = new Date().toISOString().slice(0, 10);
  const next = parseCsv(await r.text()).filter((x) => x.deadline_date && x.deadline_date >= today)
    .sort((a, b) => a.deadline_date.localeCompare(b.deadline_date)).slice(0, 5);
  const fmt = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const usd = (v) => { const n = Number(v); return n ? (n >= 1e6 ? '$' + (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M' : '$' + Math.round(n / 1e3) + 'K') : 'amount not stated'; };
  const g = {
    week: today,
    summary: `This is a TEST email to check the weekly alert works. Real weekly emails list new ${fel ? 'fellowships' : 'grants'} found that week; this one shows the next 5 deadlines instead.`,
    new: next.map((x) => ({ opportunity: x.opportunity, link: x.link, detail: `Due ${fmt(x.deadline_date)}${x.date_status === 'confirmed' ? '' : ' (estimated)'} · ${usd(x.total_usd)} · ${x.fit_level} fit` })),
  };
  const todo = await actionItems(env, fel);
  const msg = fel ? buildEmail(null, g, { fellowships: todo }) : buildEmail(g, null, { grants: todo });
  const label = fel ? 'New fellowships found' : 'New grants found';
  msg.subject = `[Test] Case Lab ${fel ? 'fellowships' : 'grants'}: next 5 deadlines`;
  msg.html = msg.html.replace(label, 'Next 5 deadlines'); msg.text = msg.text.replace(label, 'Next 5 deadlines');
  const from = env.ALERT_FROM || 'grants@williamdeanbtc.com';
  let sent = 0; const errors = [];
  for (const addr of to) {
    try { await env.EMAIL.send({ to: addr, from, subject: msg.subject, html: msg.html, text: msg.text }); sent++; }
    catch (e) { errors.push(`${addr}: ${e && e.message ? e.message : e}`); }
  }
  return { sent, errors, test: true, to };
}

// ---- Roster profile for the weekly fellowship search -----------------------
// GET /api/roster-profile on the fellowships site: the lab roster (seed CSV plus
// saved edits) without names or notes, so the Monday search can tailor itself.
// Reached through Cloudflare Access like everything else (a service token for
// the scheduled run).
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((v) => v !== ''));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] || ''])));
}
const PROFILE_FIELDS = ['role', 'phd', 'start', 'us', 'holds', 'ends', 'goal', 'topic', 'phd_from', 'visa'];
async function rosterProfile(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/fellowships/data/roster.csv'));
  const seed = r.ok ? parseCsv(await r.text()) : [];
  const edits = new Map((await listAll(env.STORE, 'fr:')).map((e) => [String(e.id), e]));
  const ids = new Set(seed.map((x) => String(x.id)));
  const all = seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}) }))
    .concat([...edits.values()].filter((e) => !ids.has(String(e.id))))
    .filter((x) => !x.removed && String(x.name || '').trim());
  return all.map((x, i) => Object.fromEntries([['person', 'P' + (i + 1)], ...PROFILE_FIELDS.map((k) => [k, x[k] || ''])]));
}

async function labNames(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/fellowships/data/roster.csv'));
  const seed = r.ok ? parseCsv(await r.text()) : [];
  const edits = new Map((await listAll(env.STORE, 'fr:')).map((e) => [String(e.id), e]));
  const ids = new Set(seed.map((x) => String(x.id)));
  return seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}) }))
    .concat([...edits.values()].filter((e) => !ids.has(String(e.id))))
    .filter((x) => !x.removed && String(x.name || '').trim())
    .map((x) => ({ name: String(x.name).trim(), role: x.role || '' }));
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendWeekly(env, false).then((r) => console.log('weekly email', JSON.stringify(r))));
  },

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

    if (fellowships && url.pathname === '/api/roster-profile' && request.method === 'GET') {
      return json({ generated_at: new Date().toISOString(), people: await rosterProfile(env) });
    }

    if (url.pathname === '/api/state' && request.method === 'GET') {
      const [grants, current, roster, log] = await Promise.all([listAll(env.STORE, pre + 'g:'), listAll(env.STORE, pre + 'c:'), listAll(env.STORE, pre + 'r:'), listAll(env.STORE, pre + 'l:')]);
      // The grants site gets lab member names (only names and roles) from the
      // fellowships roster, for the Team checkboxes.
      const lab = fellowships ? [] : await labNames(env);
      return json({ grants, current, roster, log, lab });
    }

    // Send (or re-send) this week's email now; only signed-in users reach this.
    // On the fellowships site, ?test=1 sends a fellowships test email.
    if (url.pathname === '/api/send-weekly' && request.method === 'POST') {
      return json(url.searchParams.get('test') === '1' ? await sendTest(env, fellowships ? 'fellowships' : 'grants') : await sendWeekly(env, true));
    }

    const m = url.pathname.match(/^\/api\/(grants|current|roster|log)\/([A-Za-z0-9_-]{1,64})$/);
    if (m && request.method === 'PUT') {
      const text = await request.text();
      if (text.length > MAX) return json({ error: 'too large' }, 413);
      let body;
      try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
      if (!body || typeof body !== 'object') return json({ error: 'bad body' }, 400);
      const [, kind, id] = m;
      const row = pick(body, KIND[kind][1]);
      const who = request.headers.get('cf-access-authenticated-user-email');
      if (who) row.updated_by = who;
      await env.STORE.put(pre + KIND[kind][0] + id, JSON.stringify(row));
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
};
