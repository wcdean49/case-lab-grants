// Literature radar (radar.williamdeanbtc.com).
//
// Every Monday the Worker builds one "radar week" with no one touching it:
//   1. pubmed   new PubMed papers on Lindsay's topics and from labs to watch
//   2. biorxiv  new bioRxiv preprints in her categories that match the same
//   3. cites    papers citing her work (PubMed "cited in") and her own new papers
//   4. watch    preprints we follow (hers, labs to watch, saved ones): now published?
//   5. rank     score, pick the top ten and journal club picks, write summaries
// The cron in wrangler.jsonc fires every 10 minutes from 09:00 to 09:50 UTC daily
// and each run does the next stage that isn't done, so no single run does much work.
// Monday builds the new week; on later days there is only work if Monday was missed.
// "Refresh now" on the page runs the same steps.
//
// KV keys (all in STORE):
//   radar:settings          topics, labs to watch, her name; edited on the Settings tab
//   radar:st:<week>:<stage> one stage's output (kept 45 days)
//   radar:carry:<week>      news from an earlier build of the same week (kept 45 days)
//   radar:wk:<week>         the finished week shown on the page and in the email
//   radar:weeks             [{week, matched, topics:{name:n}}] for trends and the archive
//   radar:cited             {citing pmid: [her pmids]} seen so far
//   radar:mine              her papers with "cited by" counts
//   radar:pp                preprints we follow until they are published
//   rr:<id>                 reading list entries (shared edits)

import { ncbiFetch } from './ncbi.js';

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const BIORXIV = 'https://api.biorxiv.org/';
const UA = { 'user-agent': 'CaseLabRadar/1.0 (private lab literature radar)' };
const DAY = 864e5;
export const STAGES = ['pubmed', 'biorxiv', 'cites', 'watch', 'rank'];
const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const RR_FIELDS = ['title', 'link', 'source', 'journal', 'week', 'status', 'presenter', 'jc_date', 'note', 'removed', 'updated_at'];

// ---- Defaults (editable on the Settings tab) --------------------------------
// keywords: any one must appear in the title or abstract. context: if given, one
// of these must appear too (keeps broad fields like phase separation on her angle).
export const DEFAULT_SETTINGS = {
  topics: [
    { name: 'Condensates at membranes', keywords: ['phase separation', 'condensate*', 'LLPS', 'multivalen*', 'liquid-liquid'], context: ['membrane*', 'receptor*', 'signaling', 'signalling', 'lipid*', 'bilayer*', 'adhesion', 'actin', 'kinase*'] },
    { name: 'Kinase signaling at membranes', keywords: ['receptor tyrosine kinase*', 'tyrosine kinase*', 'kinase signaling', 'kinase signalling', 'T cell receptor', 'LAT', 'Src', 'FAK', 'focal adhesion kinase', 'receptor clustering', 'Ras', 'SOS'], context: ['membrane*', 'clustering', 'cluster*', 'bilayer*', 'nanocluster*', 'condensate*'] },
    { name: 'Integrin adhesion and talin', keywords: ['integrin*', 'talin*', 'kindlin*', 'vinculin', 'focal adhesion*', 'paxillin', 'mechanotransduction', 'mechanosensing', 'adhesion complex*'], context: [] },
    { name: 'Actin assembly at membranes', keywords: ['N-WASP', 'WASP', 'Arp2/3', 'Nck', 'actin polymerization', 'actin nucleation'], context: ['membrane*', 'bilayer*', 'condensate*', 'clustering', 'signaling', 'adhesion*', 'phase separation'] },
    { name: 'Reconstitution and biophysics', keywords: ['supported lipid bilayer*', 'in vitro reconstitution', 'reconstitut*', 'single-molecule', 'single molecule'], context: ['membrane*', 'signaling', 'condensate*', 'adhesion', 'kinase*', 'receptor*'] },
    { name: 'Cancer signaling (glioblastoma)', keywords: ['glioblastoma', 'glioma*'], context: ['receptor tyrosine kinase*', 'EGFR', 'signaling', 'condensate*', 'phase separation', 'adhesion', 'integrin*', 'membrane*'] },
  ],
  // last name, initials, and (optional) words one affiliation must contain, split by |.
  labs: [
    { name: 'Michael Rosen', last: 'Rosen', initials: 'MK', inst: 'Southwestern', note: 'Condensates, actin signaling' },
    { name: 'Xiaolei Su', last: 'Su', initials: 'X', inst: 'Yale', note: 'T cell signaling condensates' },
    { name: 'Jay Groves', last: 'Groves', initials: 'JT', inst: 'Berkeley', note: 'Membrane signaling, Ras/SOS, LAT' },
    { name: 'Clare Waterman', last: 'Waterman', initials: 'CM', inst: 'National Heart|NHLBI|NIH|National Institutes of Health', note: 'Adhesion and actin' },
    { name: 'Jeanne Stachowiak', last: 'Stachowiak', initials: 'JC', inst: 'Austin', note: 'Membrane protein crowding, condensates' },
    { name: 'Alexander Dunn', last: 'Dunn', initials: 'AR', inst: 'Stanford', note: 'Adhesion mechanobiology' },
    { name: 'Martin Schwartz', last: 'Schwartz', initials: 'MA', inst: 'Yale', note: 'Integrins, mechanotransduction' },
    { name: 'Benjamin Goult', last: 'Goult', initials: 'BT', inst: '', note: 'Talin' },
    { name: 'Margaret Gardel', last: 'Gardel', initials: 'ML', inst: '', note: 'Actin mechanics, adhesion' },
    { name: 'Amy Gladfelter', last: 'Gladfelter', initials: 'AS', inst: '', note: 'Condensates' },
    { name: 'Cliff Brangwynne', last: 'Brangwynne', initials: 'CP', inst: '', note: 'Condensate biophysics' },
    { name: 'Rohit Pappu', last: 'Pappu', initials: 'RV', inst: '', note: 'Condensate theory' },
    { name: 'John Kuriyan', last: 'Kuriyan', initials: 'J', inst: '', note: 'Kinase signaling at membranes' },
    { name: 'Jared Toettcher', last: 'Toettcher', initials: 'JE', inst: '', note: 'Optogenetic signaling, condensates' },
  ],
  // Lindsay herself: for her papers, her preprints and citations of her work.
  me: { name: 'Lindsay Case', last: 'Case', initials: 'LB', inst: 'Massachusetts Institute of Technology|MIT|Southwestern|North Carolina|National Heart|NHLBI', since: 2010 },
  categories: ['cell_biology', 'biophysics', 'biochemistry'],
};

// ---- Small helpers ----------------------------------------------------------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (v) => String(v || '').replace(/<[^>]+>/g, '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m)).replace(/\s+/g, ' ').trim();
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const pmDate = (d) => d.replace(/-/g, '/');
const errMsg = (e) => (e && e.message ? e.message : String(e));
const clip = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
export const normTitle = (t) => String(t || '').toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function mondayOf(t = Date.now()) {
  const d = new Date(t); d.setUTCHours(0, 0, 0, 0);
  const back = (d.getUTCDay() + 6) % 7;
  return iso(d.getTime() - back * DAY);
}
export function windowOf(week) {
  const w = Date.parse(week + 'T00:00:00Z');
  return { from: iso(w - 7 * DAY), to: iso(w - DAY) };
}

async function getJson(url, init = {}) {
  const r = await (String(url).startsWith(EUTILS) ? ncbiFetch : fetch)(url, { ...init, headers: { ...UA, accept: 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).hostname);
  return r.json();
}
async function postForm(url, params, accept = 'application/json') {
  const r = await (String(url).startsWith(EUTILS) ? ncbiFetch : fetch)(url, { method: 'POST', headers: { ...UA, accept, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).hostname);
  return accept === 'application/json' ? r.json() : r.text();
}

// ---- Settings ---------------------------------------------------------------
const strList = (v, n = 40) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => String(s).trim().slice(0, 80)).filter(Boolean).slice(0, n);
export function cleanSettings(s) {
  const d = DEFAULT_SETTINGS;
  s = s && typeof s === 'object' ? s : {};
  const topics = (Array.isArray(s.topics) ? s.topics : d.topics).slice(0, 12)
    .map((t) => ({ name: String(t.name || '').trim().slice(0, 60), keywords: strList(t.keywords), context: strList(t.context) }))
    .filter((t) => t.name && t.keywords.length);
  const person = (l) => ({ name: String(l.name || '').trim().slice(0, 60), last: String(l.last || '').trim().slice(0, 40), initials: String(l.initials || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4), inst: String(l.inst || '').trim().slice(0, 160), note: String(l.note || '').trim().slice(0, 120) });
  const labs = (Array.isArray(s.labs) ? s.labs : d.labs).slice(0, 40).map(person).filter((l) => l.last && l.initials);
  const me = { ...person({ ...d.me, ...(s.me || {}) }), since: Math.max(1990, Math.min(2100, parseInt((s.me || {}).since, 10) || d.me.since)) };
  const categories = strList(s.categories || d.categories, 6).map((c) => c.toLowerCase().replace(/[^a-z_]+/g, '_')).filter(Boolean);
  return { topics: topics.length ? topics : d.topics, labs, me, categories: categories.length ? categories : d.categories };
}
export async function getSettings(env) {
  return cleanSettings(await env.STORE.get('radar:settings', 'json'));
}

// ---- Matching ---------------------------------------------------------------
// A keyword becomes a whole-word pattern; a trailing * matches any ending. Short
// keywords with capitals (LAT, SOS, Src, Ras) must match case too.
const reCache = new Map();
export function kwRe(kw) {
  if (reCache.has(kw)) return reCache.get(kw);
  const star = kw.endsWith('*');
  const core = (star ? kw.slice(0, -1) : kw).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[\s-]+/g, '[\\s-]+');
  const cased = /[A-Z]/.test(kw) && kw.replace(/\*$/, '').length <= 5;
  const re = new RegExp('(?<![A-Za-z0-9])' + core + (star ? '[A-Za-z-]*' : '') + '(?![A-Za-z0-9])', cased ? '' : 'i');
  reCache.set(kw, re);
  return re;
}
export function topicHits(topics, title, abstract) {
  const out = [];
  const all = title + ' ' + abstract;
  for (const t of topics) {
    let s = 0;
    for (const k of t.keywords) {
      const re = kwRe(k);
      if (re.test(title)) s += 3; else if (re.test(abstract)) s += 1;
    }
    if (!s) continue;
    if (t.context.length) {
      const c = t.context.filter((k) => kwRe(k).test(all)).length;
      if (!c) continue;
      if (c >= 2) s += 1;
    }
    out.push({ name: t.name, score: Math.min(s, 8) });
  }
  return out.sort((a, b) => b.score - a.score);
}
const instRe = (inst) => (inst ? new RegExp(inst.split('|').map((w) => w.trim().replace(/[.*+?^${}()[\]\\]/g, '\\$&')).filter(Boolean).join('|'), 'i') : null);
const initialsOk = (want, got) => { got = String(got || '').toUpperCase(); return !!got && (got.startsWith(want) || want.startsWith(got)); };
// authors: [{last, init, aff}], inst: affiliations string for the whole paper
// (bioRxiv only gives the corresponding author's institution).
export function personMatch(p, authors, paperInst = '') {
  const re = instRe(p.inst);
  for (const a of authors) {
    if (String(a.last || '').toLowerCase() !== p.last.toLowerCase() || !initialsOk(p.initials, a.init)) continue;
    if (!re || re.test(a.aff || '') || re.test(paperInst)) return true;
  }
  return false;
}
export function labsFor(labs, authors, paperInst) {
  return labs.filter((l) => personMatch(l, authors, paperInst)).map((l) => l.name);
}

// PubMed queries built from the same settings.
const pmTerm = (k, field) => {
  const w = k.replace(/["[\]]/g, '');
  return (/[\s/-]/.test(w) ? `"${w}"` : w) + `[${field}]`;
};
export function topicQuery(t) {
  const any = '(' + t.keywords.map((k) => pmTerm(k, 'tiab')).join(' OR ') + ')';
  return t.context.length ? `(${any} AND (${t.context.map((k) => pmTerm(k, 'tiab')).join(' OR ')}))` : any;
}
export function personQuery(p) {
  const au = `${p.last} ${p.initials}[au]`;
  const inst = (p.inst || '').split('|').map((w) => w.trim()).filter(Boolean);
  return inst.length ? `(${au} AND (${inst.map((w) => pmTerm(w, 'ad')).join(' OR ')}))` : `(${au})`;
}

// ---- PubMed -----------------------------------------------------------------
export function parsePubmedFull(xml) {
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
      const mo = one(/<Month>(\w+)<\/Month>/, pd); const dd = one(/<Day>(\d+)<\/Day>/, pd);
      const mn = /^\d+$/.test(mo) ? +mo : MON[mo.slice(0, 3).toLowerCase()] || 1;
      if (y) date = `${y}-${String(mn).padStart(2, '0')}-${String(+dd || 1).padStart(2, '0')}`;
    }
    const abstract = [...a.matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)]
      .map((m) => { const lab = /Label="([^"]+)"/.exec(m[1]); const t = unxml(m[2]); return lab && t ? `${lab[1][0]}${lab[1].slice(1).toLowerCase()}: ${t}` : t; }).join(' ');
    const authList = one(/<AuthorList[^>]*>([\s\S]*?)<\/AuthorList>/);
    const authors = [...authList.matchAll(/<Author[ >]([\s\S]*?)<\/Author>/g)].map((m) => ({
      last: unxml(one(/<LastName>([\s\S]*?)<\/LastName>/, m[1])) || unxml(one(/<CollectiveName>([\s\S]*?)<\/CollectiveName>/, m[1])),
      init: unxml(one(/<Initials>([\s\S]*?)<\/Initials>/, m[1])),
      aff: unxml(one(/<Affiliation>([\s\S]*?)<\/Affiliation>/, m[1])),
    })).filter((x) => x.last);
    const ids = one(/(<ArticleIdList>[\s\S]*?<\/ArticleIdList>)/, (a.split('<PubmedData>')[1] || '').split('<ReferenceList')[0]);
    const doi = (one(/<ArticleId IdType="doi">\s*([^<\s]+)\s*<\/ArticleId>/, ids) || one(/<ELocationID EIdType="doi"[^>]*>\s*([^<\s]+)\s*<\/ELocationID>/)).toLowerCase();
    const types = [...a.matchAll(/<PublicationType[^>]*>([\s\S]*?)<\/PublicationType>/g)].map((m) => unxml(m[1]));
    return {
      pmid, title, journal, date, abstract, authors, doi,
      review: types.some((t) => /^(Review|Systematic Review)$/i.test(t)),
      preprint: types.includes('Preprint'),
      skip: types.some((t) => /^(Comment|Editorial|Erratum|Published Erratum|Retraction|News|Letter)/i.test(t)),
    };
  }).filter((p) => p.pmid && p.title);
}

async function esearch(term, retmax, sort = 'relevance') {
  const j = await postForm(EUTILS + 'esearch.fcgi', { db: 'pubmed', retmode: 'json', retmax: String(retmax), sort, tool: 'case-lab-radar', term });
  const r = j.esearchresult || {};
  if (r.ERROR) throw new Error('PubMed: ' + r.ERROR);
  return { ids: r.idlist || [], count: +r.count || 0 };
}
async function efetch(ids) {
  if (!ids.length) return [];
  return parsePubmedFull(await postForm(EUTILS + 'efetch.fcgi', { db: 'pubmed', retmode: 'xml', tool: 'case-lab-radar', id: ids.join(',') }, 'text/xml'));
}

const pmPaper = (p, s) => {
  const hits = topicHits(s.topics, p.title, p.abstract);
  return {
    id: 'pm' + p.pmid, source: p.preprint ? 'Preprint (PubMed)' : 'PubMed', pmid: p.pmid, doi: p.doi, title: p.title, journal: p.journal, date: p.date,
    abstract: clip(p.abstract, 1500), authors: p.authors.map((a) => `${a.last} ${a.init}`.trim()),
    topics: hits, labs: labsFor(s.labs, p.authors), mine: personMatch(s.me, p.authors),
    review: p.review, preprint: p.preprint, skip: p.skip,
    link: 'https://pubmed.ncbi.nlm.nih.gov/' + p.pmid + '/',
  };
};

async function stagePubmed(env, week, s) {
  const w = windowOf(week);
  const when = ` AND ("${pmDate(w.from)}"[edat] : "${pmDate(w.to)}"[edat])`;
  const topicQ = '(' + s.topics.map(topicQuery).join(' OR ') + ')';
  const labQ = s.labs.length ? '(' + s.labs.map(personQuery).join(' OR ') + ')' : '';
  const errors = [];
  let a = { ids: [], count: 0 }; let b = { ids: [], count: 0 };
  try { a = await esearch(topicQ + when, 180); } catch (e) { errors.push('PubMed topics: ' + errMsg(e)); }
  if (labQ) { try { b = await esearch(labQ + when, 60, 'pub_date'); } catch (e) { errors.push('PubMed labs: ' + errMsg(e)); } }
  const ids = [...new Set(b.ids.concat(a.ids))].slice(0, 220);
  let papers = [];
  try { papers = (await efetch(ids)).map((p) => pmPaper(p, s)); } catch (e) { errors.push('PubMed fetch: ' + errMsg(e)); }
  return { found: a.count, lab_found: b.count, fetched: papers.length, papers: papers.filter((p) => !p.skip && (p.topics.length || p.labs.length || p.mine)), errors };
}

// ---- bioRxiv ----------------------------------------------------------------
export function bxAuthors(str) {
  return String(str || '').split(';').map((x) => x.trim()).filter(Boolean).map((x) => {
    const [last, given = ''] = x.split(',').map((y) => y.trim());
    return { last, init: given.replace(/[^A-Za-z]/g, '').toUpperCase() || given.slice(0, 1).toUpperCase() };
  });
}
const bxPaper = (x, s) => {
  const authors = bxAuthors(x.authors);
  const inst = x.author_corresponding_institution || '';
  const doi = String(x.doi || '').toLowerCase();
  return {
    id: 'bx' + doi.replace(/[^a-z0-9]+/g, '_'), source: 'bioRxiv', doi, title: unxml(x.title), journal: 'bioRxiv', date: x.date || '',
    abstract: clip(unxml(x.abstract), 1500), authors: authors.map((a) => `${a.last} ${a.init}`.trim()), category: x.category || '',
    topics: topicHits(s.topics, unxml(x.title), unxml(x.abstract)), labs: labsFor(s.labs, authors, inst), mine: personMatch(s.me, authors, inst),
    review: false, preprint: true, inst,
    link: 'https://www.biorxiv.org/content/' + doi + 'v' + (x.version || 1),
  };
};

async function stageBiorxiv(env, week, s) {
  const w = windowOf(week);
  const errors = []; const seen = new Set(); const out = [];
  let screened = 0;
  for (const cat of s.categories) {
    let cursor = 0;
    for (let page = 0; page < 20; page++) {
      let j;
      try { j = await getJson(`${BIORXIV}details/biorxiv/${w.from}/${w.to}/${cursor}/json?category=${encodeURIComponent(cat)}`); }
      catch (e) { errors.push(`bioRxiv ${cat}: ${errMsg(e)}`); break; }
      const coll = Array.isArray(j.collection) ? j.collection : [];
      for (const x of coll) {
        // New preprints only; revised versions of older ones are left out.
        if (String(x.version) !== '1' || seen.has(x.doi)) continue;
        seen.add(x.doi); screened++;
        const p = bxPaper(x, s);
        if (p.topics.length || p.labs.length || p.mine) out.push(p);
      }
      const msg = (j.messages || [])[0] || {};
      const total = +msg.total || 0;
      cursor += coll.length;
      if (!coll.length || (total && cursor >= total)) break;
    }
  }
  return { screened, papers: out, errors };
}

// ---- Citations of her work and her own papers -----------------------------
async function esummary(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const j = await postForm(EUTILS + 'esummary.fcgi', { db: 'pubmed', retmode: 'json', tool: 'case-lab-radar', id: ids.slice(i, i + 200).join(',') });
    const r = j.result || {};
    for (const id of r.uids || []) {
      const x = r[id] || {};
      const doi = ((x.articleids || []).find((a) => a.idtype === 'doi') || {}).value || '';
      const authors = (x.authors || []).map((a) => a.name).filter(Boolean);
      const sd = String(x.sortpubdate || x.pubdate || '').slice(0, 10).replace(/\//g, '-');
      out.set(String(id), { pmid: String(id), title: unxml(x.title), journal: x.source || '', date: sd, year: sd.slice(0, 4), doi: doi.toLowerCase(), authors: authors.length > 3 ? [authors[0], '…', authors[authors.length - 1]] : authors, preprint: (x.pubtype || []).includes('Preprint') });
    }
  }
  return out;
}

async function stageCites(env, week, s) {
  const errors = [];
  const w = windowOf(week);
  const prevCited = (await env.STORE.get('radar:cited', 'json')) || null;
  const firstRun = !prevCited;
  const prevMine = (await env.STORE.get('radar:mine', 'json')) || [];
  let mineIds = [];
  try { mineIds = (await esearch(personQuery(s.me) + ` AND ${s.me.since}:3000[dp]`, 300, 'pub_date')).ids; } catch (e) { errors.push('Her papers: ' + errMsg(e)); }
  // News an earlier build of this week already found; it is no longer "new" to KV.
  const carry = await getCarry(env, week);
  if (!mineIds.length) return { errors: errors.concat(errors.length ? [] : ['No papers found for her name; check Settings']), first_run: carry.first_run, new_citations: carry.citations, mine_new: carry.mine_new };
  // "Cited in": PubMed Central papers that cite each of hers (one call for all).
  const cited = {}; const counts = {};
  try {
    const body = new URLSearchParams({ dbfrom: 'pubmed', db: 'pubmed', linkname: 'pubmed_pubmed_citedin', retmode: 'json', tool: 'case-lab-radar' });
    for (const id of mineIds) body.append('id', id);
    const r = await ncbiFetch(EUTILS + 'elink.fcgi', { method: 'POST', headers: { ...UA, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    for (const ls of (await r.json()).linksets || []) {
      const mine = String((ls.ids || [])[0] || '');
      const db = (ls.linksetdbs || []).find((d) => d.linkname === 'pubmed_pubmed_citedin');
      const links = (db && db.links || []).map(String);
      counts[mine] = links.length;
      for (const c of links) (cited[c] = cited[c] || []).push(mine);
    }
  } catch (e) { errors.push('Citations: ' + errMsg(e)); }
  const mineSet = new Set(mineIds);
  for (const c of Object.keys(cited)) if (mineSet.has(c)) delete cited[c]; // her citing herself
  const newCiting = firstRun ? Object.keys(cited) : Object.keys(cited).filter((c) => !prevCited[c]);
  const known = new Map(prevMine.map((m) => [m.pmid, m]));
  const needMeta = mineIds.filter((id) => !known.has(id));
  let meta = new Map();
  try { meta = await esummary([...new Set(needMeta.concat(newCiting.slice(0, 300)))]); } catch (e) { errors.push('Paper details: ' + errMsg(e)); }
  const mine = mineIds.map((id) => ({ ...(known.get(id) || meta.get(id) || { pmid: id, title: 'PubMed ' + id }), cited_by: counts[id] ?? (known.get(id) || {}).cited_by ?? 0 }));
  // On the first run everything is "new", so only the last 30 days count as news.
  const recent = (d) => !firstRun || (d && d >= iso(Date.parse(w.to) - 30 * DAY));
  const titleOf = new Map(mine.map((m) => [m.pmid, m.title]));
  const freshCitations = newCiting.map((c) => meta.get(c)).filter((m) => m && recent(m.date))
    .map((m) => ({ ...m, cites: cited[m.pmid].map((x) => ({ pmid: x, title: titleOf.get(x) || x })) }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const newCitations = mergeBy('pmid', freshCitations, carry.citations.filter((m) => m.cites.some((x) => mineSet.has(x.pmid))))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);
  const freshMine = mineIds.filter((id) => !known.has(id)).map((id) => meta.get(id)).filter((m) => m && (prevMine.length ? true : recent(m.date)));
  const mineNew = mergeBy('pmid', freshMine, carry.mine_new.filter((m) => mineSet.has(m.pmid)));
  if (!errors.length || Object.keys(cited).length) {
    await env.STORE.put('radar:cited', JSON.stringify({ ...(prevCited || {}), ...cited }));
    await env.STORE.put('radar:mine', JSON.stringify(mine));
  }
  return { first_run: firstRun || carry.first_run, total_citing: Object.keys(cited).length, mine_count: mine.length, new_citations: newCitations, mine_new: mineNew, errors };
}

// ---- Preprints we follow until they are published -------------------------
async function stageWatch(env, week, s) {
  const errors = [];
  const [bx, pm] = await Promise.all([env.STORE.get(`radar:st:${week}:biorxiv`, 'json'), env.STORE.get(`radar:st:${week}:pubmed`, 'json')]);
  const list = (await env.STORE.get('radar:pp', 'json')) || [];
  const byDoi = new Map(list.map((x) => [x.doi, x]));
  // Follow this week's preprints from her lab and the labs to watch, and saved ones.
  for (const p of (bx && bx.papers) || []) {
    if (!p.doi || byDoi.has(p.doi) || !(p.mine || p.labs.length)) continue;
    byDoi.set(p.doi, { doi: p.doi, title: p.title, who: p.mine ? s.me.name : p.labs.join(', '), posted: p.date, checked: '' });
  }
  for (const r of await listRR(env)) {
    const m = /biorxiv\.org\/content\/(10\.1101\/[^v\s?#]+)/i.exec(r.link || '');
    if (m && !byDoi.has(m[1].toLowerCase())) byDoi.set(m[1].toLowerCase(), { doi: m[1].toLowerCase(), title: r.title || m[1], who: 'Reading list', posted: '', checked: '' });
  }
  // A preprint posted and published in PubMed shows its journal DOI there too.
  const pmDois = new Map(((pm && pm.papers) || []).filter((p) => p.doi && !p.preprint).map((p) => [normTitle(p.title), p]));
  const cutoff = iso(Date.now() - 730 * DAY);
  let all = [...byDoi.values()].filter((x) => x.published || !x.posted || x.posted >= cutoff);
  const published = [];
  for (const x of all) {
    if (x.published) continue;
    const hit = pmDois.get(normTitle(x.title));
    if (hit) { Object.assign(x, { published: hit.doi, journal: hit.journal, published_on: hit.date || iso(Date.now()), pmid: hit.pmid }); published.push(x); }
  }
  // Ask bioRxiv about the 15 we checked longest ago.
  const due = all.filter((x) => !x.published).sort((a, b) => String(a.checked).localeCompare(String(b.checked))).slice(0, 15);
  for (const x of due) {
    try {
      const j = await getJson(`${BIORXIV}details/biorxiv/${x.doi}/na/json`);
      const c = Array.isArray(j.collection) ? j.collection : [];
      const last = c[c.length - 1] || {};
      x.checked = iso(Date.now());
      if (!x.posted && c[0]) x.posted = c[0].date || '';
      if (last.published && last.published !== 'NA') {
        Object.assign(x, { published: String(last.published).toLowerCase(), published_on: iso(Date.now()) });
        published.push(x);
      }
    } catch (e) { errors.push('bioRxiv check: ' + errMsg(e)); break; }
  }
  // Keep the list from growing without end: unpublished ones under 2 years old,
  // published ones for a year.
  const keep = iso(Date.now() - 365 * DAY);
  all = all.filter((x) => !x.published || (x.published_on || '') >= keep).slice(-400);
  await env.STORE.put('radar:pp', JSON.stringify(all));
  return { following: all.filter((x) => !x.published).length, published: mergeBy('doi', published, (await getCarry(env, week)).published), errors };
}

// ---- Rank, pick and summarize ---------------------------------------------
const TIER1 = /^(Nature|Science|Cell)$/i;
const TIER2 = /^(Nat Cell Biol|Mol Cell|Dev Cell|Nat Struct Mol Biol|Nat Chem Biol|Nat Phys|Nat Commun|Sci Adv|eLife|Elife|J Cell Biol|Proc Natl Acad Sci U S A|EMBO J|Curr Biol|Cell Rep|Nat Methods|Cell Syst|Immunity|Cancer Cell|Cancer Discov|Sci Signal|Nat Rev Mol Cell Biol|Trends Cell Biol|Biophys J|J Am Chem Soc)$/i;
export function scorePaper(p, citingSet) {
  let s = p.topics.reduce((a, t, i) => a + (i === 0 ? t.score : t.score / 2), 0);
  if (p.labs.length) s += 5;
  if (p.pmid && citingSet.has(p.pmid)) { s += 4; p.cites_case = true; }
  if (TIER1.test(p.journal)) s += 3; else if (TIER2.test(p.journal)) s += 1.5;
  if (p.review) s -= 1.5;
  return Math.round(s * 10) / 10;
}

function fallbackSummary(p) {
  // The sentence that says what they found ("Here we show ...") or the last one.
  const sents = String(p.abstract || '').replace(/^[A-Z][a-z]+: /, '').split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => x.length > 30);
  const pick = sents.find((x) => /\b(we (show|find|found|demonstrate|reveal|report|identify|uncover)|here,? we|our (results|findings|data))\b/i.test(x)) || sents[sents.length - 1] || '';
  return clip(pick.replace(/^(Here,? |Together,? |Collectively,? |Overall,? |In summary,? |Taken together,? )/i, '').replace(/^we /, 'They '), 260);
}

async function aiSummaries(env, papers) {
  if (!env.AI || !papers.length) return null;
  const list = papers.map((p, i) => `[${i + 1}] ${p.title}\nJournal: ${p.journal}\nAbstract: ${clip(p.abstract, 1100) || '(none)'}`).join('\n\n');
  const prompt = `You help a cell biology lab (membrane signaling, biomolecular condensates/phase separation, kinase signaling at membranes, integrin adhesion and talin, actin) keep up with new papers.\n\nFor each numbered paper, write a plain-language summary of the main finding in one sentence of at most 30 words. Don't start with "This paper" or "The authors".\n\nThen pick the 3 papers best for the lab's journal club (original research, broad interest to the lab, ideally different topics). For each, give "why" (one sentence, at most 25 words, on why it matters to this lab) and 2 short discussion questions.\n\nReply with JSON only, in this shape: {"summaries":[{"n":1,"summary":"..."}],"journal_club":[{"n":2,"why":"...","questions":["...","..."]}]}\n\n${list}`;
  try {
    const r = await env.AI.run(AI_MODEL, { messages: [{ role: 'system', content: 'You are a precise scientific editor. Reply with valid JSON only.' }, { role: 'user', content: prompt }], max_tokens: 2200, temperature: 0.2 });
    let out = r && r.response;
    if (typeof out === 'string') { const a = out.indexOf('{'); const b = out.lastIndexOf('}'); out = a >= 0 && b > a ? JSON.parse(out.slice(a, b + 1)) : null; }
    return out && Array.isArray(out.summaries) ? out : null;
  } catch (e) { console.log('radar AI', errMsg(e)); return null; }
}

async function stageRank(env, week, s) {
  const get = (st) => env.STORE.get(`radar:st:${week}:${st}`, 'json');
  const [pm, bx, ct, wt] = await Promise.all(STAGES.slice(0, 4).map(get));
  const errors = [pm, bx, ct, wt].flatMap((x) => (x && x.errors) || []);
  const citing = new Set(Object.keys((await env.STORE.get('radar:cited', 'json')) || {}));
  // Merge, one entry per paper (a preprint and its PubMed copy share a title or DOI).
  const seen = new Map();
  for (const p of ((pm && pm.papers) || []).concat((bx && bx.papers) || [])) {
    const keys = [p.doi && 'd:' + p.doi, 't:' + normTitle(p.title)].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.set(k, p));
  }
  const papers = [...new Set(seen.values())];
  for (const p of papers) p.score = scorePaper(p, citing);
  const mineThisWeek = papers.filter((p) => p.mine);
  const pool = papers.filter((p) => !p.mine && (p.topics.length || p.labs.length) && p.score >= 2).sort((a, b) => b.score - a.score || String(b.date).localeCompare(String(a.date)));
  const top = pool.slice(0, 10);
  // Summaries for the top ten and journal club picks from the top fifteen.
  const cand = pool.slice(0, 15);
  const ai = await aiSummaries(env, cand);
  cand.forEach((p, i) => {
    const s1 = ai && ai.summaries.find((x) => +x.n === i + 1);
    p.summary = s1 && s1.summary ? clip(String(s1.summary), 300) : fallbackSummary(p);
    p.summary_by = s1 && s1.summary ? 'ai' : 'abstract';
  });
  let jc = [];
  if (ai && Array.isArray(ai.journal_club)) {
    jc = ai.journal_club.map((x) => ({ p: cand[+x.n - 1], why: clip(String(x.why || ''), 240), questions: (Array.isArray(x.questions) ? x.questions : []).slice(0, 2).map((q) => clip(String(q), 200)) }))
      .filter((x) => x.p).slice(0, 3);
  }
  if (jc.length < 3) {
    const used = new Set(jc.map((x) => x.p.id)); const tp = new Set(jc.map((x) => (x.p.topics[0] || {}).name));
    // Different topics first, then any research paper left.
    for (const pass of [0, 1]) {
      for (const p of cand.filter((x) => !x.review)) {
        if (jc.length >= 3) break;
        const t = (p.topics[0] || {}).name;
        if (used.has(p.id) || (!pass && tp.has(t))) continue;
        used.add(p.id); tp.add(t);
        jc.push({ p, why: t ? `Top new paper this week on ${t.toLowerCase()}.` : 'From a lab she follows.', questions: [] });
      }
    }
  }
  const slim = (p, n = 700) => ({ id: p.id, source: p.source, pmid: p.pmid || '', doi: p.doi || '', title: p.title, journal: p.journal, date: p.date, authors: p.authors.length > 4 ? [p.authors[0], p.authors[1], '…', p.authors[p.authors.length - 1]] : p.authors, last_author: p.authors[p.authors.length - 1] || '', abstract: clip(p.abstract, n), summary: p.summary || '', summary_by: p.summary_by || '', score: p.score, topics: p.topics.map((t) => t.name), labs: p.labs, cites_case: !!p.cites_case, review: p.review, preprint: p.preprint, link: p.link });
  const topicCounts = Object.fromEntries(s.topics.map((t) => [t.name, papers.filter((p) => p.topics.some((x) => x.name === t.name)).length]));
  const labCounts = s.labs.map((l) => ({ name: l.name, note: l.note, papers: papers.filter((p) => p.labs.includes(l.name)).sort((a, b) => b.score - a.score).map((p) => p.id) })).filter((l) => l.papers.length);
  const labPaperIds = new Set(labCounts.flatMap((l) => l.papers));
  // Close to her work from a watched lab: the strongest topic match is high.
  const scoops = pool.filter((p) => p.labs.length && (p.topics[0] || {}).score >= 5).slice(0, 5).map((p) => p.id);
  const keepIds = new Set(top.map((p) => p.id).concat(jc.map((x) => x.p.id), [...labPaperIds], scoops, mineThisWeek.map((p) => p.id)));
  const more = pool.slice(10, 50);
  const doc = {
    week, window: windowOf(week), built_at: new Date().toISOString(), ai: !!ai,
    counts: { pubmed: (pm && pm.found) || 0, pubmed_fetched: (pm && pm.fetched) || 0, biorxiv: (bx && bx.screened) || 0, matched: pool.length, labs: labPaperIds.size, citations: ((ct && ct.new_citations) || []).length, published: ((wt && wt.published) || []).length, following: (wt && wt.following) || 0 },
    top: top.map((p) => p.id),
    jc: jc.map((x) => ({ id: x.p.id, why: x.why, questions: x.questions })),
    more: more.map((p) => p.id),
    scoops, labs: labCounts, topics: topicCounts,
    papers: Object.fromEntries(papers.filter((p) => keepIds.has(p.id) || more.includes(p)).map((p) => [p.id, slim(p, keepIds.has(p.id) ? 900 : 300)])),
    mine_new: mineThisWeek.map((p) => slim(p)).concat(((ct && ct.mine_new) || []).filter((m) => !mineThisWeek.some((p) => p.pmid === m.pmid)).map((m) => ({ ...m, id: 'pm' + m.pmid, source: 'PubMed', link: 'https://pubmed.ncbi.nlm.nih.gov/' + m.pmid + '/' }))),
    citations: { first_run: !!(ct && ct.first_run), total: (ct && ct.total_citing) || 0, mine_count: (ct && ct.mine_count) || 0, new: (ct && ct.new_citations) || [] },
    published: (wt && wt.published) || [],
    errors,
  };
  await env.STORE.put('radar:wk:' + week, JSON.stringify(doc));
  const weeks = ((await env.STORE.get('radar:weeks', 'json')) || []).filter((x) => x.week !== week);
  weeks.push({ week, matched: pool.length, topics: topicCounts, citations: doc.counts.citations });
  weeks.sort((a, b) => a.week.localeCompare(b.week));
  await env.STORE.put('radar:weeks', JSON.stringify(weeks.slice(-104)));
  return { done: true, matched: pool.length, errors: [] };
}

const RUN = { pubmed: stagePubmed, biorxiv: stageBiorxiv, cites: stageCites, watch: stageWatch, rank: stageRank };

// Runs the next stage that isn't done for this week. Returns what it did.
// done: stages the page has already seen finish. KV can take up to a minute to
// show a write, so a stage in done that isn't readable yet means wait, not redo.
export async function runStep(env, week = mondayOf(), done = []) {
  const s = await getSettings(env);
  for (const st of STAGES) {
    const key = `radar:st:${week}:${st}`;
    if (await env.STORE.get(key)) continue;
    if (done.includes(st)) return { week, stage: null, wait: true, done: false, errors: [] };
    let out;
    try { out = await RUN[st](env, week, s); } catch (e) { out = { errors: [`${st}: ${errMsg(e)}`] }; }
    await env.STORE.put(key, JSON.stringify(out), { expirationTtl: 45 * 86400 });
    return { week, stage: st, done: st === 'rank', errors: out.errors || [] };
  }
  return { week, stage: null, done: true, errors: [] };
}
const mergeBy = (key, a, b) => { const have = new Set(a.map((x) => x[key])); return a.concat(b.filter((x) => !have.has(x[key]))); };
async function getCarry(env, week) {
  return { first_run: false, citations: [], mine_new: [], published: [], ...(await env.STORE.get('radar:carry:' + week, 'json')) };
}
// Starts a week over. "New" citations, papers and published preprints are found by
// comparing with what KV has seen, so keep what this week's earlier build found.
export async function restartWeek(env, week) {
  const [ct, wt, old] = await Promise.all([env.STORE.get(`radar:st:${week}:cites`, 'json'), env.STORE.get(`radar:st:${week}:watch`, 'json'), getCarry(env, week)]);
  if (ct || wt) {
    await env.STORE.put('radar:carry:' + week, JSON.stringify({
      first_run: old.first_run || !!(ct && ct.first_run),
      citations: mergeBy('pmid', (ct && ct.new_citations) || [], old.citations),
      mine_new: mergeBy('pmid', (ct && ct.mine_new) || [], old.mine_new),
      published: mergeBy('doi', (wt && wt.published) || [], old.published),
    }), { expirationTtl: 45 * 86400 });
  }
  await Promise.all(STAGES.map((st) => env.STORE.delete(`radar:st:${week}:${st}`)));
}

// ---- Reading list -----------------------------------------------------------
export async function listRR(env) {
  const rows = []; let cursor;
  do {
    const page = await env.STORE.list({ prefix: 'rr:', cursor });
    const vals = await Promise.all(page.keys.map((k) => env.STORE.get(k.name, 'json')));
    page.keys.forEach((k, i) => { if (vals[i] && !vals[i].removed) rows.push({ ...vals[i], id: k.name.slice(3) }); });
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return rows;
}

// ---- Email section ----------------------------------------------------------
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const RADAR_SITE = 'https://radar.williamdeanbtc.com';
export function radarEmail(doc) {
  if (!doc || !doc.week) return { html: '', text: '' };
  const P = (id) => doc.papers[id];
  const by = (p) => [p.journal, p.labs && p.labs.length ? p.labs.join(', ') + ' lab' : ''].filter(Boolean).join(' · ');
  let html = `<h2 style="font-weight:600;margin-top:24px">Literature radar: week of ${esc(doc.week)}</h2>`;
  let text = `Literature radar: week of ${doc.week}\n\n`;
  const c = doc.counts;
  const line = `${c.matched} new papers and preprints matched Lindsay's topics (of ${c.pubmed + c.biorxiv} screened).` + (c.citations ? ` ${c.citations} new paper${c.citations === 1 ? '' : 's'} cite her work.` : '') + (c.labs ? ` ${c.labs} from labs she follows.` : '');
  html += `<p>${esc(line)}</p>`; text += line + '\n\n';
  const sec = (title, items) => {
    if (!items.length) return;
    html += `<h3 style="margin:18px 0 6px">${esc(title)}</h3><ul style="padding-left:20px;margin:0">`;
    text += title + '\n';
    for (const [t, link, detail] of items) {
      html += `<li style="margin-bottom:8px">${link ? `<a href="${esc(link)}">${esc(t)}</a>` : esc(t)}${detail ? `<br><span style="color:#5f5b54">${esc(detail)}</span>` : ''}</li>`;
      text += `- ${t}${detail ? ' · ' + detail : ''}${link ? ' (' + link + ')' : ''}\n`;
    }
    html += '</ul>'; text += '\n';
  };
  sec('Top papers this week', doc.top.slice(0, 5).map(P).filter(Boolean).map((p) => [p.title, p.link, [by(p), p.summary].filter(Boolean).join(' · ')]));
  sec('Journal club picks', doc.jc.map((x) => [P(x.id), x]).filter(([p]) => p).map(([p, x]) => [p.title, p.link, x.why]));
  sec('New papers citing her work', doc.citations.new.slice(0, 5).map((m) => [m.title, 'https://pubmed.ncbi.nlm.nih.gov/' + m.pmid + '/', `${m.journal} · cites ${m.cites.length === 1 ? '"' + clip(m.cites[0].title, 70) + '"' : m.cites.length + ' of her papers'}`]));
  sec('From labs she follows', doc.labs.slice(0, 6).map((l) => { const p = P(l.papers[0]); return p ? [p.title, p.link, `${l.name}${l.papers.length > 1 ? ` (+${l.papers.length - 1} more)` : ''} · ${p.journal}`] : null; }).filter(Boolean));
  sec('Preprints now published', doc.published.slice(0, 5).map((x) => [x.title, 'https://doi.org/' + x.published, `${x.who}${x.journal ? ' · ' + x.journal : ''}`]));
  sec('New from the Case lab', (doc.mine_new || []).slice(0, 5).map((p) => [p.title, p.link, p.journal]));
  html += `<p style="margin-top:14px"><a href="${RADAR_SITE}/?week=${esc(doc.week)}">Open the literature radar</a></p>`;
  text += `Open the literature radar: ${RADAR_SITE}/?week=${doc.week}\n\n`;
  return { html, text };
}
