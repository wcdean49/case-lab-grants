// Funding runway: how long her current awards keep the lab funded at its yearly
// budget, which years fall short (gap years), and which open grants could fill
// each gap. Shared: the Worker imports it (hub page, Monday email) and
// scripts/build.py inlines it into the grants page (Runway tab), so keep it free
// of imports; only the last line exports.
//
// Model (same as the Burn-down tab): each award is spent evenly from its start
// month to its end month. Amounts are whatever the funding table's Total $ holds
// (total costs for NIH, as NIH reports them), so the yearly budget should be in
// the same terms.

const RW_DAY = 864e5;
// Typical months from an application deadline to the money starting.
const RW_START = { NIH: 10, NSF: 8, Defense: 8, 'Other federal': 8, Foundation: 6, Industry: 4, MIT: 3 };
// Typical months from submission to the start date, for applications waiting on an answer.
const RW_PENDING_START = 9;
const RW_CLOSED = ['Submitted', 'Awarded', 'Rejected', 'Declined', 'Not pursuing'];

const rwYm = (v) => { const m = /^(\d{4})-(\d{1,2})/.exec(String(v || '').trim()); return m ? Date.UTC(+m[1], +m[2] - 1, 1) : null; };
const rwAddMonths = (t, n) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1); };
const rwUsd = (v) => { const n = Number(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return Number.isFinite(n) && n > 0 ? n : 0; };
// Years an award runs, from text like "5 yrs", "R01 up to 5 yrs; R21 2 yrs", "18 months".
function rwYears(text, dflt = 3) {
  const m = /(\d+(?:\.\d+)?)\s*(?:-|to)?\s*(\d+(?:\.\d+)?)?\s*(yr|year|month|mo)/i.exec(String(text || ''));
  if (!m) return dflt;
  const n = Number(m[2] || m[1]);
  return Math.max(0.5, /^mo/i.test(m[3]) ? n / 12 : n);
}
// Same 0-100 score as the grant list (amount 35 on a log scale, fit 35, confidence 20, effort 10).
function rwScore(r) {
  const usd = Number(r.total_usd) || 0;
  const amt = usd > 0 ? Math.max(0, Math.min(1, Math.log(usd / 25e3) / Math.log(3.5e6 / 25e3))) : 0;
  const fit = { Strong: 1, Good: 0.75, Medium: 0.5, 'Needs an angle': 0.25, Low: 0 }[r.fit_level] ?? 0;
  const conf = r.confidence === '' || r.confidence == null ? 0 : Number(r.confidence) / 100;
  const eff = { Low: 1, Medium: 0.5, High: 0, Varies: 0.5 }[r.effort_level] ?? 0.5;
  return Math.round(35 * amt + 35 * fit + 20 * conf + 10 * eff);
}
// Money an item spends inside [a, b).
const rwIn = (it, a, b) => { const lo = Math.max(a, it.start); const hi = Math.min(b, it.end); return hi > lo ? it.total * (hi - lo) / (it.end - it.start) : 0; };

// rows: the funding table (CSV merged with saved edits, removed rows left out).
// Returns awards that count (total, start, end), awards with dates but no amount
// (shown on the timeline only) and active rows missing details.
function rwAwards(rows, now = Date.now()) {
  const y0 = Date.UTC(new Date(now).getUTCFullYear(), 0, 1);
  const list = []; const dated = []; const miss = [];
  for (const r of rows || []) {
    const label = String(r.award || '').trim(); if (!label) continue;
    if (/honor|chair/i.test(r.category || '')) continue;
    const total = rwUsd(r.total_usd); const st = rwYm(r.start); const en = rwYm(r.end);
    const active = /active|applying/i.test(r.status || '') && !/ended|past/i.test(r.status || '');
    if (st != null && en != null) {
      const end = rwAddMonths(en, 1);
      if (end <= st) { miss.push({ id: String(r.id), label, why: 'End is before start' }); continue; }
      const it = { id: String(r.id), label, start: st, end, category: r.category || '' };
      if (total) { if (end > y0) list.push({ ...it, total, perYear: total / ((end - st) / (365.25 * RW_DAY)) }); }
      else { if (end > y0) dated.push(it); if (end > now && active) miss.push({ id: String(r.id), label, why: 'Add Total $ so it counts' }); }
      continue;
    }
    if (!active || /^applying/i.test(r.status || '')) continue;
    const need = [!total && 'Total $', st == null && 'Start', en == null && 'End'].filter(Boolean);
    miss.push({ id: String(r.id), label, why: 'Add ' + need.join(', ').replace(/, ([^,]*)$/, ' and $1') });
  }
  list.sort((a, b) => a.end - b.end); dated.sort((a, b) => a.end - b.end);
  return { list, dated, miss };
}

// The whole picture. opts: { need (typed yearly budget, $), horizon (years),
// opps (grant list rows), status (Map id -> saved record), group (name, cat) -> funder group,
// score (row) -> 0-100 }.
function rwRunway(rows, opts = {}) {
  const now = opts.now || Date.now();
  const nowM = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const aw = rwAwards(rows, now);
  const horizon = Math.max(3, Math.min(10, Number(opts.horizon) || 6));
  // From October on, the current year is nearly spent: start the view next year.
  const yFirst = new Date(now).getUTCFullYear() + (new Date(now).getUTCMonth() >= 9 ? 1 : 0);
  const typed = rwUsd(opts.need);
  // Today's level: the yearly rate of every award running this month.
  const todayLevel = aw.list.filter((it) => it.start <= now && it.end > now).reduce((s, it) => s + it.perYear, 0);
  const need = typed || todayLevel;
  const status = opts.status || new Map();
  const group = opts.group || (() => 'Foundation');
  const score = opts.score || rwScore;

  // Applications waiting on an answer: start ~9 months after submission.
  const pending = [];
  const oppById = new Map((opts.opps || []).map((o) => [String(o.id), o]));
  for (const [id, s] of status) {
    if (!s || s.removed || s.status !== 'Submitted') continue;
    const o = oppById.get(String(id)) || {};
    const total = rwUsd(s.requested_usd) || rwUsd(o.total_usd); if (!total) continue;
    const sub = rwYm(s.submitted_on) ?? rwYm(o.deadline_date) ?? nowM;
    let start = rwAddMonths(sub, RW_PENDING_START); if (start <= nowM) start = rwAddMonths(nowM, 1);
    const yrs = rwYears(o.length, 3);
    pending.push({ id: String(id), label: o.opportunity || s.name || 'Application', start, end: rwAddMonths(start, Math.round(yrs * 12)), total, perYear: total / yrs });
  }

  const years = [];
  for (let y = yFirst; y < yFirst + horizon; y++) {
    const a = Date.UTC(y, 0, 1); const b = Date.UTC(y + 1, 0, 1);
    const by = {}; let funded = 0;
    for (const it of aw.list) { const v = rwIn(it, a, b); if (v) { by[it.id] = v; funded += v; } }
    const pend = pending.reduce((s, it) => s + rwIn(it, a, b), 0);
    const short = need ? Math.max(0, need - funded) : 0;
    years.push({ year: y, funded, by, pending: pend, need, short, gap: need > 0 && funded < need * 0.95 });
  }
  const firstGap = years.find((y) => y.gap) || null;
  const coveredThrough = firstGap ? firstGap.year - 1 : years[years.length - 1].year;

  // Open grants that could start in time for each gap year.
  const today = new Date(now).toISOString().slice(0, 10);
  const cands = [];
  for (const o of opts.opps || []) {
    const s = status.get(String(o.id)) || {};
    if (s.removed || RW_CLOSED.includes(s.status)) continue;
    const total = rwUsd(o.total_usd);
    if (!total || !/^\d{4}-\d{2}-\d{2}$/.test(o.deadline_date || '') || o.deadline_date < today) continue;
    const g = group(o.opportunity, o.category);
    const start = rwAddMonths(rwYm(o.deadline_date), RW_START[g] ?? 6);
    const yrs = rwYears(o.length, 3);
    cands.push({ id: String(o.id), name: o.opportunity, link: o.link || '', deadline: o.deadline_date, date_status: o.date_status || '', group: g, start, end: rwAddMonths(start, Math.round(yrs * 12)), years: yrs, total, perYear: total / yrs, score: score(o), status: s.status || 'Not started', fit: o.fit_level || '', limited: o.limited === 'yes' });
  }
  const fill = {};
  for (const y of years.filter((x) => x.gap)) {
    const a = Date.UTC(y.year, 0, 1); const b = Date.UTC(y.year + 1, 0, 1);
    fill[y.year] = cands.filter((c) => c.start < b && c.end > a)
      .sort((p, q) => (q.status !== 'Not started') - (p.status !== 'Not started') || q.score - p.score || p.deadline.localeCompare(q.deadline))
      .slice(0, 8).map((c) => ({ ...c, inYear: rwIn(c, a, b) }));
  }
  return { now, need, typed: !!typed, todayLevel, horizon, yFirst, years, firstGap, coveredThrough, pending, fill, ...aw };
}

export { RW_START, rwYears, rwScore, rwAwards, rwRunway };
