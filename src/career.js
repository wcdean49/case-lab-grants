// Living CV and promotion tracker (career.williamdeanbtc.com).
//
// No one has to type anything for the main parts:
//   papers      her PubMed papers (same name search as the radar's Settings tab),
//               with author position, from NCBI E-utilities
//   preprints   bioRxiv, medRxiv and other preprints from Europe PMC, which lists
//               preprints within a day or two of posting (PubMed only has some);
//               the radar's bioRxiv list is the backup. Anything still missing
//               (an arXiv preprint, a brand-new post) can be added by DOI or link
//   citations   NIH iCite (citation counts, Relative Citation Ratio, citations by
//               year); if iCite is down, the radar's PubMed "cited in" counts
//   funding     her awards and honors, read from the grants site's list and edits
//   countdowns  promotion and tenure review dates, editable on the Settings tab
// Talks are the one list people add to (invited talks feed a gap alert).
//
// KV keys (all in STORE):
//   career:settings   dates and goals (Settings tab)
//   career:pubs       papers and citation data, refreshed at most once a day
//   career:snaps      [{week, cites, papers, senior}] one per Monday, for the trend
//   cx:<id>           per-paper edits: hide (not her), senior (true/false override);
//                     id is the PMID, or d<DOI with _ for symbols> for preprints
//   cp:<id>           papers added by hand (DOI, bioRxiv or arXiv link)
//   ct:<id>           talks log

import { personQuery, getSettings as radarSettings, mondayOf, normTitle } from './radar.js';
import { ncbiFetch } from './ncbi.js';

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const ICITE = 'https://icite.od.nih.gov/api/pubs';
const UA = { 'user-agent': 'CaseLabCareer/1.0 (private lab CV tracker)' };
const DAY = 864e5;
export const CAREER_SITE = 'https://career.williamdeanbtc.com';
export const TALK_FIELDS = ['date', 'kind', 'title', 'host', 'place', 'link', 'notes', 'removed', 'updated_at'];
export const PAPER_FIELDS = ['hide', 'senior', 'note', 'updated_at'];
export const ADDED_FIELDS = ['doi', 'title', 'authors', 'journal', 'date', 'kind', 'link', 'removed', 'updated_at'];
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
// A stable id for papers without a PMID (keys allow letters, digits, _ and -).
export const paperId = (doi, title = '') => 'd' + String(doi || title).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 62);
export const TALK_KINDS = ['Invited seminar', 'Keynote or plenary', 'Invited conference talk', 'Selected conference talk', 'Named lecture', 'Panel or study section', 'Other'];
// Kinds that count as "invited" for the gap alert.
const INVITED = new Set(['Invited seminar', 'Keynote or plenary', 'Invited conference talk', 'Named lecture']);

// Trips William asked to have on the Talks tab (Dec 25, 2026). They work like the
// CSV seeds on the grants site: a saved ct:<id> row (an edit or a removal made on
// the page) replaces the seed. A "?" means the trip isn't confirmed. William
// confirmed all five are invited, so they count as invited talks once they happen.
export const SEED_TALKS = [
  { id: 'trip-2027-dc', date: '2027-03-10', kind: 'Invited seminar', host: 'Washington DC trip? (Mar 10–12)', place: 'Washington, DC' },
  { id: 'trip-2027-loyola', date: '2027-05-12', kind: 'Invited seminar', host: 'Visit Loyola (May 12–14)', place: 'Chicago, IL' },
  { id: 'trip-2027-adhesion', date: '2027-06-26', kind: 'Invited conference talk', host: 'Cell Contact and Adhesion (Jun 26–Jul 2)', place: 'Bethel, ME' },
  { id: 'trip-2027-protein-society', date: '2027-07-09', kind: 'Invited conference talk', host: 'Protein Society Meeting? (Jul 9–13)', place: 'San Francisco, CA' },
  { id: 'trip-2027-st-jude', date: '2027-07-26', kind: 'Invited seminar', host: 'St Jude Trip (Jul 26–29)', place: 'Memphis, TN' },
].map((t) => ({ title: '', ...t }));
export function withSeedTalks(saved) {
  const ids = new Set(saved.map((t) => String(t.id)));
  return [...SEED_TALKS.filter((t) => !ids.has(t.id)), ...saved];
}

// ---- Settings ---------------------------------------------------------------
// Dates confirmed by William on Dec 13, 2026: associate professor promotion
// decision July 2027; tenure packet due July 2028; MIT's tenure decision May 2029.
export const DEFAULTS = {
  mit_start: '2021-01-01',
  promo_date: '2027-07-01',
  promo_label: 'Associate professor promotion decision',
  packet_due: '2028-07-01',
  packet_label: 'Tenure packet due',
  tenure_date: '2029-05-01',
  tenure_label: 'MIT tenure decision',
  tenure_note: 'MIT decides on tenure in May 2029',
  packet_months: 6,
  senior_goal: 2,
  talks_goal: 4,
  paper_gap_months: 12,
  talk_gap_months: 12,
};
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
export function cleanSettings(s) {
  s = s && typeof s === 'object' ? s : {};
  // Settings saved before the packet due date existed had placeholder tenure
  // dates: drop those so the confirmed dates apply.
  if (!isDay(s.packet_due)) { s = { ...s }; for (const k of ['promo_label', 'tenure_date', 'tenure_label', 'tenure_note', 'packet_months']) delete s[k]; }
  const d = DEFAULTS; const str = (v, dv, n = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : dv);
  return {
    mit_start: isDay(s.mit_start) ? s.mit_start : d.mit_start,
    promo_date: isDay(s.promo_date) ? s.promo_date : d.promo_date,
    promo_label: str(s.promo_label, d.promo_label),
    packet_due: isDay(s.packet_due) ? s.packet_due : d.packet_due,
    packet_label: str(s.packet_label, d.packet_label),
    tenure_date: isDay(s.tenure_date) ? s.tenure_date : d.tenure_date,
    tenure_label: str(s.tenure_label, d.tenure_label),
    tenure_note: typeof s.tenure_note === 'string' ? s.tenure_note.trim().slice(0, 200) : d.tenure_note,
    packet_months: num(s.packet_months, d.packet_months, 0, 36),
    senior_goal: num(s.senior_goal, d.senior_goal, 0, 20),
    talks_goal: num(s.talks_goal, d.talks_goal, 0, 50),
    paper_gap_months: num(s.paper_gap_months, d.paper_gap_months, 1, 60),
    talk_gap_months: num(s.talk_gap_months, d.talk_gap_months, 1, 60),
  };
}
export async function getSettings(env) { return cleanSettings(await env.STORE.get('career:settings', 'json')); }

// ---- Papers -----------------------------------------------------------------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (v) => String(v || '').replace(/<[^>]+>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m)).replace(/\s+/g, ' ').trim();
const errMsg = (e) => (e && e.message ? e.message : String(e));
async function postForm(url, params) {
  const r = await ncbiFetch(url, { method: 'POST', headers: { ...UA, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).hostname);
  return r.json();
}

// Which author she is: "Case LB" style names from esummary.
export function authorPos(authors, me) {
  const last = me.last.toLowerCase(); const ini = me.initials.toUpperCase();
  const idx = authors.findIndex((a) => {
    const m = /^(.*\S)\s+([A-Z]{1,4})$/.exec(String(a).trim());
    if (!m || m[1].toLowerCase() !== last) return false;
    return m[2].startsWith(ini) || ini.startsWith(m[2]);
  });
  if (idx < 0) return { idx, pos: 'unknown' };
  if (authors.length === 1) return { idx, pos: 'senior' };
  return { idx, pos: idx === authors.length - 1 ? 'senior' : idx === 0 ? 'first' : 'middle' };
}
export function kindOf(types) {
  if (types.includes('Preprint')) return 'preprint';
  if (types.some((t) => /^(Comment|Editorial|Erratum|Published Erratum|Retraction|News|Letter|Retracted Publication)/i.test(t))) return 'other';
  if (types.some((t) => /^(Review|Systematic Review)$/i.test(t))) return 'review';
  return 'research';
}

async function esummaryFull(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const j = await postForm(EUTILS + 'esummary.fcgi', { db: 'pubmed', retmode: 'json', tool: 'case-lab-career', id: ids.slice(i, i + 200).join(',') });
    const r = j.result || {};
    for (const id of r.uids || []) {
      const x = r[id] || {};
      const ids2 = x.articleids || [];
      const sd = String(x.sortpubdate || x.pubdate || '').slice(0, 10).replace(/\//g, '-');
      out.set(String(id), {
        pmid: String(id), title: unxml(x.title).replace(/\.$/, ''), journal: x.source || '', journal_full: x.fulljournalname || '',
        date: /^\d{4}-\d{2}-\d{2}$/.test(sd) ? sd : (String(x.pubdate || '').slice(0, 4) + '-01-01'),
        volume: x.volume || '', issue: x.issue || '', pages: x.pages || '',
        doi: String((ids2.find((a) => a.idtype === 'doi') || {}).value || '').toLowerCase(),
        pmcid: String((ids2.find((a) => a.idtype === 'pmc') || {}).value || ''),
        authors: (x.authors || []).filter((a) => !a.authtype || a.authtype === 'Author').map((a) => a.name).filter(Boolean),
        types: (x.pubtype || []).map(String),
      });
    }
  }
  return out;
}

// NIH iCite: citation counts, RCR and citations by year (no key needed).
async function icite(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const r = await fetch(ICITE + '?legacy=false&pmids=' + ids.slice(i, i + 200).join(','), { headers: { ...UA, accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' from iCite');
    for (const x of (await r.json()).data || []) {
      const byYear = {};
      for (const o of x.citedByPmidsByYear || []) for (const y of Object.values(o || {})) if (y) byYear[y] = (byYear[y] || 0) + 1;
      const rcr = x.rcr ?? x.relative_citation_ratio;
      out.set(String(x.pmid ?? x._id), {
        cites: Number(x.citedByPmidCount ?? x.citation_count ?? 0) || 0,
        rcr: rcr == null ? null : Math.round(Number(rcr) * 100) / 100,
        pct: x.nihRcrPercentile ?? x.nih_percentile ?? null,
        provisional: !!(x.rcrIsProvisional ?? x.provisional),
        by_year: byYear,
        // Paper details, used only if PubMed's summaries can't be fetched.
        meta: {
          title: String(x.title || '').replace(/\.$/, ''), journal: x.journalNameIso || x.journal || '',
          date: x.pubYear || x.year ? `${x.pubYear || x.year}-01-01` : '', doi: String(x.doi || '').toLowerCase(),
          authors: Array.isArray(x.authors) ? x.authors.map((a) => { const ln = a.lastName || String(a.fullName || '').split(',')[0]; const fn = a.firstName || String(a.fullName || '').split(',')[1] || ''; return `${ln} ${fn.split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join('')}`.trim(); }) : String(x.authors || '').split(/,\s*/).filter(Boolean),
          volume: '', issue: '', pages: '', pmcid: '', types: [],
        },
      });
    }
  }
  return out;
}

export async function refreshPubs(env, force = false) {
  const KEY = 'career:pubs';
  const prev = await env.STORE.get(KEY, 'json');
  // A good check lasts a day; after a failed one, try again after an hour.
  if (!force && prev && Date.now() - Date.parse(prev.checked_at) < (prev.error ? 3600e3 : DAY)) return prev;
  // The scheduled email uses the last check (a new one can pass its CPU limit).
  if (env.CACHE_ONLY) return prev || { checked_at: '', source: '', papers: [], errors: [], error: 'not checked yet' };
  const rs = await radarSettings(env); const me = rs.me;
  const out = { checked_at: new Date().toISOString(), source: 'iCite', papers: [], errors: [], query: personQuery(me) + ` AND ${me.since}:3000[dp]` };
  let ids = [];
  try {
    const j = await postForm(EUTILS + 'esearch.fcgi', { db: 'pubmed', retmode: 'json', retmax: '400', sort: 'pub_date', tool: 'case-lab-career', term: out.query });
    if ((j.esearchresult || {}).ERROR) throw new Error(j.esearchresult.ERROR);
    ids = (j.esearchresult || {}).idlist || [];
    if (!ids.length) out.errors.push('PubMed found no papers for her name; check the name on the radar Settings tab');
  } catch (e) { out.errors.push('PubMed search: ' + errMsg(e)); }
  let meta = new Map();
  if (ids.length) { try { meta = await esummaryFull(ids); } catch (e) { out.errors.push('PubMed details: ' + errMsg(e)); } }
  let cit = new Map();
  if (ids.length) {
    try { cit = await icite(ids); } catch (e) {
      out.errors.push('iCite: ' + errMsg(e) + ' (using PubMed Central counts, which run low)');
      out.source = 'PubMed Central';
      for (const m of (await env.STORE.get('radar:mine', 'json')) || []) cit.set(String(m.pmid), { cites: m.cited_by || 0, rcr: null, pct: null, provisional: false, by_year: {} });
    }
  }
  const old = new Map(((prev && prev.papers) || []).filter((p) => p.pmid).map((p) => [p.pmid, p]));
  // PubMed summaries failed: use iCite's details for papers not seen before.
  let fromIcite = 0;
  for (const id of ids) if (!meta.has(id) && !old.has(id) && cit.get(id) && cit.get(id).meta && cit.get(id).meta.title) { meta.set(id, { pmid: id, journal_full: '', ...cit.get(id).meta }); fromIcite++; }
  if (fromIcite) out.errors.push(`details for ${fromIcite} paper${fromIcite === 1 ? '' : 's'} came from iCite instead (year only, no review or preprint label)`);
  for (const id of ids) {
    const m = meta.get(id) || old.get(id);
    if (!m) continue;
    const c = cit.get(id) || (old.get(id) ? { cites: old.get(id).cites, rcr: old.get(id).rcr, pct: old.get(id).pct, provisional: old.get(id).provisional, by_year: old.get(id).by_year } : { cites: 0, rcr: null, pct: null, provisional: false, by_year: {} });
    const { idx, pos } = authorPos(m.authors, me);
    const { meta: _m, ...c2 } = c;
    out.papers.push({ ...m, ...c2, id, link: 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/', source: 'PubMed', pos, idx, n_auth: m.authors.length, kind: m.kind || kindOf(m.types || []) });
  }
  // Preprints PubMed doesn't have: Europe PMC first, the radar's bioRxiv list if that fails.
  const seen = new Set(out.papers.flatMap((p) => [p.doi, normTitle(p.title)]).filter(Boolean));
  let pre = [];
  try { pre = await europePmcPreprints(me); } catch (e) {
    out.errors.push('Europe PMC preprints: ' + errMsg(e));
    pre = ((await env.STORE.get('radar:pp', 'json')) || []).filter((x) => x.who === me.name && x.doi)
      .map((x) => ({ title: x.title, doi: x.doi, date: x.posted || '', journal: 'bioRxiv', authors: [], link: 'https://doi.org/' + x.doi }));
  }
  for (const x of pre) {
    if (seen.has(x.doi) || seen.has(normTitle(x.title))) continue;
    seen.add(x.doi); seen.add(normTitle(x.title));
    out.papers.push(asPaper(x, me, 'Europe PMC'));
  }
  // A preprint that later came out in a journal is listed once, as the journal paper.
  const pub = new Set(out.papers.filter((p) => p.kind !== 'preprint').map((p) => normTitle(p.title)));
  for (const p of out.papers) if (p.kind === 'preprint' && pub.has(normTitle(p.title))) p.superseded = true;
  if (!out.papers.length && prev && (prev.papers || []).length) {
    return { ...prev, error: out.errors.join('; ') + ` (showing the check from ${prev.checked_at.slice(0, 10)})` };
  }
  out.error = out.errors.join('; ');
  await env.STORE.put(KEY, JSON.stringify(out));
  return out;
}

// ---- Preprints and papers added by hand -----------------------------------------
const initialsOk = (want, got) => { got = String(got || '').toUpperCase(); want = String(want || '').toUpperCase(); return !!got && !!want && (got.startsWith(want) || want.startsWith(got)); };
const instRe = (inst) => { const w = String(inst || '').split('|').map((x) => x.trim()).filter(Boolean); return w.length ? new RegExp(w.map((x) => x.replace(/[.*+?^${}()[\]\\]/g, '\\$&')).join('|'), 'i') : null; };
export function asPaper(x, me, source) {
  const authors = x.authors || [];
  const { idx, pos } = authorPos(authors, me);
  const doi = String(x.doi || '').toLowerCase();
  return {
    id: paperId(doi, x.title), pmid: '', doi, title: String(x.title || '').replace(/\.$/, ''), journal: x.journal || 'Preprint', journal_full: '', date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : (String(x.date || '').slice(0, 4) || '1900') + '-01-01',
    volume: '', issue: '', pages: '', authors, types: [], kind: x.kind || 'preprint', link: x.link || (doi ? 'https://doi.org/' + doi : ''), source,
    cites: 0, rcr: null, pct: null, provisional: false, by_year: {}, pos: authors.length ? pos : 'unknown', idx, n_auth: authors.length,
  };
}

// Europe PMC lists bioRxiv, medRxiv, Research Square and other preprints, usually
// within a day or two of posting. Matched by her last name and initials; if
// Europe PMC gives her affiliation, it must be one of her institutions.
export async function europePmcPreprints(me) {
  const q = `AUTH:"${me.last} ${me.initials}" AND SRC:PPR AND FIRST_PDATE:[${me.since || 2010}-01-01 TO 3000-12-31]`;
  const r = await fetch(EPMC + '?' + new URLSearchParams({ query: q, resultType: 'core', format: 'json', pageSize: '100', sort: 'FIRST_PDATE_D desc' }), { headers: { ...UA, accept: 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from Europe PMC');
  const j = await r.json(); const re = instRe(me.inst);
  const out = [];
  for (const x of ((j.resultList || {}).result || [])) {
    const au = ((x.authorList || {}).author || []);
    const her = au.find((a) => String(a.lastName || '').toLowerCase() === me.last.toLowerCase() && initialsOk(me.initials, a.initials));
    if (!her) continue;
    const aff = (((her.authorAffiliationDetailsList || {}).authorAffiliation) || []).map((a) => a.affiliation || '').join(' ') || her.affiliation || '';
    if (aff && re && !re.test(aff)) continue;
    const doi = String(x.doi || '').toLowerCase();
    out.push({
      title: unxml(x.title), doi, date: x.firstPublicationDate || x.pubYear || '', journal: ((x.bookOrReportDetails || {}).publisher) || 'Preprint',
      authors: au.map((a) => (a.lastName ? `${a.lastName} ${a.initials || ''}`.trim() : a.collectiveName || a.fullName || '')).filter(Boolean),
      link: doi ? 'https://doi.org/' + doi : 'https://europepmc.org/article/PPR/' + x.id,
    });
  }
  return out;
}

// "Add a paper": a DOI, a doi.org/bioRxiv/medRxiv link or an arXiv link or id.
const nameToShort = (full) => { const p = String(full || '').trim().split(/\s+/); if (p.length < 2) return p[0] || ''; const last = p.pop(); return `${last} ${p.map((w) => w[0].toUpperCase()).join('')}`; };
export async function resolvePaper(input) {
  const s = String(input || '').trim();
  const ax = /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})|^arxiv:\s*(\d{4}\.\d{4,5})|10\.48550\/arxiv\.(\d{4}\.\d{4,5})|^(\d{4}\.\d{4,5})(?:v\d+)?$/i.exec(s);
  if (ax) {
    const id = ax[1] || ax[2] || ax[3] || ax[4];
    const r = await fetch('https://export.arxiv.org/api/query?id_list=' + id, { headers: UA });
    if (!r.ok) throw new Error('arXiv answered HTTP ' + r.status);
    const xml = await r.text(); const e = (xml.split('<entry>')[1] || '').split('</entry>')[0];
    const t = unxml((/<title>([\s\S]*?)<\/title>/.exec(e) || [])[1]);
    if (!t) throw new Error('arXiv has no paper ' + id);
    return { title: t, doi: '10.48550/arxiv.' + id, date: ((/<published>(\d{4}-\d{2}-\d{2})/.exec(e) || [])[1]) || '', journal: 'arXiv', kind: 'preprint', link: 'https://arxiv.org/abs/' + id, authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => nameToShort(unxml(m[1]))) };
  }
  if (/pubmed\.ncbi\.nlm\.nih\.gov\/\d+/.test(s)) throw new Error('PubMed papers appear by themselves within a day; press "Check PubMed and iCite now"');
  const dm = /(10\.\d{4,9}\/[^\s?#]+?)(?:v\d+)?(?:\.full(?:\.pdf)?|\.abstract)?\/?$/i.exec(s) || /(10\.\d{4,9}\/[^\s?#]+)/i.exec(s);
  if (!dm) throw new Error('Paste a DOI, or a doi.org, bioRxiv, medRxiv or arXiv link');
  const doi = dm[1].toLowerCase();
  const r = await fetch('https://api.crossref.org/works/' + encodeURIComponent(doi), { headers: { ...UA, accept: 'application/json' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'Crossref doesn\'t know this DOI yet (new preprints can take a day); try again tomorrow' : 'Crossref answered HTTP ' + r.status);
  const m = (await r.json()).message || {};
  const dp = ((m.posted || m['published-online'] || m['published-print'] || m.issued || m.created || {})['date-parts'] || [[]])[0];
  const date = dp && dp[0] ? `${dp[0]}-${String(dp[1] || 1).padStart(2, '0')}-${String(dp[2] || 1).padStart(2, '0')}` : '';
  const pre = m.type === 'posted-content';
  return {
    title: unxml((m.title || [])[0] || ''), doi, date, kind: pre ? 'preprint' : 'research',
    journal: pre ? ((m.institution || [])[0] || {}).name || m.publisher || 'Preprint' : (m['short-container-title'] || m['container-title'] || [])[0] || '',
    link: 'https://doi.org/' + doi,
    authors: (m.author || []).map((a) => (a.family ? `${a.family} ${String(a.given || '').split(/[\s.-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join('')}`.trim() : a.name || '')).filter(Boolean),
  };
}

// ---- Summary: metrics, countdowns and gap alerts ------------------------------
const tOf = (d) => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
const addMonths = (d, n) => { const x = new Date(tOf(d)); x.setUTCMonth(x.getUTCMonth() - n); return x.toISOString().slice(0, 10); };
const fmtMonth = (d) => new Date(tOf(d)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
// "1 year 7 months" style, from today.
export function until(d, now = Date.now()) {
  const t = tOf(d); const days = Math.round((t - now) / DAY);
  const a = new Date(now); const b = new Date(t);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
  if (days < 0) return { days, months: 0, text: 'passed' };
  months = Math.max(0, months);
  const y = Math.floor(months / 12); const mo = months % 12;
  const text = months < 1 ? `${days} day${days === 1 ? '' : 's'}` : [y ? `${y} year${y === 1 ? '' : 's'}` : '', mo ? `${mo} month${mo === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
  return { days, months, text };
}
function hIndex(cs) { const s = cs.slice().sort((a, b) => b - a); let h = 0; while (h < s.length && s[h] >= h + 1) h++; return h; }
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const yearOf = (v) => { const m = /\b(19|20)\d{2}\b/.exec(String(v || '')); return m ? +m[0] : null; };

// funding: grants-site award rows; honors: honors marked Won on the grants site.
export function summarize({ pubs, edits, talks, settings, snaps, added = [], me = null, funding = [], honors = [] }, now = Date.now()) {
  const S = settings; const today = new Date(now).toISOString().slice(0, 10); const year = +today.slice(0, 4);
  const E = new Map((edits || []).map((e) => [String(e.id), e]));
  const base = ((pubs && pubs.papers) || []).map((p) => ({ ...p, id: p.id || p.pmid }));
  // Papers added by hand, unless the automatic check has found them since.
  const have = new Set(base.flatMap((p) => [p.doi, normTitle(p.title)]).filter(Boolean));
  for (const a of added || []) {
    if (a.removed || !a.title || have.has(String(a.doi || '').toLowerCase()) || have.has(normTitle(a.title))) continue;
    base.push({ ...asPaper({ ...a, authors: String(a.authors || '').split('|').filter(Boolean) }, me || { last: '', initials: '' }, 'Added by hand'), id: a.id, kind: a.kind === 'research' ? 'research' : 'preprint' });
  }
  const pub = new Set(base.filter((p) => p.kind !== 'preprint').map((p) => normTitle(p.title)));
  for (const p of base) if (p.kind === 'preprint') p.superseded = pub.has(normTitle(p.title));
  const papers = base.map((p) => {
    const e = E.get(String(p.id)) || {};
    const senior = e.senior === true || e.senior === 'yes' ? true : e.senior === false || e.senior === 'no' ? false : p.pos === 'senior';
    return { ...p, hidden: !!e.hide && e.hide !== 'no', senior, senior_set: e.senior != null && e.senior !== '', note: e.note || '', mit: p.date >= S.mit_start };
  });
  const shown = papers.filter((p) => !p.hidden);
  const counted = shown.filter((p) => p.kind === 'research' || p.kind === 'review');
  const research = shown.filter((p) => p.kind === 'research');
  const seniorMit = research.filter((p) => p.mit && p.senior);
  const yrsMit = Math.max(0.5, (now - tOf(S.mit_start)) / (365.25 * DAY));
  const allCites = shown.filter((p) => p.kind !== 'preprint' || !p.superseded);
  const byYear = {};
  for (const p of allCites) for (const [y, n] of Object.entries(p.by_year || {})) byYear[y] = (byYear[y] || 0) + n;
  const pubsByYear = {};
  for (const p of research) { const y = p.date.slice(0, 4); const o = pubsByYear[y] = pubsByYear[y] || { senior: 0, other: 0 }; o[p.senior ? 'senior' : 'other']++; }
  const rcrs = research.filter((p) => p.mit && p.rcr != null && !p.provisional).map((p) => p.rcr);
  const totalCites = allCites.reduce((s, p) => s + (p.cites || 0), 0);
  const lastSnap = (snaps || []).filter((x) => x.week < mondayOf(now)).slice(-1)[0];
  const lastSenior = seniorMit.map((p) => p.date).sort().slice(-1)[0] || '';
  const tk = (talks || []).filter((t) => !t.removed && isDay(t.date));
  const invited = tk.filter((t) => INVITED.has(t.kind));
  const yearAgo = (m) => addMonths(today, m);
  const talks12 = invited.filter((t) => t.date >= yearAgo(12) && t.date <= today).length;
  const lastTalk = invited.filter((t) => t.date <= today).map((t) => t.date).sort().slice(-1)[0] || '';

  const metrics = {
    papers: counted.length, research: research.length, mit_papers: counted.filter((p) => p.mit).length,
    senior_mit: seniorMit.length, senior_per_year: Math.round((seniorMit.length / yrsMit) * 10) / 10,
    first_author: research.filter((p) => p.pos === 'first').length,
    preprints_open: shown.filter((p) => p.kind === 'preprint' && !p.superseded).length,
    cites: totalCites, cites_week: lastSnap ? totalCites - lastSnap.cites : null,
    cites_year: byYear[year] || 0, cites_last_year: byYear[year - 1] || 0,
    h: hIndex(allCites.filter((p) => p.kind !== 'preprint').map((p) => p.cites || 0)),
    median_rcr_mit: rcrs.length ? Math.round(median(rcrs) * 100) / 100 : null, rcr_n: rcrs.length,
    last_senior: lastSenior, talks_12: talks12, last_talk: lastTalk,
    by_year: byYear, pubs_by_year: pubsByYear, source: (pubs && pubs.source) || '',
  };

  const packet = addMonths(S.packet_due, S.packet_months);
  const countdowns = [
    { key: 'promo', label: S.promo_label, date: S.promo_date, ...until(S.promo_date, now) },
    { key: 'packet', label: 'Tenure packet work starts', date: packet, note: `${S.packet_months} months before the packet is due (Settings)`, ...until(packet, now) },
    { key: 'due', label: S.packet_label, date: S.packet_due, ...until(S.packet_due, now) },
    { key: 'tenure', label: S.tenure_label, date: S.tenure_date, note: S.tenure_note, ...until(S.tenure_date, now) },
  ].filter((c) => c.key !== 'packet' || S.packet_months > 0);

  const gaps = [];
  const add = (level, title, detail, link) => gaps.push({ level, title, detail, link: link || '' });
  if (!lastSenior || lastSenior < yearAgo(S.paper_gap_months)) {
    add('warn', `No senior-author research paper in ${S.paper_gap_months} months`, lastSenior ? `Last one came out ${fmtMonth(lastSenior)}. A paper where she is last author counts; mark co-senior papers on the Papers tab.` : 'None found since her MIT start. Mark co-senior papers on the Papers tab if PubMed lists her elsewhere.', '?tab=papers');
  }
  if (S.senior_goal && metrics.senior_per_year < S.senior_goal) {
    add('info', `Senior-author pace: ${metrics.senior_per_year} a year since ${S.mit_start.slice(0, 4)}`, `Goal on the Settings tab is ${S.senior_goal} a year (${seniorMit.length} so far).`, '?tab=papers');
  }
  if (!tk.length) add('warn', 'No talks logged yet', 'Add this year\'s invited seminars and conference talks on the Talks tab; they are the one thing the site can\'t find by itself.', '?tab=talks');
  else if (!lastTalk || lastTalk < yearAgo(S.talk_gap_months)) add('warn', `No invited talk in ${S.talk_gap_months} months`, lastTalk ? `Last invited talk: ${fmtMonth(lastTalk)}. Invited seminars and named lectures show outside recognition that tenure letters draw on.` : 'None logged yet.', '?tab=talks');
  else if (S.talks_goal && talks12 < S.talks_goal) add('info', `${talks12} invited talk${talks12 === 1 ? '' : 's'} in the last 12 months`, `Goal on the Settings tab is ${S.talks_goal}.`, '?tab=talks');
  // Awards that end before the tenure review, and whether anything runs past it.
  const awards = (funding || []).filter((f) => /active/i.test(f.status || '') && !/honor|chair|internal/i.test(f.category || ''));
  const endOf = (f) => (/^\d{4}-\d{2}/.test(f.end || '') ? f.end.slice(0, 7) + '-28' : '');
  const pastReview = awards.filter((f) => endOf(f) && endOf(f) >= S.tenure_date);
  for (const f of awards) {
    const e = endOf(f);
    if (e && e >= today && e < S.packet_due) add('warn', `${shortAward(f.award)} ends ${fmtMonth(e)}, before the tenure packet is due`, `The packet goes in ${fmtMonth(S.packet_due)} and MIT decides ${fmtMonth(S.tenure_date)}; funding in place then counts. See the grant tracker for what could replace it.`, 'https://grants.williamdeanbtc.com/');
  }
  if (awards.length && !pastReview.length) add('warn', 'No award with a known end date runs past the tenure decision', 'Type the end dates on the grants site (Current funding) if some are missing.', 'https://grants.williamdeanbtc.com/');
  const honorYears = honors.map((h) => yearOf(h.year || h.date)).filter(Boolean);
  if (!honorYears.some((y) => y >= year - 2)) add('info', 'No honor or named award in the last two years', 'The grants site lists prizes she could be nominated for (Honors and nominations).', 'https://grants.williamdeanbtc.com/');
  const stale = shown.filter((p) => p.kind === 'preprint' && !p.superseded && p.date < yearAgo(12));
  if (stale.length) add('info', `${stale.length} preprint${stale.length === 1 ? '' : 's'} not yet in a journal after a year`, stale.slice(0, 3).map((p) => p.title).join('; '), '?tab=papers');
  if (S.packet_months && today >= packet && today < S.packet_due) add('warn', `Tenure packet due ${fmtMonth(S.packet_due)}`, `MIT decides ${fmtMonth(S.tenure_date)}. Start the research statement and the list of possible letter writers with the department.`);
  if (metrics.cites_last_year && year > 2000 && new Date(now).getUTCMonth() >= 9 && metrics.cites_year < metrics.cites_last_year * 0.7) add('info', `Citations in ${year} are behind ${year - 1}`, `${metrics.cites_year} so far vs ${metrics.cites_last_year} last year (iCite lags a few weeks).`);
  return { today, metrics, countdowns, gaps, papers };
}
const shortAward = (a) => String(a || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/^NIH Director's /, '').trim().slice(0, 60);

// Snapshot once per Monday for the citations trend.
export async function snapshot(env, sum) {
  const week = mondayOf();
  const snaps = (await env.STORE.get('career:snaps', 'json')) || [];
  const row = { week, cites: sum.metrics.cites, papers: sum.metrics.papers, senior: sum.metrics.senior_mit };
  const i = snaps.findIndex((x) => x.week === week);
  if (i >= 0 && JSON.stringify(snaps[i]) === JSON.stringify(row)) return snaps;
  if (i >= 0) snaps[i] = row; else snaps.push(row);
  await env.STORE.put('career:snaps', JSON.stringify(snaps.slice(-260)));
  return snaps;
}

// ---- Monday email section -------------------------------------------------------
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function careerEmail(sum) {
  if (!sum) return { html: '', text: '' };
  const m = sum.metrics;
  const cd = sum.countdowns.filter((c) => c.key !== 'packet' && c.days >= 0).map((c) => `${c.text} to ${c.label.toLowerCase()} (${fmtMonth(c.date)})`);
  const line = [cd.join('; ') + (cd.length ? '.' : ''),
    `${m.cites.toLocaleString('en-US')} citations${m.cites_week ? ` (+${m.cites_week} this week)` : ''}, ${m.cites_year} so far in ${sum.today.slice(0, 4)}.`,
    `${m.senior_mit} senior-author research paper${m.senior_mit === 1 ? '' : 's'} since MIT.`].filter(Boolean).join(' ');
  const warn = sum.gaps.filter((g) => g.level === 'warn').slice(0, 3);
  let html = `<h2 style="font-weight:600;margin-top:24px">Career and promotion</h2><p>${esc(line)}</p>`;
  let text = `Career and promotion\n\n${line}\n`;
  if (warn.length) {
    html += `<ul style="padding-left:20px;margin:0">` + warn.map((g) => `<li style="margin-bottom:6px">${esc(g.title)}</li>`).join('') + `</ul>`;
    text += warn.map((g) => `- ${g.title}`).join('\n') + '\n';
  }
  html += `<p style="margin-top:14px"><a href="${CAREER_SITE}">Open the career tracker</a></p>`;
  text += `\nOpen the career tracker: ${CAREER_SITE}\n\n`;
  return { html, text };
}
