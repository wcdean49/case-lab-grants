"""Writes an .ics calendar of fellowship deadlines from the fellowships CSV.
Run: python3 scripts/make_ics.py <opportunities.csv> <out.ics>"""
import csv, sys, datetime as dt

def esc(t):
    return str(t).replace('\\', '\\\\').replace(';', '\\;').replace(',', '\\,').replace('\n', '\\n')

def fold(line):
    out, b = [], line.encode()
    while len(b) > 75:
        cut = 75 if not out else 74
        while (b[cut] & 0xC0) == 0x80:
            cut -= 1
        out.append(b[:cut].decode()); b = b[cut:]
    out.append(b.decode())
    return '\r\n '.join(out)

src, dst = sys.argv[1], sys.argv[2]
today = dt.date.today()
stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Case Lab fellowships tracker//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Case Lab fellowship deadlines']
n = 0
for r in csv.DictReader(open(src, newline='')):
    if not r['deadline_date']:
        continue
    d = dt.date.fromisoformat(r['deadline_date'])
    if d < today:
        continue
    est = r['date_status'] != 'confirmed'
    name = r['opportunity']
    desc = '\n'.join([
        'Deadline: ' + r['next_deadline'],
        'ESTIMATED date from last year; check the funder site.' if est else 'Date confirmed on the funder site.',
        "Who it's for: " + r['who'] + ' · Citizenship: ' + r['citizenship'],
        'Amount: ' + r['amount'] + ' (' + r['length'] + ')',
        'How to apply: ' + r['how_to_apply'],
        'Eligibility: ' + r['eligibility'],
        'Link: ' + r['link'],
        'Tracker: https://fellowships.williamdeanbtc.com',
    ])
    ev = ['BEGIN:VEVENT', f"UID:{r['id']}-{d.isoformat()}@caselab-fellowships-tracker", 'DTSTAMP:' + stamp,
          'DTSTART;VALUE=DATE:' + d.strftime('%Y%m%d'), 'DTEND;VALUE=DATE:' + (d + dt.timedelta(days=1)).strftime('%Y%m%d'),
          'SUMMARY:' + esc('Fellowship deadline: ' + name + (' (estimated)' if est else '')),
          'DESCRIPTION:' + esc(desc), 'CATEGORIES:Fellowships', 'TRANSP:TRANSPARENT', 'URL:' + r['link']]
    for days, word in ((14, 'in 2 weeks'), (3, 'in 3 days')):
        if d - dt.timedelta(days=days) >= today:
            ev += ['BEGIN:VALARM', 'ACTION:DISPLAY', f'TRIGGER:-P{days}D', 'DESCRIPTION:' + esc(f'{name} due {word}'), 'END:VALARM']
    ev.append('END:VEVENT')
    lines += ev; n += 1
lines.append('END:VCALENDAR')
open(dst, 'w', newline='').write('\r\n'.join(fold(l) for l in lines) + '\r\n')
print('wrote', dst, n, 'events')
