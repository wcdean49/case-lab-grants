// Reporting rules for current awards, shared by the Worker (Monday email) and
// the grants page (Reports tab). scripts/build.py copies this file into the page,
// so both always use the same rules. Dates are estimates from each funder's usual
// rules; the page lets people type the exact date from the award notice.
//
// Sources (checked Dec 2026):
// - NIH RPPR: SNAP awards about 45 days before the next budget period, non-SNAP
//   about 60 days before, multi-year funded awards on or before each anniversary
//   of the start date; final RPPR, final invention statement and final FFR 120
//   days after the end date. https://grants.nih.gov/grants-process/post-award-monitoring-and-reporting/reporting-requirements/research-performance-progress-report-rppr
// - NIH DP2 (New Innovator): funded in two multi-year segments (3 + 2 years), so
//   progress reports are due on or before each anniversary. RFA-RM-21-016.
// - NSF: annual project report no later than 90 days before the budget year ends;
//   final project report and Project Outcomes Report 120 days after the end date.
//   https://ras.mit.edu/grant-and-contract-administration/sponsor-information/nsf/nsf-reporting

const RPT_RULES = {
  auto: 'From the funder (default)',
  nih_myf: 'NIH multi-year funded (DP2): by each anniversary',
  nih_snap: 'NIH SNAP: 45 days before each budget year',
  nih_nonsnap: 'NIH non-SNAP: 60 days before each budget year',
  nsf: 'NSF: 90 days before each budget year ends',
  annual: 'Yearly, on each anniversary',
  quarterly: 'Every 3 months (30 days after each quarter)',
  none: 'No reports to track',
};

// The rule an award follows: the one picked on the site, or a default from the funder.
function rptRule(award, group, picked) {
  if (picked && picked !== 'auto' && RPT_RULES[picked]) return picked;
  const t = String(award || '');
  if (group === 'NIH') return /\bDP2\b|New Innovator/i.test(t) ? 'nih_myf' : 'nih_snap';
  if (group === 'NSF') return 'nsf';
  if (group === 'MIT') return 'none';
  if (/ARPA-H/i.test(t)) return 'quarterly';
  return 'annual';
}

// Every reporting date for one award. r has start and end as yyyy-mm, award,
// report_rule; group is the funder group (NIH, NSF, Defense, Other federal,
// Foundation, Industry, MIT). Returns [{ kind, t, what, basis }], t in ms (UTC).
function rptDates(r, group) {
  const DAY = 864e5;
  const ym = (v) => { const m = /^(\d{4})-(\d{1,2})$/.exec(String(v || '').trim()); return m ? Date.UTC(+m[1], +m[2] - 1, 1) : null; };
  const addM = (t, m) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + m); return d.getTime(); };
  const st = ym(r.start); const en0 = ym(r.end);
  if (st == null || en0 == null || en0 < st) return [];
  const end = addM(en0, 1) - DAY; // last day of the end month
  const rule = rptRule(r.award, group, r.report_rule);
  if (rule === 'none') return [];
  const fed = ['NIH', 'NSF', 'Defense', 'Other federal'].includes(group);
  const out = [];
  const add = (kind, t, what, basis) => out.push({ kind, t, what, basis });
  if (rule === 'quarterly') {
    for (let q = 1; ; q++) {
      const qe = addM(st, 3 * q); if (qe > end + DAY) break;
      add('qtr', qe - DAY + 30 * DAY, `Quarterly report (quarter ${q})`, 'Agreements like ARPA-H usually ask for a short report about 30 days after each quarter. Check the agreement for the real schedule and milestones.');
    }
  } else {
    for (let y = 1; ; y++) {
      const ann = addM(st, 12 * y); if (ann >= end - 60 * DAY) break;
      if (rule === 'nih_myf') add('annual', ann, y === 3 ? 'Progress report for the second funding segment (year 3)' : `Annual progress report, RPPR (year ${y})`, y === 3 ? 'DP2 awards are paid in two segments (3 years, then 2). The year 3 report decides the second payment; it is due by the anniversary of the start date.' : 'DP2 awards are multi-year funded: NIH wants the RPPR on or before each anniversary of the start date.');
      else if (rule === 'nih_snap') add('annual', ann - 45 * DAY, `Annual progress report, RPPR (year ${y})`, 'NIH SNAP awards: the RPPR is due about 45 days before the next budget year starts.');
      else if (rule === 'nih_nonsnap') add('annual', ann - 60 * DAY, `Annual progress report, RPPR (year ${y})`, 'NIH non-SNAP awards: the RPPR is due about 60 days before the next budget year starts.');
      else if (rule === 'nsf') add('annual', ann - 90 * DAY, `Annual project report (year ${y})`, 'NSF: submit in Research.gov no later than 90 days before the budget year ends. It becomes overdue when the budget year ends, which blocks new NSF funding.');
      else add('annual', ann, `Annual progress report (year ${y})`, group === 'Defense' ? 'Air Force (AFOSR) grants usually want a yearly performance report around each anniversary. Check the award terms.' : 'Most funders want a yearly report around each anniversary of the start date. Check the award letter.');
    }
  }
  if (fed && rule !== 'quarterly') add('nce', end - 90 * DAY, 'Decide on a no-cost extension', group === 'NIH' ? 'NIH lets MIT extend the end date once by up to 12 months; it must be entered in eRA Commons at least 10 days before the end date. Decide well before.' : 'Federal awards usually allow a one-time extension of up to 12 months. Decide well before the end date.');
  if (group !== 'MIT') add('next', addM(end, -12), 'Submit the follow-on or renewal application', 'Review takes 6 to 10 months; applying a year before the end avoids a gap in funding.');
  if (group === 'NIH') add('final', end + 120 * DAY, 'Final RPPR, invention statement and expense report', 'NIH: all three are due 120 days after the end date. Every paper listed must be in PubMed Central.');
  else if (group === 'NSF') add('final', end + 120 * DAY, 'Final project report and Project Outcomes Report', 'NSF: both are due 120 days after the end date.');
  else if (fed) add('final', end + 120 * DAY, 'Final report', 'Federal final reports are usually due 120 days after the end date. Check the award terms.');
  else add('final', end + 90 * DAY, 'Final report', 'Most foundations want a final report within about 90 days of the end date.');
  return out.sort((a, b) => a.t - b.t);
}

export { RPT_RULES, rptRule, rptDates };
