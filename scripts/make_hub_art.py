"""Draws the hub's cover images (original artwork, no outside files):
public/hub/img/<site>.svg for each linked site, plus hero.svg (a membrane with
receptor clusters, after the lab's science). Deterministic: rerun to rebuild.
Run: python3 scripts/make_hub_art.py"""
import math, random
from pathlib import Path
root = Path(__file__).resolve().parent.parent
out = root / 'public/hub/img'
out.mkdir(parents=True, exist_ok=True)
W, H = 800, 450

def base(name, c1, c2, glow, motif, seed=1):
    rnd = random.Random(seed)
    dots = ''.join(f'<circle cx="{x}" cy="{y}" r="1.4" fill="#fff" opacity="{rnd.choice([.08,.12,.18])}"/>' for x in range(20, W, 34) for y in range(18, H, 34))
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" aria-label="{name}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{c1}"/><stop offset="1" stop-color="{c2}"/></linearGradient>
<radialGradient id="glow" cx="0.68" cy="0.42" r="0.6"><stop offset="0" stop-color="{glow}" stop-opacity=".55"/><stop offset="1" stop-color="{glow}" stop-opacity="0"/></radialGradient>
<linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity=".55"/></linearGradient>
<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6"/></filter>
</defs>
<rect width="{W}" height="{H}" fill="url(#bg)"/>
<rect width="{W}" height="{H}" fill="url(#glow)"/>
<g>{dots}</g>
{motif}
</svg>
'''

def grants():
    # Rising stacks of coins with a growth line and an arrow.
    g = []
    heights = [3, 5, 4, 7, 9, 12]
    for i, h in enumerate(heights):
        x = 185 + i * 92
        for k in range(h):
            y = 380 - k * 20
            g.append(f'<ellipse cx="{x}" cy="{y+8}" rx="34" ry="11" fill="#0b3d33" opacity=".35"/>')
            g.append(f'<rect x="{x-34}" y="{y-6}" width="68" height="14" fill="#e8b84a"/>')
            g.append(f'<ellipse cx="{x}" cy="{y+8}" rx="34" ry="11" fill="#c9962b"/>')
            g.append(f'<ellipse cx="{x}" cy="{y-6}" rx="34" ry="11" fill="#f6d47a"/>')
        g.append(f'<text x="{x}" y="{380 - (h-1)*20 - 2}" text-anchor="middle" font-family="Georgia,serif" font-size="13" font-weight="700" fill="#a8741a">$</text>')
    pts = [(185 + i * 92, 380 - (h - 1) * 20 - 46) for i, h in enumerate(heights)]
    path = 'M' + ' L'.join(f'{x},{y}' for x, y in pts)
    g.append(f'<path d="{path}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>')
    for x, y in pts: g.append(f'<circle cx="{x}" cy="{y}" r="8" fill="#fff"/><circle cx="{x}" cy="{y}" r="4" fill="#1f6f5c"/>')
    x, y = pts[-1]
    g.append(f'<path d="M{x-6},{y-40} L{x+22},{y-74} L{x+30},{y-30} Z" fill="#fff"/>')
    g.append(f'<path d="M{x},{y} L{x+18},{y-50}" stroke="#fff" stroke-width="5" stroke-linecap="round"/>')
    for sx, sy, r in [(110, 90, 10), (640, 70, 7), (700, 150, 5), (90, 200, 5)]:
        g.append(f'<path d="M{sx},{sy-r} L{sx+r*.3},{sy-r*.3} L{sx+r},{sy} L{sx+r*.3},{sy+r*.3} L{sx},{sy+r} L{sx-r*.3},{sy+r*.3} L{sx-r},{sy} L{sx-r*.3},{sy-r*.3} Z" fill="#fff" opacity=".85"/>')
    return base('Grants', '#0f4f42', '#2a7fb8', '#7fe0c4', '\n'.join(g), 2)

def person(x, y, s, fill, ring=None):
    r = f'<circle cx="{x}" cy="{y}" r="{s*1.25}" fill="none" stroke="{ring}" stroke-width="4"/>' if ring else ''
    return r + f'<circle cx="{x}" cy="{y}" r="{s}" fill="{fill}"/><circle cx="{x}" cy="{y - s*0.28}" r="{s*0.34}" fill="#fff"/><path d="M{x - s*0.58},{y + s*0.62} a{s*0.58},{s*0.5} 0 0 1 {s*1.16},0 Z" fill="#fff"/>'

def fellowships():
    rnd = random.Random(5)
    nodes = [(400, 225, 46, True)]
    for i in range(7):
        a = i / 7 * 2 * math.pi + .3
        nodes.append((400 + math.cos(a) * 205, 225 + math.sin(a) * 140, rnd.choice([26, 30, 34]), False))
    for i in range(6):
        a = i / 6 * 2 * math.pi
        nodes.append((400 + math.cos(a) * 330, 225 + math.sin(a) * 200, 16, False))
    g = []
    for i, (x, y, s, _) in enumerate(nodes[1:8], 1):
        g.append(f'<line x1="400" y1="225" x2="{x:.0f}" y2="{y:.0f}" stroke="#fff" stroke-width="2.5" opacity=".55"/>')
        j = 8 + (i % 6)
        g.append(f'<line x1="{x:.0f}" y1="{y:.0f}" x2="{nodes[j][0]:.0f}" y2="{nodes[j][1]:.0f}" stroke="#fff" stroke-width="1.5" opacity=".3" stroke-dasharray="4 5"/>')
    cols = ['#c2547f', '#8f6fd6', '#e08aa9', '#6a4bb0', '#b25c8a', '#9b7be0', '#d06a91']
    for k, (x, y, s, center) in enumerate(nodes):
        if center: g.append(person(x, y, s, '#4a2f8f', '#f6d47a'))
        else: g.append(person(round(x), round(y), s, cols[k % len(cols)]))
    # Medal on the centre person.
    g.append('<path d="M428,262 l-10,40 14,-8 10,14 4,-42 Z" fill="#e8b84a"/><path d="M452,262 l10,40 -14,-8 -10,14 -4,-42 Z" fill="#c9962b"/><circle cx="440" cy="262" r="16" fill="#f6d47a" stroke="#c9962b" stroke-width="3"/><path d="M440,253 l3,6 6.5,.8 -4.8,4.4 1.3,6.5 -6,-3.2 -6,3.2 1.3,-6.5 -4.8,-4.4 6.5,-.8 Z" fill="#c9962b"/>')
    return base('Fellowships', '#3e2a7a', '#c2547f', '#f2a7c9', '\n'.join(g), 3)

def career():
    g = []
    steps = 6; x0, y0 = 110, 410
    path = f'M{x0},{y0}'
    for i in range(steps):
        x = x0 + (i + 1) * 95; y = y0 - (i + 1) * 48
        path += f' L{x - 95},{y} L{x},{y}'
    g.append(f'<path d="{path} L{x},{y0} Z" fill="#fff" opacity=".12"/>')
    g.append(f'<path d="{path}" fill="none" stroke="#fff" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>')
    marks = [(1, 'PhD', '#c9a3e3'), (2, 'MIT', '#9db5ef'), (4, 'Promotion', '#f6d47a'), (6, 'Tenure', '#f6d47a')]
    for i, lab, col in marks:
        x = x0 + i * 95 - 47; y = y0 - i * 48
        g.append(f'<line x1="{x}" y1="{y}" x2="{x}" y2="{y-62}" stroke="#fff" stroke-width="3"/>')
        g.append(f'<path d="M{x},{y-62} l40,10 -40,10 Z" fill="{col}"/>')
        g.append(f'<text x="{x}" y="{y-72}" font-family="Helvetica,Arial,sans-serif" font-size="17" font-weight="700" fill="#fff">{lab}</text>')
    for sx, sy, r in [(640, 70, 12), (700, 120, 7), (585, 40, 6), (120, 80, 8)]:
        g.append(f'<path d="M{sx},{sy-r} L{sx+r*.3},{sy-r*.3} L{sx+r},{sy} L{sx+r*.3},{sy+r*.3} L{sx},{sy+r} L{sx-r*.3},{sy+r*.3} L{sx-r},{sy} L{sx-r*.3},{sy-r*.3} Z" fill="#fff"/>')
    return base('Career and promotion', '#4b2266', '#2d4f9e', '#d8b4f8', '\n'.join(g), 4)

def radar():
    rnd = random.Random(9)
    cx, cy = 400, 240
    g = [f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="#bff3ec" stroke-width="2" opacity="{.6 - r/600:.2f}"/>' for r in (60, 120, 180, 240)]
    g.append(f'<line x1="{cx-260}" y1="{cy}" x2="{cx+260}" y2="{cy}" stroke="#bff3ec" opacity=".35"/><line x1="{cx}" y1="{cy-240}" x2="{cx}" y2="{cy+240}" stroke="#bff3ec" opacity=".35"/>')
    g.append(f'<defs><linearGradient id="sw" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#7ff0dc" stop-opacity="0"/><stop offset="1" stop-color="#7ff0dc" stop-opacity=".75"/></linearGradient></defs>')
    a1, a2 = math.radians(-80), math.radians(-30)
    g.append(f'<path d="M{cx},{cy} L{cx+240*math.cos(a1):.0f},{cy+240*math.sin(a1):.0f} A240,240 0 0 1 {cx+240*math.cos(a2):.0f},{cy+240*math.sin(a2):.0f} Z" fill="url(#sw)"/>')
    g.append(f'<line x1="{cx}" y1="{cy}" x2="{cx+240*math.cos(a2):.0f}" y2="{cy+240*math.sin(a2):.0f}" stroke="#eafffb" stroke-width="3"/>')
    for k in range(14):
        a = rnd.uniform(0, 2 * math.pi); r = rnd.uniform(50, 225)
        x, y = cx + r * math.cos(a), cy + r * math.sin(a)
        hot = -80 <= math.degrees(math.atan2(y - cy, x - cx)) <= -30
        if k % 3 == 0:
            # A paper: page with lines.
            g.append(f'<g transform="translate({x-13:.0f},{y-16:.0f})"><path d="M0,0 h18 l8,8 v24 h-26 Z" fill="#fff" opacity="{1 if hot else .75}"/><path d="M18,0 v8 h8" fill="#bff3ec"/><path d="M5,14 h16 M5,19 h16 M5,24 h11" stroke="#2d4f9e" stroke-width="2"/></g>')
        else:
            g.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{7 if hot else 5}" fill="#eafffb" opacity="{1 if hot else .7}"/>')
            if hot: g.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="14" fill="none" stroke="#eafffb" opacity=".6"/>')
    g.append(f'<circle cx="{cx}" cy="{cy}" r="9" fill="#fff"/>')
    return base('Literature radar', '#16306e', '#1d8a86', '#7ff0dc', '\n'.join(g), 5)

def runway():
    g = []
    # Runway in perspective toward a horizon, years along the edge.
    hz = 150
    g.append(f'<path d="M370,{hz} L430,{hz} L700,450 L100,450 Z" fill="#2a2420" opacity=".55"/>')
    g.append(f'<path d="M370,{hz} L100,450 M430,{hz} L700,450" stroke="#fff" stroke-width="4"/>')
    for i in range(7):
        t0 = (i / 7) ** 1.6; t1 = ((i + .45) / 7) ** 1.6
        y0 = hz + (450 - hz) * t0; y1 = hz + (450 - hz) * t1
        w0 = 2 + 10 * t0; w1 = 2 + 10 * t1
        g.append(f'<path d="M{400-w0/2:.1f},{y0:.1f} L{400+w0/2:.1f},{y0:.1f} L{400+w1/2:.1f},{y1:.1f} L{400-w1/2:.1f},{y1:.1f} Z" fill="#f6d47a"/>')
    years = ['2027', '2028', '2029', '2030', '2031']
    for i, yr in enumerate(years):
        t = ((i + .6) / 6) ** 1.6; y = hz + (450 - hz) * t; xl = 370 - (270) * t
        g.append(f'<circle cx="{xl-14:.0f}" cy="{y:.0f}" r="{3+5*t:.1f}" fill="{"#ff8a7a" if i in (0, 1) else "#fff"}"/>')
        g.append(f'<text x="{xl-30:.0f}" y="{y+5:.0f}" text-anchor="end" font-family="Helvetica,Arial,sans-serif" font-size="{11+9*t:.0f}" font-weight="700" fill="#fff" opacity=".9">{yr}</text>')
    # Plane climbing out.
    g.append('<g transform="translate(560,120) rotate(-18)"><path d="M-70,0 C-40,-9 40,-9 70,-3 C78,-1 78,4 70,5 C40,10 -40,10 -70,6 Z" fill="#fff"/><path d="M-10,-2 L-40,-48 L-22,-48 L22,-2 Z" fill="#fff"/><path d="M-10,6 L-30,40 L-14,40 L20,6 Z" fill="#f1e6da"/><path d="M-62,-2 L-74,-26 L-62,-26 L-46,-2 Z" fill="#fff"/><circle cx="48" cy="-1" r="3" fill="#b3261e"/><circle cx="36" cy="-1" r="3" fill="#b3261e"/><circle cx="24" cy="-1" r="3" fill="#b3261e"/></g>')
    g.append('<path d="M470,180 C430,200 380,214 330,222" stroke="#fff" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round" opacity=".7" fill="none"/>')
    g.append('<circle cx="140" cy="90" r="34" fill="#f6d47a" opacity=".9"/>')
    return base('Funding runway', '#8a2b1f', '#c9962b', '#ffd59a', '\n'.join(g), 6)

def science():
    g = []
    # Hexagon molecule network and a flask.
    pts = []
    for (cx, cy) in [(250, 200), (340, 252), (250, 304), (430, 200), (520, 252)]:
        pts.append((cx, cy))
    hexes = [(250, 230), (355, 290), (460, 230), (565, 290)]
    for hx, hy in hexes:
        p = [(hx + 52 * math.cos(math.radians(60 * k + 30)), hy + 52 * math.sin(math.radians(60 * k + 30))) for k in range(6)]
        g.append('<path d="M' + ' L'.join(f'{x:.0f},{y:.0f}' for x, y in p) + ' Z" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round"/>')
        for x, y in p: g.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="9" fill="#fff"/>')
    for x, y, c in [(250, 178, '#f6d47a'), (565, 342, '#2d4f9e'), (460, 282, '#f6d47a'), (355, 238, '#2d4f9e')]:
        g.append(f'<circle cx="{x}" cy="{y}" r="13" fill="{c}" stroke="#fff" stroke-width="4"/>')
    # Flask.
    g.append('<g transform="translate(640,70)"><path d="M20,0 h40 v8 h-6 v52 l40,74 c6,12 -2,22 -14,22 h-80 c-12,0 -20,-10 -14,-22 l40,-74 v-52 h-6 Z" fill="#fff" opacity=".95"/><path d="M-4,112 l22,-42 h44 l22,42 c4,8 -1,14 -9,14 h-70 c-8,0 -13,-6 -9,-14 Z" fill="#f2a07a"/><circle cx="30" cy="100" r="6" fill="#fff"/><circle cx="52" cy="112" r="4" fill="#fff"/><circle cx="44" cy="88" r="3" fill="#fff"/></g>')
    for sx, sy, r in [(110, 80, 10), (180, 380, 7), (720, 380, 8)]:
        g.append(f'<path d="M{sx},{sy-r} L{sx+r*.3},{sy-r*.3} L{sx+r},{sy} L{sx+r*.3},{sy+r*.3} L{sx},{sy+r} L{sx-r*.3},{sy+r*.3} L{sx-r},{sy} L{sx-r*.3},{sy-r*.3} Z" fill="#fff"/>')
    return base('Claude Science starter sheet', '#9c3f1c', '#d0643b', '#ffd2a8', '\n'.join(g), 7)

def hero():
    # A lipid bilayer across the banner with receptor clusters (condensates) on it.
    rnd = random.Random(11)
    W2, H2 = 1600, 420
    g = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W2} {H2}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">',
         '<defs><radialGradient id="cl" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffffff" stop-opacity=".35"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>']
    y = 300
    for x in range(-10, W2 + 20, 16):
        wob = math.sin(x / 140) * 10
        for side, d in ((-1, 0), (1, 1)):
            hy = y + wob + side * 34
            g.append(f'<circle cx="{x}" cy="{hy:.0f}" r="7" fill="#fff" opacity=".22"/>')
            g.append(f'<path d="M{x-3},{hy - side*7:.0f} q-3,{-side*12} 0,{-side*24} M{x+3},{hy - side*7:.0f} q3,{-side*12} 0,{-side*24}" stroke="#fff" stroke-width="2" fill="none" opacity=".14"/>')
    for cx in (260, 640, 1010, 1390):
        g.append(f'<ellipse cx="{cx}" cy="{y-20}" rx="150" ry="110" fill="url(#cl)"/>')
        for k in range(rnd.choice([5, 6, 7])):
            x = cx + rnd.uniform(-90, 90); wob = math.sin(x / 140) * 10
            top = y + wob - 34
            g.append(f'<rect x="{x-5:.0f}" y="{top:.0f}" width="10" height="70" rx="5" fill="#fff" opacity=".35"/>')
            g.append(f'<path d="M{x:.0f},{top:.0f} C{x-24:.0f},{top-30:.0f} {x+24:.0f},{top-50:.0f} {x:.0f},{top-78:.0f}" stroke="#fff" stroke-width="4" fill="none" opacity=".35"/>')
            g.append(f'<circle cx="{x:.0f}" cy="{top-82:.0f}" r="{rnd.uniform(8, 13):.0f}" fill="#fff" opacity=".32"/>')
    g.append('</svg>')
    return '\n'.join(g)

for name, fn in [('grants', grants), ('fellowships', fellowships), ('career', career), ('radar', radar), ('runway', runway), ('science', science)]:
    (out / f'{name}.svg').write_text(fn())
(out / 'hero.svg').write_text(hero())
print('wrote', sorted(p.name for p in out.iterdir()))
