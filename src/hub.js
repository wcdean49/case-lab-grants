// Lab hub (case.williamdeanbtc.com): one page with this week's to-dos from the
// grants, fellowships, career and radar sites, plus a snapshot of each and the
// funding runway. Private to the people on its own Access list (William and
// Lindsay), because it shows grant data. It only reads other sites' data; the
// one thing it stores is which to-dos someone ticked off (KV hd:<key>).
import { rwRunway } from './runway.js';

export const HUB_SITE = 'https://case.williamdeanbtc.com';
const SITE = 'https://grants.williamdeanbtc.com';
const FSITE = 'https://fellowships.williamdeanbtc.com';
const CSITE = 'https://career.williamdeanbtc.com';
const RSITE = 'https://radar.williamdeanbtc.com';
const DAY = 864e5;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const tOf = (v) => Date.parse(v + 'T00:00:00Z');
const fmtDay = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const money = (v) => { v = Math.max(0, Math.round(v)); return v >= 1e6 ? '$' + (v / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M' : '$' + Math.round(v / 1e3) + 'K'; };
// Short stable id for a to-do, so ticking it off survives the list changing.
export function itemKey(site, title, t) {
  const s = `${site}|${title}|${t ? new Date(t).toISOString().slice(0, 10) : ''}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const abs = (base, link) => (/^https?:\/\//.test(link || '') ? link : link ? base + '/' + String(link).replace(/^\//, '') : base);

// d: helpers from worker.js (actionItems, careerSummary, careerFunding, parseCsv,
// listAll, funderGroup).
export async function hubState(env, d) {
  const now = Date.now();
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const items = []; const errors = [];
  const push = (site, x) => items.push({ site, t: x.t == null ? null : x.t, title: x.title, detail: x.detail || '', link: x.link || '', lindsay: !!x.lindsay, kind: x.kind || (/may have passed|PubMed Central/.test(x.title) ? 'check' : 'todo') });
  const csv = async (path) => { const r = await env.ASSETS.fetch(new Request(SITE + path)); return r.ok ? d.parseCsv(await r.text()) : []; };
  const json = async (path) => { try { const r = await env.ASSETS.fetch(new Request(SITE + path)); return r.ok ? await r.json() : null; } catch { return null; } };
  const safe = async (name, fn) => { try { return await fn(); } catch (e) { errors.push(name + ': ' + (e && e.message ? e.message : e)); return null; } };

  const [opps, fopps, gst, fst, gw, fw, settings] = await Promise.all([
    csv('/data/opportunities.csv'), csv('/fellowships/data/opportunities.csv'),
    d.listAll(env.STORE, 'g:'), d.listAll(env.STORE, 'fg:'),
    json('/data/weekly.json'), json('/fellowships/data/weekly.json'),
    env.STORE.get('s:runway', 'json'),
  ]);
  const gmap = new Map(gst.map((x) => [String(x.id), x]));
  const fmap = new Map(fst.map((x) => [String(x.id), x]));

  // Needs attention from each tracker (same list as the Monday email).
  await safe('grants', async () => {
    for (const x of await d.actionItems(env, false)) push('grants', { t: x.t, title: x.opportunity, detail: x.detail, link: abs(SITE, x.link) });
  });
  await safe('fellowships', async () => {
    for (const x of await d.actionItems(env, true)) push('fellowships', { t: x.t, title: x.opportunity, detail: x.detail, link: abs(FSITE, x.link), lindsay: /^Letter from Lindsay/.test(x.opportunity) });
  });

  // Deadlines for applications in progress, and strong fits nobody has decided on.
  const WORKING = ['Considering', 'Planned', 'Drafting'];
  const decide = [];
  for (const o of opps) {
    if (!isDay(o.deadline_date)) continue;
    const t = tOf(o.deadline_date); if (t < today || t - today > 60 * DAY) continue;
    const s = gmap.get(String(o.id)) || {}; if (s.removed) continue;
    const st = s.status || 'Not started';
    const link = SITE + '/?find=' + encodeURIComponent(o.id);
    if (WORKING.includes(st)) push('grants', { t, title: 'Deadline: ' + o.opportunity, detail: [st, s.owner, 'due ' + fmtDay(t) + (o.date_status === 'confirmed' ? '' : ' (estimate)')].filter(Boolean).join(' · '), link, kind: 'deadline' });
    else if (st === 'Not started' && ['Strong', 'Good'].includes(o.fit_level) && t - today <= 45 * DAY && o.limited !== 'yes') decide.push({ t, title: 'Decide whether to apply: ' + o.opportunity, detail: `${o.fit_level} fit · due ${fmtDay(t)}${o.amount ? ' · ' + String(o.amount).slice(0, 70) : ''}`, link, lindsay: true, kind: 'decide' });
  }
  decide.sort((a, b) => a.t - b.t).slice(0, 4).forEach((x) => push('grants', x));
  for (const o of fopps) {
    if (!isDay(o.deadline_date)) continue;
    const t = tOf(o.deadline_date); if (t < today || t - today > 60 * DAY) continue;
    const s = fmap.get(String(o.id)) || {}; if (s.removed || !WORKING.includes(s.status)) continue;
    push('fellowships', { t, title: 'Fellowship deadline: ' + o.opportunity + (s.owner ? ' (' + s.owner + ')' : ''), detail: [s.status, 'due ' + fmtDay(t) + (o.date_status === 'confirmed' ? '' : ' (estimate)')].join(' · '), link: FSITE + '/?find=' + encodeURIComponent(o.id), kind: 'deadline' });
  }

  // Funding runway.
  const runway = await safe('runway', async () => {
    const { funding } = await d.careerFunding(env);
    const m = rwRunway(funding, { need: settings && settings.need_usd, horizon: settings && settings.horizon, opps, status: gmap, group: d.funderGroup, now });
    const fg = m.firstGap;
    if (fg && fg.year <= new Date(now).getUTCFullYear() + 2) {
      const top = (m.fill[fg.year] || []).slice(0, 3).map((c) => `${c.name} (due ${fmtDay(tOf(c.deadline))})`);
      push('runway', { t: Date.UTC(fg.year, 0, 1), title: `Funding gap in ${fg.year}: ${money(fg.short)} short`, detail: top.length ? 'Could fill it: ' + top.join('; ') : 'No open grant in the list starts in time yet', link: SITE + '/?tab=runway', kind: 'gap' });
    }
    return {
      need: m.need, typed: m.typed, covered_through: m.coveredThrough, first_gap: fg ? { year: fg.year, short: fg.short, pending: fg.pending } : null,
      years: m.years.map((y) => ({ year: y.year, funded: y.funded, need: y.need, short: y.short, gap: y.gap, pending: y.pending })),
      awards: m.list.map((a) => ({ label: a.label, end: new Date(a.end - DAY).toISOString().slice(0, 7), per_year: a.perYear })),
      dated: m.dated.map((a) => ({ label: a.label, end: new Date(a.end - DAY).toISOString().slice(0, 7) })),
      missing: m.miss.length, pending: m.pending.length,
      // Awards running now, for the logo strip.
      funders: funding.filter((f) => /active/i.test(f.status || '') && !/ended|past/i.test(f.status || '')).map((f) => ({ award: f.award, category: f.category || '' })),
    };
  });

  // Career: countdowns, a few numbers, and gaps to act on.
  const career = await safe('career', async () => {
    const c = await d.careerSummary(env, false);
    for (const g of c.gaps.filter((x) => x.level === 'warn')) push('career', { t: null, title: g.title, detail: g.detail, link: abs(CSITE, g.link), lindsay: true, kind: 'gap' });
    const m = c.metrics;
    return { countdowns: c.countdowns.filter((x) => x.key !== 'packet'), metrics: { cites: m.cites, cites_week: m.cites_week, cites_year: m.cites_year, senior_mit: m.senior_mit, senior_per_year: m.senior_per_year, talks_12: m.talks_12, h: m.h }, info: c.gaps.filter((x) => x.level !== 'warn').map((g) => g.title).slice(0, 3), error: c.pubs_error || '' };
  });

  // Literature radar: this week's top papers and journal club.
  const radar = await safe('radar', async () => {
    const weeks = (await env.STORE.get('radar:weeks', 'json')) || [];
    const wk = weeks.length ? weeks[weeks.length - 1].week : null;
    const doc = wk ? await env.STORE.get('radar:wk:' + wk, 'json') : null;
    const rr = await d.listAll(env.STORE, 'rr:');
    for (const x of rr) {
      if (x.removed || !isDay(x.jc_date)) continue;
      const t = tOf(x.jc_date); if (t < today - DAY || t - today > 14 * DAY) continue;
      push('radar', { t, title: 'Journal club: ' + (x.title || 'paper'), detail: [x.presenter ? 'presenting: ' + x.presenter : '', fmtDay(t)].filter(Boolean).join(' · '), link: /^https?:\/\//.test(x.link || '') ? x.link : RSITE + '/?tab=reading', lindsay: true, kind: 'event' });
    }
    if (!doc) return { week: null };
    const P = (id) => doc.papers && doc.papers[id];
    const brief = (p) => ({ title: p.title, link: p.link, journal: p.journal || '', summary: p.summary || '', labs: p.labs || [] });
    return {
      week: doc.week, counts: doc.counts || {},
      top: (doc.top || []).slice(0, 3).map(P).filter(Boolean).map(brief),
      jc: (doc.jc || []).map((x) => [P(x.id), x]).filter(([p]) => p).slice(0, 3).map(([p, x]) => ({ ...brief(p), why: x.why || '' })),
      citing: ((doc.citations && doc.citations.new) || []).length,
    };
  });

  const weekly = (w, sitemap, st) => {
    const active = {}; for (const x of st.values()) if (!x.removed && x.status) active[x.status] = (active[x.status] || 0) + 1;
    return { week: (w && w.week) || '', summary: (w && w.summary) || '', new: ((w && w.new) || []).slice(0, 5).map((x) => ({ title: x.opportunity, link: x.link || '', detail: x.detail || '' })), new_count: ((w && w.new) || []).length, status: active, site: sitemap };
  };

  // Ticked-off items.
  const doneList = await d.listAll(env.STORE, 'hd:');
  const done = Object.fromEntries(doneList.map((x) => [x.id, { at: x.at || '', by: x.by || '' }]));
  for (const it of items) it.key = itemKey(it.site, it.title, it.t);
  items.sort((a, b) => (a.t == null) - (b.t == null) || (a.t || 0) - (b.t || 0));
  return {
    generated_at: new Date(now).toISOString(), today: new Date(today).toISOString().slice(0, 10),
    items, done, runway, career, radar,
    grants: weekly(gw, SITE, gmap), fellowships: weekly(fw, FSITE, fmap),
    sites: { grants: SITE, fellowships: FSITE, career: CSITE, radar: RSITE },
    errors,
  };
}

// One line for the Monday email (grants section) and a link to the hub.
export function runwayLine(r) {
  if (!r || !r.need) return '';
  const fg = r.first_gap;
  return fg ? `Funding runway: current awards cover the ${money(r.need)} yearly budget through ${r.covered_through == null ? 'none of the years shown' : r.covered_through}; ${fg.year} is ${money(fg.short)} short.` : `Funding runway: current awards cover the ${money(r.need)} yearly budget for every year shown.`;
}
