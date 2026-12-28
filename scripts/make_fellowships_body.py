"""Makes scripts/fellowships-body.html from the grants page (scripts/tracker-body.html),
so both pages share one design and one set of features.
Run: python3 scripts/make_fellowships_body.py (build.py runs it for you)."""
import re
from pathlib import Path
root = Path(__file__).resolve().parent.parent
s = (root / 'scripts/tracker-body.html').read_text()

ROSTER_SECTION = '''<section id="roster" class="no-print">
    <h2>Lab roster</h2>
    <p class="muted">Add everyone in the lab who might apply, and fill in what you know. The "Could apply" column on the Tracker tab and the cards above use each person's role, PhD date, program start and the US citizen or permanent resident answer to suggest names; "(?)" means a detail is missing or the rule needs a closer look. Always check the funder's rules before applying. Everyone who can sign in to this site sees this table, so leave the citizenship answer as "Not sure" for anyone who'd rather not share it. Every cell saves when you leave it. Most useful to fill in: role, PhD date or program start, the US citizen answer, and when any current fellowship ends. Fellowship $ per year (stipend plus any allowance) and start month feed the Burn-down tab. Career goal, research topic, PhD school and visa type are optional and help spot field-specific and move-abroad fellowships.</p>
    <div class="actions"><button type="button" class="btn" id="roster-add">Add a person</button><span class="muted" id="roster-saved" role="status" hidden></span><span class="warn" id="roster-unsaved" role="alert" hidden>A change hasn't saved yet. Keep this page open; it keeps trying until it goes through.</span></div>
    <div class="scroll">
      <table id="roster-table">
        <thead><tr>
          <th>Name</th>
          <th>Role</th>
          <th>PhD date (year-month)</th>
          <th>Started grad school or lab (year-month)</th>
          <th>US citizen or permanent resident</th>
          <th>Fellowship held now</th>
          <th>Fellowship ends (year-month)</th>
          <th>Fellowship $ per year</th>
          <th>Fellowship started (year-month)</th>
          <th>Career goal</th>
          <th>Research topic</th>
          <th>PhD from (school, country)</th>
          <th>Visa type, if any</th>
          <th>Notes</th>
          <th><span class="muted">Remove</span></th>
        </tr></thead>
        <tbody data-draw="roster"></tbody>
      </table>
    </div>
  </section>'''

def rep(a, b, count=1):
    global s
    n = s.count(a)
    assert n == count, (n, a)
    s = s.replace(a, b)

rep('>Amount (est. total)</th>', '>Amount</th>', count=3)
rep('<h1>Case Lab grant tracker</h1>', '<h1>Case Lab fellowships tracker</h1>')
rep('Grants Lindsay Case could apply for, beyond what she already holds. Next deadline:',
    'Fellowships and awards that Case Lab postdocs, grad students, technicians and undergrads could apply for. Each row says who it is for and whether non-US citizens can apply; most need a letter from Lindsay, so tell her early. Next deadline:')
# Citizenship filter
rep('''      <select class="dash-select" id="f-status" aria-label="Status">''',
    '''      <select class="dash-select" id="f-cit" aria-label="Citizenship">
        <option value="">Any citizenship rule</option>
        <option value="open">Open to non-US citizens</option>
        <option value="us">US citizens or permanent residents only</option>
      </select>
      <select class="dash-select" id="f-status" aria-label="Status">''')
rep("<option value=\"score\">Highest grant score first</option>", "<option value=\"score\">Highest score first</option>")
rep("return { cat: p.cat || '',", "return { cit: p.cit || '', cat: p.cat || '',")
rep("    if (f.effort && r.effort_level !== f.effort) return false;\n",
    "    if (f.effort && r.effort_level !== f.effort) return false;\n"
    "    const cit = String(r.citizenship || '');\n"
    "    if (f.cit === 'open' && !/^Any/.test(cit)) return false;\n"
    "    if (f.cit === 'us' && !/^US citizen/.test(cit)) return false;\n")
rep("const hay = [r.opportunity, r.category,", "const hay = [r.opportunity, r.funder, r.who, r.citizenship, r.category,")
rep("bind('#f-effort', 'effort', 'change');", "bind('#f-effort', 'effort', 'change');\nbind('#f-cit', 'cit', 'change');")
# Table columns
rep('''          <th data-field="category_short" data-sort="category" class="sortable">Category</th>
          <th data-field="opportunity" data-sort="opportunity" class="sortable">Opportunity</th>
          <th title="Limits on who can apply: one per lab, MIT must pick or nominate, years since PhD, year in grad school">Restrictions</th>
          <th data-field="score" data-sort="score" class="sortable num" title="0 to 100: amount 35, fit 35, confidence 20, effort 10">Grant score</th>''',
    '''          <th data-field="opportunity" data-sort="opportunity" class="sortable">Fellowship</th>
          <th data-field="who" data-sort="who" class="sortable" title="Career stage the funder asks for. Tags underneath are limits: one per lab, MIT must nominate, years since PhD, year in grad school">Who it's for</th>
          <th data-field="citizenship" data-sort="citizenship" class="sortable">Citizenship</th>
          <th title="Suggested from the lab roster on the People tab. (?) means a detail is missing or needs a closer look. Hover a group such as All 5 postdocs for the names">Could apply</th>
          <th data-field="score" data-sort="score" class="sortable num" title="0 to 100: amount 35, fit 35, confidence 20, effort 10">Score</th>''')
rep('''          <th data-field="amount">Amount details</th>
          <th data-field="effort"''', '''          <th data-field="amount">Amount details</th>
          <th data-field="length">Length</th>
          <th data-field="effort"''')
s, n = re.subn(r'const NC = (\d+);', lambda m: 'const NC = %d;' % (int(m.group(1)) + 2), s); assert n == 1  # +Who, Citizenship, Could apply, Length; -Category, Restrictions
rep("tr.append(td(r.category_short), nm, GT.restrictCell(r), td(String(GT.score(r)), 'num'),",
    "tr.append(nm, GT.whoCell ? GT.whoCell(r) : td(r.who, 'wide'), td(r.citizenship), GT.couldCell ? GT.couldCell(r) : td(''), td(String(GT.score(r)), 'num'),")
rep("td(r.amount, 'wide inpanel'), td(r.effort), fit,", "td(r.amount, 'wide inpanel'), td(r.length), td(r.effort), fit,")
rep("      if (key === 'opportunity') return (r.opportunity || '').toLowerCase();\n",
    "      if (key === 'opportunity') return (r.opportunity || '').toLowerCase();\n"
    "      if (key === 'who' || key === 'citizenship') return (r[key] || '').toLowerCase() || null;\n")
# Score: fellowship amounts run from about $10K to $2M
rep("Math.log(usd / 25e3) / Math.log(3.5e6 / 25e3)", "Math.log(usd / 10e3) / Math.log(2e6 / 10e3)")
rep("e.g. 450000", "e.g. 60000")
# Status legend: this site has no Decide next list, and its reminders differ
rep('Every grant starts here.', 'Every fellowship starts here.')
rep('Shows under Decide next once its deadline is within six months.', 'Still suggested on the People tab to anyone it fits.')
rep('nobody has committed. Same as Maybe under Decide next.', 'nobody has committed.')
rep('Leaves Decide next. Its deadline shows on the Home page from 60 days out.', 'Marks it as worth a closer look. No letter is requested yet.')
rep('You have decided to apply, but writing has not started. Same as Apply under Decide next.', 'Someone has decided to apply, but writing has not started. Pick the applicant too.')
rep('Counts as money in progress. Unticked checklist items', "Adds it to the letters Lindsay owes. Unticked checklist items")
rep('Someone is writing the application now.', 'The applicant is writing the application now.')
rep('but stays in the grant list tagged "try again".', 'but stays in the fellowship list tagged "try again".')
rep('The lab chose not to apply: poor fit, not eligible, bad timing or too much work. Same as Skip under Decide next.', 'Nobody in the lab will apply: poor fit, not eligible, bad timing or too much work.')
rep('Stops the reminders and stays out of the success rate. Put the reason', 'Stops the reminders and the suggestions on the People tab. Put the reason')
# Sections
rep('<p class="muted">Grants marked Submitted, Awarded or Rejected move here', '<p class="muted">Fellowships marked Submitted, Awarded or Rejected move here')
rep('<h2>Expired grants</h2>', '<h2>Expired fellowships</h2>')
rep("Deadlines that have passed for grants she didn't apply to, most recent first.", "Deadlines that have passed for fellowships nobody in the lab applied to, most recent first.")
rep("Set a grant to Submitted, Awarded or Rejected", "Set a fellowship to Submitted, Awarded or Rejected")
s = re.sub(r"'No deadlines have passed yet\.[^']*'", "'No deadlines have passed yet. The first will be the HHMI Hanna Gray Fellows Program on Dec 15.'", s, count=1)
s, n = re.subn(r'<section id="current".*?</section>', lambda m: ROSTER_SECTION, s, count=1, flags=re.S)
assert n == 1
# Timeline lanes
s, n = re.subn(r"const order = \[[^\]]*\];", "const order = ['Postdoc', 'Transition', 'Grad student', 'Undergrad & pre-grad', 'MIT & other'];", s)
assert n == 1
rep("aria-label', `Timeline of ${rows.length} grant deadlines", "aria-label', `Timeline of ${rows.length} fellowship deadlines")
rep('click to open the grant in the table', 'click to open the fellowship in the table')
# Outlook export
rep("'Grant deadline: ' + r.opportunity", "'Fellowship deadline: ' + r.opportunity", count=2)  # Outlook CSV and .ics
rep("'9:00 AM', desc, 'Grants',", "'9:00 AM', desc, 'Fellowships',")
rep("case-lab-grant-deadlines-outlook.csv", "case-lab-fellowship-deadlines-outlook.csv")
rep("      'Amount: ' + (g.amount || ''),\n", "      'Who: ' + (g.who || '') + ' · Citizenship: ' + (g.citizenship || ''),\n      'Amount: ' + (g.amount || ''),\n")
rep("['New grants found', d.new || []]", "['New fellowships found', d.new || []]")
rep("'No new grants or changes this week.'", "'No new fellowships or changes this week.'")
# Calendar (.ics) download
rep("'PRODID:-//Case Lab//Grant tracker//EN'", "'PRODID:-//Case Lab//Fellowships tracker//EN'")
rep("'X-WR-CALNAME:Case Lab grant deadlines'", "'X-WR-CALNAME:Case Lab fellowship deadlines'")
rep("'CATEGORIES:Grants'", "'CATEGORIES:Fellowships'")
rep("'UID:' + r.id + '@grants.williamdeanbtc.com'", "'UID:' + r.id + '@fellowships.williamdeanbtc.com'")
rep("'Tracker: https://grants.williamdeanbtc.com'", "'Tracker: https://fellowships.williamdeanbtc.com'")
rep("'Amount: ' + (g.amount || ''), 'Fit: '", "\"Who it's for: \" + (g.who || '') + ' · Citizenship: ' + (g.citizenship || ''), 'Amount: ' + (g.amount || ''), 'Fit: '")
rep("filename: 'case-lab-grant-deadlines.ics'", "filename: 'case-lab-fellowship-deadlines.ics'")
# How-to-read notes
s, n = re.subn(r'(<summary>)[^<]*(</summary>\s*<ul>).*?(</ul>)', lambda m: m.group(1) + 'How to read who, citizenship, fit, effort, confidence, score and dates' + m.group(2) + '''
      <li>Who it's for: the career stage the funder asks for. Many postdoc fellowships only take people in their first year or two after the PhD, so apply early.</li>
      <li>Citizenship: "US citizen or PR" means US citizens, nationals and permanent residents only. "Any" means visa holders can apply, usually only for work at a US institution. Other rows say what they need.</li>
      <li>Fit: how well the fellowship matches the lab's science (membrane signaling, receptor clustering, condensates, cancer). "Needs an angle" means the funder only takes one field, such as heart disease or certain cancers. "Low" means a poor match.</li>
      <li>Effort: Low is a letter of intent or short form. Medium is a proposal of a few pages with letters. High is a full NIH-style application.</li>
      <li>Confidence: my estimate, as a percentage, that the row is current and correct. 85% or more means checked on the funder's own page. Lower means a date is estimated or a detail (often the stipend) wasn't on the official page.</li>
      <li>Score (0 to 100): estimated total amount (35 points, on a log scale from $10K to $2M), fit (35), confidence (20) and effort (10: Low 10, Medium 5, High 0). Click the header to rank by it.</li>
      <li>Dates: estimated dates come from last year's cycle and change when the funder posts the new call. The calendar (.ics) download includes confirmed and estimated deadlines with reminders 2 weeks and 3 days before. Download it again after updates; Outlook replaces the old entries instead of duplicating them.</li>
    ''' + m.group(3), s, count=1, flags=re.S)
assert n == 1
# People tab: one card per lab member, with the roster table under it.
rep('<button type="button" role="tab" data-tab="">Tracker</button>',
    '<button type="button" role="tab" data-tab="people">People</button>\n    <button type="button" role="tab" data-tab="">Tracker</button>')
rep('  <section id="roster" class="no-print">', (root / 'scripts/fellowships-people.html').read_text() + '\n  <section id="roster" class="no-print">')
rep('<div class="muted">From the Owner box.</div>', '<div class="muted">From the Applicant menu.</div>')
n = s.count('>Owner</th>'); assert n >= 5, n
s = s.replace('>Owner</th>', '>Applicant</th>')
s += '\n' + (root / 'scripts/fellowships-roster.html').read_text()
# Burn-down tab: fellowships held now, from the roster
rep("const BURN_SOURCE = 'current';", "const BURN_SOURCE = 'roster';")
rep('<h2>Funding burn-down</h2>', '<h2>Fellowship burn-down</h2>')
rep("""How much of her current funding is left, and where it runs down to year by year. Each award is assumed to be spent evenly from its start month to its end month. Amounts and dates come from the "Current and past funding" table below: fill in Total $, Start and End for every award so the picture is complete.""",
    """How much fellowship money lab members hold, and where it runs down to year by year. Each fellowship pays evenly until its end month. Amounts come from the roster on the People tab: fill in each person's fellowship, its $ per year and its end month (the start month is optional). Every dollar here is salary that doesn't come from Lindsay's grants, and each line that drops to zero is a person who needs a new fellowship or grant money.""")
rep('Money left, all awards together and each award', 'Money left, all fellowships together and each person')
rep('Stacked: the top edge is the total left; each band is one award. Separately: one line per award, plus the total.', 'Stacked: the top edge is the total left; each band is one person. Separately: one line per person, plus the total.')
rep('data-burn-view="lines" aria-pressed="false">Each award separately', 'data-burn-view="lines" aria-pressed="false">Each person separately')
# Grants-only parts: Contacts and honors tab, funder mix
rep('\n    <button type="button" role="tab" data-tab="outreach">Contacts and honors</button>', '')
s, n = re.subn(r'\n  <section id="outreach">.*?\n  </section>', '', s, count=1, flags=re.S); assert n == 1
s, n = re.subn(r'    <div class="card" id="mix">.*?</div></div>\n', '', s, count=1, flags=re.S); assert n == 1
rep('\n    <button type="button" role="tab" data-tab="runway">Runway</button>', '')
s, n = re.subn(r'\n  <section id="runway">.*?\n  </section>', '', s, count=1, flags=re.S); assert n == 1
rep('\n    <button type="button" role="tab" data-tab="reports">Reports</button>', '')
s, n = re.subn(r'\n  <section id="reports">.*?\n  </section>', '', s, count=1, flags=re.S); assert n == 1
# Checklist items for a fellowship application
rep("CHECK_ITEMS: ['Program officer contacted', 'Specific aims or summary drafted', 'Full draft', 'Biosketch updated', 'Budget and justification', 'Letters of support', 'Sent to MIT RAS (5 business days before)'],",
    "CHECK_ITEMS: ['Research proposal drafted', 'Reference letters requested', 'Reference letters received', 'Sponsor statement from Lindsay', 'Training plan', 'CV or biosketch', 'Transcripts or diploma', 'eRA Commons ID (NIH only)'],")
# Needs attention box and NIH counter
# Grants-only: tenure packet button and the lab-fellowships scoreboard (this site is the fellowships one)
rep('      <button type="button" class="btn" id="tenure-pdf">Tenure packet summary (PDF)</button>\n', '')
s, n = re.subn(r'\n      <div id="score-fel">.*?</tbody></table></div></div>', '', s, count=1, flags=re.S); assert n == 1
rep('placeholder="Search all grants and fellowships: name, funder, who it\'s for, notes" aria-label="Search all grants and fellowships"', 'placeholder="Search all fellowships and people: name, funder, who it\'s for, notes" aria-label="Search all fellowships and people"')
rep("const SITE_KIND = 'grants';", "const SITE_KIND = 'fellowships';")
s, n = re.subn(r'    <div class="card kpi" id="kpi-nih">.*?</div></div>\n', '', s, count=1); assert n == 1
out = root / 'scripts/fellowships-body.html'
out.write_text(s)
print('wrote', out)
