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
const GRANT_FIELDS = ['status', 'owner', 'next_step', 'note', 'awarded_usd', 'requested_usd', 'submitted_on', 'decided_on', 'name', 'category_short', 'removed', 'resub_score', 'resub_critiques', 'resub_plan', 'resub_on', 'checklist', 'hours', 'partners', 'answer_by', 'updated_at'];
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
// Cloudflare Access service tokens sign in without a person: their token has a
// common_name (the client ID) and no email.
function isServiceToken(request) {
  const jwt = request.headers.get('cf-access-jwt-assertion') || '';
  const part = jwt.split('.')[1];
  if (!part) return false;
  try {
    const p = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4)));
    return !p.email && !!p.common_name;
  } catch (e) { return false; }
}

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
const WAIT = { NIH: 9, NSF: 6, Defense: 6, 'Other federal': 6, Foundation: 4, Industry: 3, MIT: 2 };
function funderGroup1(t) {
  t = String(t || '');
  if (/\bNSF\b/.test(t)) return 'NSF';
  if (/\b(NIH|NIGMS|NCI|MIRA|R01|R21|R35|DP[1-5]|S10)\b/.test(t)) return 'NIH';
  if (/defen[cs]e|DoD|AFOSR|Air Force|Army|Navy|ONR|DARPA|CDMRP/i.test(t)) return 'Defense';
  if (/Federal|ARPA-H|DOE|NASA/i.test(t)) return 'Other federal';
  if (/MIT|Koch|chair/i.test(t)) return 'MIT';
  if (/industry|company|sponsored|pharma|AstraZeneca|Ono/i.test(t)) return 'Industry';
  return 'Foundation';
}
function funderGroup(name, cat) { const g = funderGroup1(name); return g !== 'Foundation' ? g : funderGroup1(cat); }
// Same rules as GT.obligations on the page: yearly reports, extension decision,
// follow-on application and final report for each current award with dates.
async function obligations(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/data/current_funding.csv'));
  const seed = r.ok ? parseCsv(await r.text()) : [];
  const edits = new Map((await listAll(env.STORE, 'c:')).map((e) => [String(e.id), e]));
  const ids = new Set(seed.map((x) => String(x.id)));
  const rows = seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}), id: String(x.id) })).concat([...edits.values()].filter((e) => !ids.has(String(e.id)))).filter((x) => !x.removed && String(x.award || '').trim());
  const done = new Map((await listAll(env.STORE, 'l:')).filter((x) => x.type === 'oblig').map((x) => [String(x.id), x]));
  const ym = (v) => { const m = /^(\d{4})-(\d{1,2})$/.exec(String(v || '').trim()); return m ? Date.UTC(+m[1], +m[2] - 1, 1) : null; };
  const addM = (t, m) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + m); return d.getTime(); };
  const ymd = (t) => new Date(t).toISOString().slice(0, 10);
  const out = [];
  const add = (id, t, award, what) => { const x = done.get(id) || {}; if (x.removed || x.status === 'Done') return; out.push({ t, award, what }); };
  for (const x of rows) {
    const st = ym(x.start); const en0 = ym(x.end); if (st == null || en0 == null) continue;
    const end = addM(en0, 1) - DAY; const g = funderGroup(x.award, x.category); const fed = ['NIH', 'NSF', 'Defense', 'Other federal'].includes(g); const nm = x.award.trim();
    const key = (k, t) => `ob_${x.id}_${k}_${ymd(t).slice(0, 7).replace('-', '')}`;
    for (let y = 1; ; y++) { const ann = addM(st, 12 * y); if (ann >= end - 60 * DAY) break; const due = g === 'NIH' ? ann - 45 * DAY : g === 'NSF' ? ann - 90 * DAY : ann; add(key('annual', due), due, nm, `Annual progress report (year ${y})`); }
    if (fed) add(key('nce', end - 90 * DAY), end - 90 * DAY, nm, 'Decide on a no-cost extension');
    if (g !== 'MIT') add(key('next', addM(end, -12)), addM(end, -12), nm, 'Submit the follow-on or renewal application');
    add(key('final', end + (fed ? 120 : 90) * DAY), end + (fed ? 120 : 90) * DAY, nm, 'Final report');
  }
  for (const x of done.values()) if (!x.removed && x.status !== 'Done' && /^om/.test(String(x.id)) && /^\d{4}-\d{2}-\d{2}$/.test(x.deadline || '')) out.push({ t: Date.parse(x.deadline + 'T00:00:00Z'), award: x.topic || '', what: x.name || 'Reporting date' });
  return out;
}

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
    // Submitted applications past their usual answer date (or the typed one).
    for (const o of opps) {
      const x = st.get(o.id) || {}; if (x.status !== 'Submitted') continue;
      let t = /^\d{4}-\d{2}-\d{2}$/.test(x.answer_by || '') ? Date.parse(x.answer_by + 'T00:00:00Z') : null;
      if (t == null) { const sub = /^\d{4}-\d{2}-\d{2}$/.test(x.submitted_on || '') ? x.submitted_on : o.deadline_date; if (!sub) continue; const d = new Date(sub + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + WAIT[funderGroup(o.opportunity, o.category)]); t = d.getTime(); }
      if (t <= today && today - t <= 120 * DAY) items.push([t, { opportunity: 'No answer yet: ' + o.opportunity + (fel && x.owner ? ' (' + x.owner + ')' : ''), link: o.link, detail: 'usually answered by ' + fmtDay(t) + '; check the portal or ask the program officer' }]);
    }
    if (!fel) {
      // Reporting and renewal dates on current awards (estimates), not ticked Done.
      for (const ob of await obligations(env)) {
        if (ob.t >= today - 30 * DAY && ob.t - today <= 30 * DAY) items.push([ob.t, { opportunity: ob.what + ': ' + ob.award, detail: (ob.t < today ? 'was due ' : 'due ') + fmtDay(ob.t) + ' (estimate; check the award notice)' }]);
      }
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

async function labNames(env, full) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/fellowships/data/roster.csv'));
  const seed = r.ok ? parseCsv(await r.text()) : [];
  const edits = new Map((await listAll(env.STORE, 'fr:')).map((e) => [String(e.id), e]));
  const ids = new Set(seed.map((x) => String(x.id)));
  return seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}) }))
    .concat([...edits.values()].filter((e) => !ids.has(String(e.id))))
    .filter((x) => !x.removed && String(x.name || '').trim())
    .map((x) => (full ? { ...x, name: String(x.name).trim() } : { name: String(x.name).trim(), role: x.role || '' }));
}

// Fellowships summary for the grants site only (search and the tenure packet):
// the fellowship list, awarded fellowships and who in the lab holds one.
// The fellowships site never gets grants data back.
async function fellowSummary(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/fellowships/data/opportunities.csv'));
  const csv = r.ok ? parseCsv(await r.text()) : [];
  const byId = new Map(csv.map((x) => [String(x.id), x]));
  const rows = csv.map((x) => ({ id: x.id, opportunity: x.opportunity, funder: x.funder, category_short: x.category_short, who: x.who, next_deadline: x.next_deadline, deadline_date: x.deadline_date, amount: x.amount }));
  const st = await listAll(env.STORE, 'fg:');
  const apps = st.filter((x) => !x.removed && ['Submitted', 'Awarded', 'Rejected', 'Rejected, will try again'].includes(x.status) && (byId.has(String(x.id)) || /^x/.test(String(x.id))))
    .map((x) => { const o = byId.get(String(x.id)) || {}; return { id: x.id, name: o.opportunity || x.name || 'Untitled', owner: x.owner || '', status: x.status, submitted_on: x.submitted_on || o.deadline_date || '', decided_on: x.decided_on || '', awarded_usd: x.awarded_usd || '', total_usd: o.total_usd || '' }; });
  const held = (await labNames(env, true)).filter((x) => String(x.holds || '').trim()).map((x) => ({ name: x.name, role: x.role, holds: x.holds, ends: x.ends || '', f_usd: x.f_usd || '', f_from: x.f_from || '' }));
  return { rows, apps, held };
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
    // The weekly search signs in with an Access service token. It only needs the
    // roster profile, so a service token can't open the pages, save edits or send email.
    if (isServiceToken(request) && !(fellowships && url.pathname === '/api/roster-profile' && request.method === 'GET')) {
      return new Response('Service tokens can only read /api/roster-profile.', { status: 403 });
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

    // Funder logo: the funder site's icon, fetched once and cached for 30 days.
    const lg = url.pathname.match(/^\/api\/logo\/([a-z0-9.-]{3,80})$/);
    if (lg && request.method === 'GET') {
      const dom = lg[1];
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(dom)) return new Response('bad domain', { status: 400 });
      const cache = caches.default; const key = new Request('https://logo-cache.invalid/' + dom);
      let res = await cache.match(key);
      if (!res) {
        // Google's icon service first; some sites (nih.gov) aren't in it, so then
        // try the site's own favicon.
        let up = null;
        for (const src of ['https://www.google.com/s2/favicons?sz=64&domain=' + dom, 'https://www.' + dom + '/favicon.ico', 'https://' + dom + '/favicon.ico']) {
          try {
            const r = await fetch(src, { cf: { cacheTtl: 2592000, cacheEverything: true }, headers: { 'user-agent': 'Mozilla/5.0 (compatible; CaseLabTracker/1.0)' } });
            const type = r.headers.get('content-type') || '';
            if (r.ok && /^image\//.test(type)) { up = r; break; }
          } catch (e) { /* try the next source */ }
        }
        if (!up) return new Response('no icon', { status: 404, headers: { 'cache-control': 'public, max-age=86400' } });
        res = new Response(up.body, { headers: { 'content-type': up.headers.get('content-type') || 'image/png', 'cache-control': 'private, max-age=2592000' } });
        await cache.put(key, res.clone());
      }
      return res;
    }

    if (url.pathname === '/api/state' && request.method === 'GET') {
      const [grants, current, roster, log] = await Promise.all([listAll(env.STORE, pre + 'g:'), listAll(env.STORE, pre + 'c:'), listAll(env.STORE, pre + 'r:'), listAll(env.STORE, pre + 'l:')]);
      // The grants site gets lab member names (only names and roles) from the
      // fellowships roster, for the Team checkboxes.
      const lab = fellowships ? [] : await labNames(env);
      const fellow = fellowships ? null : await fellowSummary(env);
      return json({ grants, current, roster, log, lab, fellow });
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
