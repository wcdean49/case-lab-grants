"""Builds both pages:
  public/index.html              grants tracker (grants.williamdeanbtc.com)
  public/fellowships/index.html  fellowships tracker (fellowships.williamdeanbtc.com)
  public/radar/index.html        literature radar (radar.williamdeanbtc.com)
  public/career/index.html       living CV and promotion tracker (career.williamdeanbtc.com)
  public/hub/index.html          lab hub: this week across all sites (case.williamdeanbtc.com)
Run: python3 scripts/build.py"""
import subprocess, sys
from pathlib import Path
root = Path(__file__).resolve().parent.parent
subprocess.run([sys.executable, str(root / 'scripts/make_fellowships_body.py')], check=True)

FIXES = [
    ("use Share, then Export, then PDF.", "use your browser's Print command (Ctrl+P, or Cmd+P on a Mac)."),
    ("Only editors of this dashboard can change status, owner, next step or notes.", "Check your connection and try again."),
    ("Only editors of this dashboard can change this table.", "Check your connection and try again."),
]

# Reporting rules, shared with the Worker (src/report-rules.js).
RULES = (root / 'src/report-rules.js').read_text().replace('export { RPT_RULES, rptRule, rptDates };', '')
assert 'export ' not in RULES, 'report-rules.js: only the last line may export'
# Funding runway model, shared with the Worker (src/runway.js): the Runway tab.
RUNWAY = (root / 'src/runway.js').read_text().replace('export { RW_START, rwYears, rwScore, rwAwards, rwRunway };', '')
assert 'export ' not in RUNWAY, 'runway.js: only the last line may export'
RULES += '\n' + RUNWAY

# The slim bar at the top of every site: links the five sites together.
SITES = [('hub', 'Home', 'https://case.williamdeanbtc.com/'), ('grants', 'Grants', 'https://grants.williamdeanbtc.com/'),
         ('fellowships', 'Fellowships', 'https://fellowships.williamdeanbtc.com/'), ('radar', 'Radar', 'https://radar.williamdeanbtc.com/'),
         ('career', 'Career', 'https://career.williamdeanbtc.com/')]
def sitebar(site):
    links = ''.join(f'<a href="{"/" if k == site else url}"{" aria-current=\"page\"" if k == site else ""}>{name}</a>' for k, name, url in SITES)
    return ('<div class="sitebar no-print"><a class="brand" href="https://case.williamdeanbtc.com/">Case Lab</a>'
            f'<nav aria-label="Case Lab sites">{links}</nav>'
            '<img class="inst-logo" src="/vendor/mit-logo.png" alt="Massachusetts Institute of Technology" width="505" height="99"></div>')

def page(body_file, title, foot, out, strict=True, site='grants'):
    body = (root / 'scripts' / body_file).read_text()
    for a, b in FIXES:
        assert a in body or not strict, a
        body = body.replace(a, b)
    if site == 'grants':
        # Link to the Claude Science starter sheet (public/claude-science/), grants site only.
        a = '<button type="button" class="btn" id="dl-ics">'
        assert a in body, a
        body = body.replace(a, '<a class="btn" href="/claude-science/" style="text-decoration:none">Claude Science starter sheet</a>\n      ' + a)
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{title}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Ccircle cx=%2716%27 cy=%2716%27 r=%2714%27 fill=%27%232f6f4f%27/%3E%3C/svg%3E">
<style>
{(root / 'scripts/theme.css').read_text()}
</style>
<script src="/vendor/d3.min.js"></script>
<script>
{(root / 'scripts/shim.js').read_text()}
</script>
<script>
{RULES}
</script>
</head>
<body class="site-{site}">
{sitebar(site)}
{body}
<p class="site-foot">{foot}</p>
</body>
</html>
"""
    (root / out).parent.mkdir(parents=True, exist_ok=True)
    (root / out).write_text(html)
    print('wrote', out, len(html))

page('tracker-body.html', 'Case Lab grant tracker',
     'Private page for the Case Lab. Grant list updated weekly; statuses and notes save for everyone who signs in.',
     'public/index.html')
page('fellowships-body.html', 'Case Lab fellowships tracker',
     'Private page for the Case Lab. Fellowship list updated as funders post new calls; statuses and notes save for everyone who signs in.',
     'public/fellowships/index.html', strict=False, site='fellowships')

# Literature radar (radar.williamdeanbtc.com): its own page, no tracker code.
radar = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Case Lab literature radar</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Ccircle cx=%2716%27 cy=%2716%27 r=%2714%27 fill=%27%232d4f9e%27/%3E%3Ccircle cx=%2716%27 cy=%2716%27 r=%276%27 fill=%27%23fff%27/%3E%3C/svg%3E">
<style>
{(root / 'scripts/theme.css').read_text()}
</style>
</head>
<body class="site-radar">
{sitebar('radar')}
{(root / 'scripts/radar-body.html').read_text()}
<p class="site-foot">Private page for the Case Lab. Sources: PubMed, bioRxiv and PubMed Central citation links, checked every Monday. Summaries are written by AI from the abstracts; open the paper before relying on one.</p>
</body>
</html>
"""
(root / 'public/radar').mkdir(parents=True, exist_ok=True)
(root / 'public/radar/index.html').write_text(radar)
print('wrote public/radar/index.html', len(radar))

# Career site (career.williamdeanbtc.com): living CV and promotion tracker, its own page.
career = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Lindsay Case: career and promotion</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Ccircle cx=%2716%27 cy=%2716%27 r=%2714%27 fill=%27%237a3e9d%27/%3E%3Cpath d=%27M16 8v8l5 4%27 stroke=%27%23fff%27 stroke-width=%273%27 fill=%27none%27 stroke-linecap=%27round%27/%3E%3C/svg%3E">
<style>
{(root / 'scripts/theme.css').read_text()}
</style>
</head>
<body class="site-career">
{sitebar('career')}
{(root / 'scripts/career-body.html').read_text()}
<p class="site-foot">Private page for Lindsay Case and William Dean. Papers from PubMed and citations from NIH iCite, checked once a day; awards and honors from the grant tracker.</p>
</body>
</html>
"""
(root / 'public/career').mkdir(parents=True, exist_ok=True)
(root / 'public/career/index.html').write_text(career)
print('wrote public/career/index.html', len(career))

# Lab hub (case.williamdeanbtc.com): this week's to-dos from every site, its own page.
hubp = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Case Lab this week</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Crect x=%272%27 y=%272%27 width=%2728%27 height=%2728%27 rx=%277%27 fill=%27%2324566e%27/%3E%3Cpath d=%27M9 16l5 5 9-10%27 stroke=%27%23fff%27 stroke-width=%273%27 fill=%27none%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E">
<style>
{(root / 'scripts/theme.css').read_text()}
</style>
</head>
<body class="site-hub">
{sitebar('hub')}
{(root / 'scripts/hub-body.html').read_text()}
<p class="site-foot">Private page for Lindsay Case and William Dean. It reads the grants, fellowships, career and radar sites each time it opens; ticks are shared between you.</p>
</body>
</html>
"""
(root / 'public/hub').mkdir(parents=True, exist_ok=True)
(root / 'public/hub/index.html').write_text(hubp)
print('wrote public/hub/index.html', len(hubp))
