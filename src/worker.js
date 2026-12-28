// Serves two private trackers from one Worker and stores their shared edits
// (status, owner, next step, notes, amount awarded, and the editable "held
// now" table) in Workers KV:
//   grants.williamdeanbtc.com       -> public/index.html, KV keys g:<id>, c:<id>
//   fellowships.williamdeanbtc.com  -> public/fellowships/, KV keys fg:<id>, fc:<id>
//   radar.williamdeanbtc.com        -> public/radar/, literature radar (src/radar.js)
//   career.williamdeanbtc.com       -> public/career/, living CV and promotion tracker (src/career.js)
//   case.williamdeanbtc.com          -> public/hub/, this week across every site (src/hub.js)
// Cloudflare Access sits in front of each hostname, so only people on that
// hostname's Access list reach it. Each site sees only its own pages and data.
import { rptDates } from './report-rules.js';
import { rwRunway } from './runway.js';
import * as radar from './radar.js';
import * as career from './career.js';
import { ncbiFetch, setNcbiKey } from './ncbi.js';
import * as hub from './hub.js';

const MAX = 20000;
// requested_usd, submitted_on and decided_on feed the Progress tab; name,
// category_short and removed are for applications added there by hand.
const GRANT_FIELDS = ['status', 'owner', 'next_step', 'note', 'awarded_usd', 'requested_usd', 'submitted_on', 'decided_on', 'name', 'category_short', 'removed', 'resub_score', 'resub_critiques', 'resub_plan', 'resub_on', 'checklist', 'hours', 'partners', 'answer_by', 'updated_at'];
const CUR_FIELDS = ['category', 'award', 'amount', 'length', 'dates', 'status', 'total_usd', 'start', 'end', 'notes', 'report_rule', 'removed', 'updated_at'];
// Lab roster (fellowships site): who is in the lab, for matching fellowships.
const ROSTER_FIELDS = ['name', 'role', 'phd', 'start', 'us', 'holds', 'ends', 'f_usd', 'f_from', 'goal', 'topic', 'phd_from', 'visa', 'notes', 'removed', 'updated_at'];
// Program officer contacts and honors/nominations (grants site): one record each.
const LOG_FIELDS = ['type', 'date', 'who', 'funder', 'topic', 'said', 'next_on', 'name', 'deadline', 'link', 'nominator', 'ask_by', 'status', 'notes', 'reviewer', 'went_to', 'removed', 'updated_at'];
// Page settings, one record each (grants site: s:runway = the Runway tab's yearly budget).
const SETTING_FIELDS = ['need_usd', 'horizon', 'updated_at'];
const KIND = { grants: ['g:', GRANT_FIELDS], current: ['c:', CUR_FIELDS], roster: ['r:', ROSTER_FIELDS], log: ['l:', LOG_FIELDS], settings: ['s:', SETTING_FIELDS] };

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
const RADAR_HOST = 'radar.williamdeanbtc.com';
const CAREER_HOST = 'career.williamdeanbtc.com';
const HUB_HOST = 'case.williamdeanbtc.com';
// The radar cron in wrangler.jsonc; every other cron is the weekly email. It runs
// daily and does nothing once the week (Monday, UTC) is built.
const RADAR_CRON = '*/10 9 * * *';
// The email cron runs daily; after a missed Monday it still sends that week's
// email for this many days.
const CATCH_UP_DAYS = 4;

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

function fellowshipsAsset(request, url, dir = '/fellowships') {
  let path = url.pathname;
  if (!path.startsWith('/vendor/')) {
    path = (path === '/' || path === '/index.html') ? dir + '/' : dir + path;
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
// Reporting dates on current awards, from src/report-rules.js (the page's
// Reports tab uses the same file). A date typed on the site replaces the estimate.
async function obligations(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/data/current_funding.csv'));
  const seed = r.ok ? parseCsv(await r.text()) : [];
  const edits = new Map((await listAll(env.STORE, 'c:')).map((e) => [String(e.id), e]));
  const ids = new Set(seed.map((x) => String(x.id)));
  const rows = seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}), id: String(x.id) })).concat([...edits.values()].filter((e) => !ids.has(String(e.id)))).filter((x) => !x.removed && String(x.award || '').trim());
  const recs = new Map((await listAll(env.STORE, 'l:')).filter((x) => x.type === 'oblig').map((x) => [String(x.id), x]));
  const ymd = (t) => new Date(t).toISOString().slice(0, 10);
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  const out = [];
  for (const x of rows) {
    const nm = x.award.trim();
    for (const d of rptDates(x, funderGroup(x.award, x.category))) {
      const rec = recs.get(`ob_${x.id}_${d.kind}_${ymd(d.t).slice(0, 7).replace('-', '')}`) || {};
      if (rec.removed || rec.status === 'Done') continue;
      const typed = isDay(rec.date);
      out.push({ t: typed ? Date.parse(rec.date + 'T00:00:00Z') : d.t, award: nm, what: d.what, sure: typed });
    }
  }
  for (const x of recs.values()) if (!x.removed && x.status !== 'Done' && /^om/.test(String(x.id)) && isDay(x.deadline)) out.push({ t: Date.parse(x.deadline + 'T00:00:00Z'), award: x.topic || '', what: x.name || 'Reporting date', sure: true });
  return out;
}

// ---- NIH records and the PubMed Central check ------------------------------
// GET /api/nih (grants site): her NIH projects from NIH RePORTER, the papers NIH
// links to them, and her MIT papers from PubMed, each with its PMC status.
// Cached in KV for a day; ?refresh=1 checks again.
const NIH_PI = { first_name: 'Lindsay', last_name: 'Case' };
const PUBMED_TERM = 'Case LB[au] AND (Massachusetts Institute of Technology[ad] OR MIT[ad]) AND 2021:3000[dp]';
const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (v) => String(v || '').replace(/<[^>]+>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m)).replace(/\s+/g, ' ').trim();
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parsePubmed(xml) {
  return String(xml).split(/<PubmedArticle>/).slice(1).map((a0) => {
    const a = a0.split('</PubmedArticle>')[0];
    const one = (re, src = a) => { const m = re.exec(src); return m ? m[1] : ''; };
    const pmid = one(/<PMID[^>]*>(\d+)<\/PMID>/);
    const title = unxml(one(/<ArticleTitle[^>]*>([\s\S]*?)<\/ArticleTitle>/) || one(/<VernacularTitle[^>]*>([\s\S]*?)<\/VernacularTitle>/));
    const journal = unxml(one(/<ISOAbbreviation>([\s\S]*?)<\/ISOAbbreviation>/) || one(/<Journal>[\s\S]*?<Title>([\s\S]*?)<\/Title>/));
    let date = '';
    const ad = /<ArticleDate[^>]*>\s*<Year>(\d{4})<\/Year>\s*<Month>(\d{1,2})<\/Month>\s*<Day>(\d{1,2})<\/Day>/.exec(a);
    if (ad) date = `${ad[1]}-${ad[2].padStart(2, '0')}-${ad[3].padStart(2, '0')}`;
    else {
      const pd = one(/<PubDate>([\s\S]*?)<\/PubDate>/); const y = one(/<Year>(\d{4})<\/Year>/, pd) || one(/(\d{4})/, one(/<MedlineDate>(.*?)<\/MedlineDate>/, pd));
      const mo = one(/<Month>(\w+)<\/Month>/, pd) || one(/\d{4}\s+([A-Za-z]{3})/, one(/<MedlineDate>(.*?)<\/MedlineDate>/, pd)); const dd = one(/<Day>(\d+)<\/Day>/, pd);
      const mn = /^\d+$/.test(mo) ? +mo : MON[mo.slice(0, 3).toLowerCase()] || 1;
      if (y) date = `${y}-${String(mn).padStart(2, '0')}-${String(+dd || 1).padStart(2, '0')}`;
    }
    // The article's own IDs come first in PubmedData, before any reference list.
    const ids = one(/(<ArticleIdList>[\s\S]*?<\/ArticleIdList>)/, (a.split('<PubmedData>')[1] || '').split('<ReferenceList')[0]);
    const pmcid = one(/<ArticleId IdType="pmc">\s*(PMC\d+)\s*<\/ArticleId>/, ids);
    const nihms = one(/<ArticleId IdType="mid">\s*(NIHMS\d+)\s*<\/ArticleId>/, ids);
    const grants = [...a.matchAll(/<Grant>([\s\S]*?)<\/Grant>/g)].map((g) => ({ id: unxml(one(/<GrantID>([\s\S]*?)<\/GrantID>/, g[1])), agency: unxml(one(/<Agency>([\s\S]*?)<\/Agency>/, g[1])) }));
    const nihG = grants.filter((g) => /\bNIH\b|\bHHS\b|National Institutes of Health/i.test(g.agency));
    const preprint = /<PublicationType[^>]*>Preprint<\/PublicationType>/.test(a);
    return { pmid, title, journal, date, pmcid, nihms, nih: nihG.length > 0, grants: [...new Set(nihG.map((g) => g.id || g.agency))].slice(0, 6), preprint };
  }).filter((p) => p.pmid);
}
const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
async function nihData(env, refresh) {
  const KEY = 'cache:nih';
  // The scheduled email uses what's cached: a fresh check parses a lot of PubMed
  // XML, which can run past a scheduled run's CPU limit and stop the email.
  if (env.CACHE_ONLY) return (await env.STORE.get(KEY, 'json')) || { checked_at: '', projects: [], papers: [], errors: [], error: '' };
  if (!refresh) {
    const c = await env.STORE.get(KEY, 'json');
    if (c && Date.now() - Date.parse(c.checked_at) < DAY) return c;
  }
  const out = { checked_at: new Date().toISOString(), projects: [], papers: [], errors: [] };
  const UA = { 'user-agent': 'CaseLabTracker/1.0 (private lab tracker)', accept: 'application/json' };
  let linked = [];
  try {
    const r = await fetch('https://api.reporter.nih.gov/v2/projects/search', { method: 'POST', headers: { ...UA, 'content-type': 'application/json' }, body: JSON.stringify({ criteria: { pi_names: [NIH_PI] }, include_fields: ['ProjectNum', 'CoreProjectNum', 'FiscalYear', 'ProjectStartDate', 'ProjectEndDate', 'BudgetStart', 'BudgetEnd', 'AwardAmount', 'ActivityCode', 'Organization', 'ProjectTitle'], offset: 0, limit: 100 }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const latest = new Map();
    for (const p of (await r.json()).results || []) {
      const core = p.core_project_num || String(p.project_num || '').replace(/^\d/, '').replace(/-.*$/, '');
      const prev = latest.get(core);
      if (!prev || (p.fiscal_year || 0) > (prev.fiscal_year || 0)) latest.set(core, p);
    }
    out.projects = [...latest.entries()].map(([core, p]) => ({ core, num: p.project_num || '', fy: p.fiscal_year || '', start: isoDay(p.project_start_date), end: isoDay(p.project_end_date), budget_start: isoDay(p.budget_start), budget_end: isoDay(p.budget_end), amount: p.award_amount || '', activity: p.activity_code || '', org: (p.organization && p.organization.org_name) || '', title: p.project_title || '' }));
    if (out.projects.length) {
      const r2 = await fetch('https://api.reporter.nih.gov/v2/publications/search', { method: 'POST', headers: { ...UA, 'content-type': 'application/json' }, body: JSON.stringify({ criteria: { core_project_nums: out.projects.map((p) => p.core) }, offset: 0, limit: 500 }) });
      if (!r2.ok) throw new Error('HTTP ' + r2.status + ' (publications)');
      linked = [...new Set(((await r2.json()).results || []).map((x) => String(x.pmid)).filter((x) => /^\d+$/.test(x)))];
    }
  } catch (e) { out.errors.push('NIH RePORTER: ' + (e && e.message ? e.message : e)); }
  try {
    const q = new URLSearchParams({ db: 'pubmed', retmode: 'json', retmax: '200', sort: 'pub_date', tool: 'case-lab-tracker', term: PUBMED_TERM });
    const r = await ncbiFetch(EUTILS + 'esearch.fcgi?' + q, { headers: UA });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const found = ((await r.json()).esearchresult || {}).idlist || [];
    const all = [...new Set(found.concat(linked))].slice(0, 250);
    if (all.length) {
      const f = await ncbiFetch(EUTILS + 'efetch.fcgi', { method: 'POST', headers: { ...UA, accept: 'text/xml', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ db: 'pubmed', retmode: 'xml', tool: 'case-lab-tracker', id: all.join(',') }) });
      if (!f.ok) throw new Error('HTTP ' + f.status + ' (efetch)');
      const L = new Set(linked);
      out.papers = parsePubmed(await f.text()).map((p) => ({ ...p, linked: L.has(p.pmid) }));
    }
  } catch (e) { out.errors.push('PubMed: ' + (e && e.message ? e.message : e)); }
  out.error = out.errors.join('; ');
  // Keep the last good list if this check failed.
  if (out.errors.length && !out.papers.length) {
    const c = await env.STORE.get(KEY, 'json');
    if (c && (c.papers || []).length) return { ...c, error: out.error + ' (showing the check from ' + c.checked_at.slice(0, 10) + ')' };
  }
  await env.STORE.put(KEY, JSON.stringify(out));
  return out;
}

// NIH-funded papers (or ones marked so on the site) that aren't in PMC.
async function pmcMissing(env) {
  const d = await nihData(env, false);
  const marks = new Map((await listAll(env.STORE, 'l:')).filter((x) => x.type === 'pmc' && !x.removed).map((x) => [String(x.id), x.status]));
  return (d.papers || []).filter((p) => {
    if (p.preprint || p.pmcid) return false;
    const m = marks.get('pm' + p.pmid);
    return m === 'NIH-funded' || (m !== 'Not NIH-funded' && (p.nih || p.linked));
  });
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
        if (ob.t >= today - 365 * DAY && ob.t - today <= 60 * DAY) items.push([ob.t, { opportunity: ob.what + ': ' + ob.award, link: SITE + '/?tab=reports', detail: (ob.t < today ? 'was due ' : 'due ') + fmtDay(ob.t) + (ob.sure ? '' : ' (estimate; type the real date on the Reports tab)') }]);
      }
      try {
        const miss = await pmcMissing(env);
        if (miss.length > 3) items.push([today, { opportunity: `${miss.length} NIH-funded papers are not in PubMed Central`, link: SITE + '/?tab=reports', detail: 'see the list on the Reports tab; each needs the accepted manuscript deposited at nihms.nih.gov before it can go in a progress report' }]);
        else for (const p of miss) items.push([today, { opportunity: 'Not in PubMed Central: ' + p.title, link: 'https://pubmed.ncbi.nlm.nih.gov/' + p.pmid + '/', detail: p.nihms ? 'deposited as ' + p.nihms + ' but not in PMC yet; it needs a PMCID before the next progress report' : 'NIH-funded; deposit the accepted manuscript at nihms.nih.gov so it can go in the next progress report' }]);
      } catch (e) { /* the check is best effort */ }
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
    // t (the date, ms) is for the hub page; the email ignores it.
    return items.sort((a, b) => a[0] - b[0]).map((x) => ({ ...x[1], t: x[0] })).slice(0, 15);
  } catch (e) { return []; }
}

function buildEmail(g, f, todo = {}, rd = null, cs0 = null, rwl = '') {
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
  // The hub has this week's to-dos from every site on one page.
  html += `<p style="margin:0 0 8px"><a href="${hub.HUB_SITE}">Open the lab hub</a>: this week's to-dos from every site on one page.</p>`;
  text += `Open the lab hub (this week's to-dos from every site): ${hub.HUB_SITE}\n\n`;
  for (const p of parts) {
    const title = `Case Lab ${p.name}: week of ${p.w.week}`;
    html += `<h2 style="font-weight:600;margin-top:24px">${esc(title)}</h2>`;
    text += `${title}\n\n`;
    if (p.w.summary) { html += `<p>${esc(p.w.summary)}</p>`; text += p.w.summary + '\n\n'; }
    // Same rule as the hub: estimated dates and "may have passed" checks are not
    // to-dos, so they get their own group below the real ones.
    const isEst = (it) => /may have passed/i.test(it.opportunity || '') || /\bestimate/i.test(it.detail || '');
    const all = Array.isArray(p.todo) ? p.todo : [];
    const quiet = ['Needs attention', 'Dates to confirm (estimates, not deadlines)'];
    const sections = [[quiet[0], all.filter((it) => !isEst(it))]].concat(p.lists.map(([t, k]) => [t, p.w[k]]), [[quiet[1], all.filter(isEst).map((it) => ({ ...it, detail: String(it.detail || '').replace(/^was due /, 'estimated ') }))]]).filter(([, l]) => Array.isArray(l) && l.length);
    if (!sections.some(([t]) => !quiet.includes(t))) { html += `<p>No new ${p.name} or changes this week.</p>`; text += `No new ${p.name} or changes this week.\n\n`; }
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
    if (p.name === 'grants' && rwl) { html += `<p><a href="${SITE}/?tab=runway">${esc(rwl)}</a></p>`; text += `${rwl} (${SITE}/?tab=runway)\n\n`; }
    html += `<p style="margin-top:14px"><a href="${p.site}">${p.link}</a></p>`;
    text += `${p.link}: ${p.site}\n\n`;
  }
  // What's new in Claude Science (written by the weekly grant run; omitted when empty).
  const cs = g && Array.isArray(g.claude_science) ? g.claude_science.slice(0, 3) : [];
  if (cs.length) {
    html += `<h2 style="font-weight:600;margin-top:24px">What's new in Claude Science</h2><ul style="padding-left:20px;margin:0">`;
    text += `What's new in Claude Science\n`;
    for (const it of cs) {
      const link = /^https?:\/\//.test(it.link || '') ? it.link : '';
      html += `<li style="margin-bottom:6px">${link ? `<a href="${esc(link)}">${esc(it.title)}</a>` : esc(it.title)}${it.detail ? ` &middot; ${esc(it.detail)}` : ''}</li>`;
      text += `- ${it.title}${it.detail ? ' · ' + it.detail : ''}${link ? ' (' + link + ')' : ''}\n`;
    }
    html += `</ul><p style="margin-top:14px"><a href="${SITE}/claude-science/">Open the Claude Science starter sheet</a></p>`;
    text += `\nOpen the Claude Science starter sheet: ${SITE}/claude-science/\n\n`;
  }
  // Literature radar (radar.williamdeanbtc.com), when this week's is ready.
  if (rd) { const r = radar.radarEmail(rd); html += r.html; text += r.text; }
  // Career and promotion (career.williamdeanbtc.com): countdowns, citations, gaps.
  if (cs0) { const r = career.careerEmail(cs0); html += r.html; text += r.text; }
  html += `</div>`;
  return { subject, html, text };
}

// Funding runway for the email line (the hub computes the same, in src/hub.js).
async function runwayNow(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/data/opportunities.csv'));
  const opps = r.ok ? parseCsv(await r.text()) : [];
  const [st, set, fh] = await Promise.all([listAll(env.STORE, 'g:'), env.STORE.get('s:runway', 'json'), careerFunding(env)]);
  const m = rwRunway(fh.funding, { need: set && set.need_usd, horizon: set && set.horizon, opps, status: new Map(st.map((x) => [String(x.id), x])), group: funderGroup });
  return { need: m.need, covered_through: m.coveredThrough, first_gap: m.firstGap && { year: m.firstGap.year, short: m.firstGap.short } };
}

async function sendWeekly(env, force) {
  const [g, f] = await Promise.all([readJson(env, '/data/weekly.json'), readJson(env, '/fellowships/data/weekly.json')]);
  const week = (g && g.week) || (f && f.week);
  if (!week) return { sent: 0, reason: 'no weekly update yet' };
  const mark = 'sent:' + week;
  if (!force && await env.STORE.get(mark)) return { sent: 0, reason: 'already sent for ' + week };
  // The daily run is a catch-up for a missed Monday: it only sends while the
  // week's update is fresh, so an old week is never mailed late.
  if (!force && Date.now() - Date.parse(week + 'T00:00:00Z') > CATCH_UP_DAYS * DAY) return { sent: 0, reason: 'week ' + week + ' is too old to send late' };
  const to = String(env.ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!to.length) return { sent: 0, reason: 'ALERT_TO is not set' };
  const from = env.ALERT_FROM || 'grants@williamdeanbtc.com';
  // Only include a tracker whose update is for this week.
  const [tg, tf] = await Promise.all([actionItems(env, false), actionItems(env, true)]);
  const rd = await env.STORE.get('radar:wk:' + week, 'json');
  let cs0 = null;
  try { cs0 = await careerSummary(env, true); } catch (e) { console.log('career summary failed', e && e.message); }
  let rwl = '';
  try { rwl = hub.runwayLine(await runwayNow(env)); } catch (e) { console.log('runway failed', e && e.message); }
  const msg = buildEmail(g && g.week === week ? g : null, f && f.week === week ? f : null, { grants: tg, fellowships: tf }, rd, cs0, rwl);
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
  const rw = fel ? null : ((await env.STORE.get('radar:weeks', 'json')) || []).slice(-1)[0];
  const rd = rw ? await env.STORE.get('radar:wk:' + rw.week, 'json') : null;
  const msg = fel ? buildEmail(null, g, { fellowships: todo }) : buildEmail(g, null, { grants: todo }, rd);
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

// ---- Literature radar site ---------------------------------------------------
// Its own Access list; it never sees grant or fellowship data and they never see its.
async function radarFetch(request, env, url) {
  if (!request.headers.get('cf-access-jwt-assertion')) return new Response('This site needs Cloudflare Access turned on first.', { status: 403 });
  if (isServiceToken(request)) return new Response('Service tokens cannot use this site.', { status: 403 });
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(fellowshipsAsset(request, url, '/radar'));
  const p = url.pathname; const M = request.method;
  const okWeek = (w) => (/^\d{4}-\d{2}-\d{2}$/.test(w || '') ? w : null);
  if (p === '/api/radar/state' && M === 'GET') {
    const weeks = (await env.STORE.get('radar:weeks', 'json')) || [];
    const week = okWeek(url.searchParams.get('week')) || (weeks.length ? weeks[weeks.length - 1].week : null);
    const [doc, settings, rr, mine, pp] = await Promise.all([week ? env.STORE.get('radar:wk:' + week, 'json') : null, radar.getSettings(env), radar.listRR(env), env.STORE.get('radar:mine', 'json'), env.STORE.get('radar:pp', 'json')]);
    const cur = radar.mondayOf();
    const progress = await Promise.all(radar.STAGES.map(async (st) => [st, !!(await env.STORE.get(`radar:st:${cur}:${st}`))]));
    return json({ week, doc, weeks, settings, defaults: radar.DEFAULT_SETTINGS, reading: rr, mine: mine || [], following: (pp || []).slice(-400), current_week: cur, progress: Object.fromEntries(progress) });
  }
  // One step of this week's build; the page calls it until done. ?restart=1 starts
  // over; ?done=a,b names the stages this page has already seen finish.
  if (p === '/api/radar/step' && M === 'POST') {
    const week = radar.mondayOf();
    if (url.searchParams.get('restart') === '1') await radar.restartWeek(env, week);
    const done = (url.searchParams.get('done') || '').split(',').filter((x) => radar.STAGES.includes(x));
    return json(await radar.runStep(env, week, done));
  }
  if (p === '/api/radar/settings' && M === 'PUT') {
    const text = await request.text();
    if (text.length > 40000) return json({ error: 'too large' }, 413);
    let body; try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    if (body && body.reset) { await env.STORE.delete('radar:settings'); return json({ ok: true, settings: radar.DEFAULT_SETTINGS }); }
    const clean = radar.cleanSettings(body);
    await env.STORE.put('radar:settings', JSON.stringify({ ...clean, updated_at: new Date().toISOString(), updated_by: request.headers.get('cf-access-authenticated-user-email') || '' }));
    return json({ ok: true, settings: clean });
  }
  const m = p.match(/^\/api\/radar\/rr\/([A-Za-z0-9_-]{1,80})$/);
  if (m && M === 'PUT') {
    const text = await request.text();
    if (text.length > MAX) return json({ error: 'too large' }, 413);
    let body; try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    if (!body || typeof body !== 'object') return json({ error: 'bad body' }, 400);
    const row = pick(body, radar.RR_FIELDS);
    const who = request.headers.get('cf-access-authenticated-user-email');
    if (who) row.updated_by = who;
    await env.STORE.put('rr:' + m[1], JSON.stringify(row));
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

// ---- Career site (living CV and promotion tracker) ------------------------------
// Private to the people on its own Access list (William and Lindsay). It reads her
// awards and honors from the grants site's data; the grants site never sees its data.
async function careerFunding(env) {
  const r = await env.ASSETS.fetch(new Request(SITE + '/data/current_funding.csv'));
  const seed = r.ok ? parseCsv(await r.text()) : [];
  const edits = new Map((await listAll(env.STORE, 'c:')).map((e) => [String(e.id), e]));
  const ids = new Set(seed.map((x) => String(x.id)));
  const rows = seed.map((x) => ({ ...x, ...(edits.get(String(x.id)) || {}), id: String(x.id) }))
    .concat([...edits.values()].filter((e) => !ids.has(String(e.id))))
    .filter((x) => !x.removed && String(x.award || '').trim())
    .map((x) => ({ id: x.id, category: x.category || '', award: String(x.award).trim(), amount: x.amount || '', dates: x.dates || '', status: x.status || '', total_usd: x.total_usd || '', start: x.start || '', end: x.end || '' }));
  const y = (v) => { const m = /\b(19|20)\d{2}\b/.exec(String(v || '')); return m ? m[0] : ''; };
  // Honors: named chairs and prizes in the funding list, plus honors marked Won.
  const honors = rows.filter((x) => /honor|chair/i.test(x.category)).map((x) => ({ name: x.award, year: y(x.start) || y(x.dates), from: 'funding' }));
  const hr = await env.ASSETS.fetch(new Request(SITE + '/data/honors.csv'));
  const hseed = hr.ok ? parseCsv(await hr.text()) : [];
  const hed = new Map((await listAll(env.STORE, 'l:')).filter((x) => x.type === 'honor').map((x) => [String(x.id), x]));
  const hids = new Set(hseed.map((x) => String(x.id)));
  for (const x of hseed.map((x) => ({ ...x, ...(hed.get(String(x.id)) || {}) })).concat([...hed.values()].filter((e) => !hids.has(String(e.id))))) {
    if (x.removed || x.status !== 'Won' || !String(x.name || '').trim()) continue;
    honors.push({ name: String(x.name).trim(), year: y(x.deadline) || y(x.updated_at), from: 'honors' });
  }
  return { funding: rows.filter((x) => !/honor|chair/i.test(x.category)), honors };
}

async function careerSummary(env, snap, force = false) {
  const [pubs, settings, edits, savedTalks, fh, rs, added] = await Promise.all([career.refreshPubs(env, force), career.getSettings(env), listAll(env.STORE, 'cx:'), listAll(env.STORE, 'ct:'), careerFunding(env), radar.getSettings(env), listAll(env.STORE, 'cp:')]);
  const talks = career.withSeedTalks(savedTalks);
  let snaps = (await env.STORE.get('career:snaps', 'json')) || [];
  const extra = { added, me: rs.me };
  let sum = career.summarize({ pubs, edits, talks, settings, snaps, ...extra, ...fh });
  if (snap && pubs.papers && pubs.papers.length && !pubs.error) { snaps = await career.snapshot(env, sum); sum = career.summarize({ pubs, edits, talks, settings, snaps, ...extra, ...fh }); }
  return { ...sum, pubs_checked: pubs.checked_at, pubs_error: pubs.error || '', settings, defaults: career.DEFAULTS, talks: talks.filter((t) => !t.removed), snaps, ...fh, me: { last: rs.me.last, initials: rs.me.initials }, talk_kinds: career.TALK_KINDS };
}

async function careerFetch(request, env, url) {
  if (!request.headers.get('cf-access-jwt-assertion')) return new Response('This site needs Cloudflare Access turned on first.', { status: 403 });
  if (isServiceToken(request)) return new Response('Service tokens cannot use this site.', { status: 403 });
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(fellowshipsAsset(request, url, '/career'));
  const p = url.pathname; const M = request.method;
  if (p === '/api/career/state' && M === 'GET') return json(await careerSummary(env, true, url.searchParams.get('refresh') === '1'));
  const readBody = async (max) => {
    const text = await request.text();
    if (text.length > max) return [null, json({ error: 'too large' }, 413)];
    try { const b = JSON.parse(text); return b && typeof b === 'object' ? [b, null] : [null, json({ error: 'bad body' }, 400)]; } catch { return [null, json({ error: 'bad json' }, 400)]; }
  };
  const who = request.headers.get('cf-access-authenticated-user-email') || '';
  if (p === '/api/career/settings' && M === 'PUT') {
    const [body, err] = await readBody(10000); if (err) return err;
    if (body.reset) { await env.STORE.delete('career:settings'); return json({ ok: true }); }
    await env.STORE.put('career:settings', JSON.stringify({ ...career.cleanSettings(body), updated_at: new Date().toISOString(), updated_by: who }));
    return json({ ok: true });
  }
  // Add a paper the automatic checks missed: look it up, then save it (cp: keys).
  if (p === '/api/career/add-paper' && M === 'POST') {
    const [body, err] = await readBody(4000); if (err) return err;
    let meta;
    try { meta = await career.resolvePaper(body.link); } catch (e) { return json({ error: e && e.message ? e.message : String(e) }, 422); }
    if (!meta.title) return json({ error: 'No title found for that link' }, 422);
    const id = career.paperId(meta.doi, meta.title);
    await env.STORE.put('cp:' + id, JSON.stringify({ ...pick({ ...meta, authors: meta.authors.join('|') }, career.ADDED_FIELDS), updated_at: new Date().toISOString(), updated_by: who }));
    return json({ ok: true, id, paper: meta });
  }
  const m = p.match(/^\/api\/career\/(talk|paper)\/([A-Za-z0-9_-]{1,64})$/);
  if (m && M === 'PUT') {
    const [body, err] = await readBody(MAX); if (err) return err;
    const row = pick(body, m[1] === 'talk' ? career.TALK_FIELDS : career.PAPER_FIELDS);
    if (who) row.updated_by = who;
    await env.STORE.put((m[1] === 'talk' ? 'ct:' : 'cx:') + m[2], JSON.stringify(row));
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

// Funder logo: the funder site's icon (Google's icon service, else the site's own
// favicon), cached at the edge for 30 days. Used by the grants and hub sites.
async function logoFetch(dom) {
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

// ---- Lab hub ----------------------------------------------------------------------
// Private to its own Access list (William and Lindsay): it shows grant data. It reads
// every site's data and stores only which to-dos were ticked off (KV hd:<key>).
const hubDeps = { actionItems, careerSummary, careerFunding, parseCsv, listAll, funderGroup };
async function hubFetch(request, env, url) {
  if (!request.headers.get('cf-access-jwt-assertion')) return new Response('This site needs Cloudflare Access turned on first.', { status: 403 });
  if (isServiceToken(request)) return new Response('Service tokens cannot use this site.', { status: 403 });
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(fellowshipsAsset(request, url, '/hub'));
  const p = url.pathname; const M = request.method;
  if (p === '/api/hub/state' && M === 'GET') return json(await hub.hubState(env, hubDeps));
  const lg = p.match(/^\/api\/logo\/([a-z0-9.-]{3,80})$/);
  if (lg && M === 'GET') return logoFetch(lg[1]);
  const m = p.match(/^\/api\/hub\/done\/([a-z0-9]{1,16})$/);
  if (m && M === 'PUT') {
    // Kept 120 days, long enough for any to-do to drop off the list by itself.
    await env.STORE.put('hd:' + m[1], JSON.stringify({ at: new Date().toISOString(), by: request.headers.get('cf-access-authenticated-user-email') || '' }), { expirationTtl: 120 * 86400 });
    return json({ ok: true });
  }
  if (m && M === 'DELETE') { await env.STORE.delete('hd:' + m[1]); return json({ ok: true }); }
  return json({ error: 'not found' }, 404);
}

export default {
  async scheduled(event, env, ctx) {
    setNcbiKey(env.NCBI_API_KEY);
    if (event.cron === RADAR_CRON) {
      ctx.waitUntil(radar.runStep(env).then((r) => console.log('radar step', JSON.stringify(r))));
      return;
    }
    // Cached data only (see nihData), and every outcome is saved in KV
    // (email:last, shown by GET /api/email-status) so a miss can be explained.
    const run = sendWeekly({ ...env, CACHE_ONLY: true }, false)
      .catch((e) => ({ sent: 0, errors: ['crashed: ' + (e && e.stack ? e.stack : e)] }))
      .then(async (r) => {
        console.log('weekly email', JSON.stringify(r));
        if (r.sent || (r.errors && r.errors.length) || !/^already sent/.test(r.reason || '')) await env.STORE.put('email:last', JSON.stringify({ at: new Date().toISOString(), cron: event.cron, ...r }));
      });
    ctx.waitUntil(run);
  },

  async fetch(request, env) {
    setNcbiKey(env.NCBI_API_KEY);
    const url = new URL(request.url);
    const fellowships = url.hostname === FELLOWSHIPS_HOST;
    if (url.hostname === RADAR_HOST) return radarFetch(request, env, url);
    if (url.hostname === CAREER_HOST) return careerFetch(request, env, url);
    if (url.hostname === HUB_HOST) return hubFetch(request, env, url);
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
      if (/^\/(fellowships|radar|career|hub)(\/|$)/.test(url.pathname)) return new Response('Not found', { status: 404 });
      return env.ASSETS.fetch(request);
    }
    const pre = fellowships ? 'f' : '';

    if (fellowships && url.pathname === '/api/roster-profile' && request.method === 'GET') {
      return json({ generated_at: new Date().toISOString(), people: await rosterProfile(env) });
    }

    // Funder logo: the funder site's icon, fetched once and cached for 30 days.
    const lg = url.pathname.match(/^\/api\/logo\/([a-z0-9.-]{3,80})$/);
    if (lg && request.method === 'GET') return logoFetch(lg[1]);

    if (!fellowships && url.pathname === '/api/nih' && request.method === 'GET') {
      return json(await nihData(env, url.searchParams.get('refresh') === '1'));
    }

    if (url.pathname === '/api/state' && request.method === 'GET') {
      const [grants, current, roster, log, settings] = await Promise.all([listAll(env.STORE, pre + 'g:'), listAll(env.STORE, pre + 'c:'), listAll(env.STORE, pre + 'r:'), listAll(env.STORE, pre + 'l:'), listAll(env.STORE, pre + 's:')]);
      // The grants site gets lab member names (only names and roles) from the
      // fellowships roster, for the Team checkboxes.
      const lab = fellowships ? [] : await labNames(env);
      const fellow = fellowships ? null : await fellowSummary(env);
      return json({ grants, current, roster, log, lab, fellow, settings });
    }

    // The last scheduled email attempt and whether this week's email went out.
    if (url.pathname === '/api/email-status' && request.method === 'GET') {
      const w = await readJson(env, '/data/weekly.json');
      return json({ last_run: await env.STORE.get('email:last', 'json'), week: w && w.week, sent_at: w && w.week ? await env.STORE.get('sent:' + w.week) : null });
    }

    // Send (or re-send) this week's email now; only signed-in users reach this.
    // On the fellowships site, ?test=1 sends a fellowships test email.
    if (url.pathname === '/api/send-weekly' && request.method === 'POST') {
      return json(url.searchParams.get('test') === '1' ? await sendTest(env, fellowships ? 'fellowships' : 'grants') : await sendWeekly(env, true));
    }

    const m = url.pathname.match(/^\/api\/(grants|current|roster|log|settings)\/([A-Za-z0-9_-]{1,64})$/);
    if (m && request.method === 'PUT') {
      const text = await request.text();
      if (text.length > MAX) return json({ error: 'too large' }, 413);
      let body;
      try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
      if (!body || typeof body !== 'object') return json({ error: 'bad body' }, 400);
      const [, kind, id] = m;
      let row = pick(body, KIND[kind][1]);
      // Roster: lay the change over what is already saved, so a page that only
      // knows part of a person's row can never blank the rest of it.
      if (kind === 'roster') {
        const old = await env.STORE.get(pre + KIND[kind][0] + id, 'json');
        if (old && typeof old === 'object') row = { ...old, ...row };
      }
      const who = request.headers.get('cf-access-authenticated-user-email');
      if (who) row.updated_by = who;
      await env.STORE.put(pre + KIND[kind][0] + id, JSON.stringify(row));
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
};
