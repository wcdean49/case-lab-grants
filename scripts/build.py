"""Builds public/index.html from the tracker page, the theme and the runtime shim.
Run: python3 scripts/build.py"""
from pathlib import Path
root = Path(__file__).resolve().parent.parent
body = (root / 'scripts/tracker-body.html').read_text()
for a, b in [
    ("use Share, then Export, then PDF.", "use your browser's Print command (Ctrl+P, or Cmd+P on a Mac)."),
    ("Only editors of this dashboard can change status, owner, next step or notes.", "Check your connection and try again."),
    ("Only editors of this dashboard can change this table.", "Check your connection and try again."),
]:
    assert a in body, a
    body = body.replace(a, b)
html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Case Lab grant tracker</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Ccircle cx=%2716%27 cy=%2716%27 r=%2714%27 fill=%27%232f6f4f%27/%3E%3C/svg%3E">
<style>
{(root / 'scripts/theme.css').read_text()}
</style>
<script src="/vendor/d3.min.js"></script>
<script>
{(root / 'scripts/shim.js').read_text()}
</script>
</head>
<body>
{body}
<p class="site-foot">Private page for the Case Lab. Grant list updated weekly; statuses and notes save for everyone who signs in.</p>
</body>
</html>
"""
(root / 'public/index.html').write_text(html)
print('wrote public/index.html', len(html))
