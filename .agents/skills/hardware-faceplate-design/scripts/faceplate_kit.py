"""Draw faceplate artwork in millimetres on a real panel, render it, check it against the fab limits, and hand it to KiCad.

Colours are material tokens, written as fill="S": S ink (silkscreen), G bare metal (mask open over copper), T copper under the mask
(tone on tone), B plain mask, also used to knock shapes out of what lies below. A design is an ordered list, back to front, of
(group name, svg) and label(...) items. Groups become movable footprints in KiCad and labels become editable text."""
import html, json, math, os, subprocess, tempfile
import cv2, numpy as np, uharfbuzz as hb
from PIL import Image
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
Image.MAX_IMAGE_PIXELS = None
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
FONTS = ['/System/Library/Fonts/Supplemental/', os.path.expanduser('~/Library/Fonts/'), '/Library/Fonts/', os.path.expanduser('~/.fonts/'), '/usr/share/fonts/']
SKIN = {'black': ('#111214', '#f3f2ee', '#26282c'), 'white': ('#f1efe8', '#15161a', '#e3e0d6'), 'red': ('#a81420', '#f6f2ea', '#bb2a33'), 'blue': ('#12327c', '#f3f4f2', '#23479a'),
        'green': ('#0f4a2c', '#f3f4f2', '#1a6640'), 'purple': ('#3a1a5e', '#f3f0f4', '#51307a'), 'yellow': ('#d9a514', '#fbf8ee', '#e6b93a')}   # mask, ink, mask over copper
METAL = {'enig': ('#e9c878', '#cf9f45', '#e3bd68'), 'hasl': ('#e4e6e8', '#b4b8bc', '#d6d9dc')}
MIN = dict(ink=.15, gold=.15, ink_gold=.15, web=.15, text=1.0)   # mm. JLCPCB rigid capabilities, 2026-12: silk 0.15, text 1.0, silk to opening 0.15, black/white mask web 0.13

# ---- type ------------------------------------------------------------------------------------------------------------------
_f = {}
def font(n):
    if n not in _f:
        p = n if os.path.exists(n) else next(d + n for d in FONTS if os.path.exists(d + n)); t = TTFont(p); gs = t.getGlyphSet(); b = BoundsPen(gs); gs[t.getBestCmap()[ord('H')]].draw(b)
        _f[n] = (gs, hb.Font(hb.Face(hb.Blob.from_file_path(p))), b.bounds[3], t.getGlyphOrder(), t['name'].getBestFamilyName())
    return _f[n]
def shape(s, n, ls=0):
    gs, hf, cap, go, _ = font(n); b = hb.Buffer(); b.add_str(s); b.guess_segment_properties(); hb.shape(hf, b, {'kern': True, 'liga': True}); x = 0; o = []
    for i, p in zip(b.glyph_infos, b.glyph_positions): o.append((go[i.codepoint], x + p.x_offset, p.x_advance)); x += p.x_advance + ls * cap
    return o, x - ls * cap, cap, gs
def text(s, x, y, h, n, fill='S', a='m', ls=0, rot=0, extra=''):
    """Outlined text. h = capital height in mm, y = middle of the capitals, a = l / m / r"""
    g, w, cap, gs = shape(s, n, ls); k = h / cap; pen = SVGPathPen(gs, lambda v: f'{v:.3f}'); x0 = {'l': 0, 'm': -w * k / 2, 'r': -w * k}[a]
    for q, px, _ in g: gs[q].draw(TransformPen(pen, (k, 0, 0, -k, x0 + px * k, h / 2)))
    return f'<path fill="{fill}" transform="translate({x} {y}) rotate({rot})" d="{pen.getCommands()}" {extra}/>'
def label(s, x, y, h, n, a='m', rot=0):
    """Ink text that stays editable in KiCad (metal lettering: text(..., fill='G') inside a group). Returns (spec, svg); KiCad's text is fitted to the outline box."""
    fill = 'S'
    g, w, cap, gs = shape(s, n); k = h / cap; bp = BoundsPen(gs); x0 = {'l': 0, 'm': -w * k / 2, 'r': -w * k}[a]
    for q, px, _ in g: gs[q].draw(TransformPen(bp, (k, 0, 0, -k, x0 + px * k, h / 2)))
    l, t, r, b = bp.bounds
    return dict(text=s, x=x, y=y, cap=h, font=font(n)[4], rot=rot, box=[round(v, 4) for v in (l, t, r, b)]), text(s, x, y, h, n, fill, a, 0, rot)
def arctext(s, c, r, deg, h, n, fill='S', ls=0, inside=False):
    """Text on a circle, centred on deg (0 = up, clockwise); inside = reads along the bottom"""
    g, w, cap, gs = shape(s, n, ls); k = h / cap; o = ''
    for q, px, adv in g:
        d = (px + adv / 2 - w / 2) * k / r * 57.2958 * (-1 if inside else 1); pen = SVGPathPen(gs, lambda v: f'{v:.3f}')
        gs[q].draw(TransformPen(pen, (k, 0, 0, -k, -adv * k / 2, h / 2))); o += f'<path fill="{fill}" transform="translate({c[0]} {c[1]}) rotate({deg+d+(180 if inside else 0)}) translate(0 {r if inside else -r})" d="{pen.getCommands()}"/>'
    return o

# ---- shapes ----------------------------------------------------------------------------------------------------------------
pol = lambda c, r, d: (c[0] + r * math.sin(math.radians(d)), c[1] - r * math.cos(math.radians(d)))                # 0 = up, clockwise
circ = lambda c, r, f='none', st='none', w=0, x='': f'<circle cx="{c[0]}" cy="{c[1]}" r="{r}" fill="{f}" stroke="{st}" stroke-width="{w}" {x}/>'
line = lambda a, b, st='S', w=.3: f'<path d="M{a[0]:.3f} {a[1]:.3f}L{b[0]:.3f} {b[1]:.3f}" stroke="{st}" stroke-width="{w}" fill="none" stroke-linecap="round"/>'
path = lambda d, st='S', w=.3, f='none', x='': f'<path d="{d}" stroke="{st}" stroke-width="{w}" fill="{f}" stroke-linecap="round" stroke-linejoin="round" {x}/>'
def arc(c, r, a, b, st='S', w=.5): p, q = pol(c, r, a), pol(c, r, b); return path(f'M{p[0]:.3f} {p[1]:.3f}A{r} {r} 0 {int(abs(b-a)>180)} 1 {q[0]:.3f} {q[1]:.3f}', st, w)
def star(x, y, r, f='S', k=.16): return f'<path fill="{f}" d="M{x} {y-r*1.35}Q{x+r*k} {y-r*k} {x+r} {y}Q{x+r*k} {y+r*k} {x} {y+r*1.35}Q{x-r*k} {y+r*k} {x-r} {y}Q{x-r*k} {y-r*k} {x} {y-r*1.35}Z"/>'
def hatch(i, w, t, r, f='S'): return f'<pattern id="{i}" width="{w}" height="{w}" patternUnits="userSpaceOnUse" patternTransform="rotate({r})"><rect width="{t}" height="{w}" fill="{f}"/></pattern>'   # inside <defs>; use as fill="url(#i)"
def art(paths, tr, mats): return f'<g transform="{tr}">' + ''.join(f'<path d="{paths[n]}" fill="{f}" fill-rule="evenodd" {x[0] if x else ""}/>' for n, f, *x in mats) + '</g>'   # paths: json of separate.py; mats: (region, token[, extra])
def gauge(c, lo, hi, major, r0=15.6, tick=(1.3, 2.2), a0=-135, a1=135, st='S', w=.4, ring=True):
    """Ring and one tick per unit. Put the numbers yourself with label(str(v), *pol(c, r, a0 + (v - lo) * (a1 - a0) / (hi - lo)), ...)"""
    o = arc(c, r0, a0, a1, st, w) if ring else ''
    for v in range(lo, hi + 1): d = a0 + (v - lo) * (a1 - a0) / (hi - lo); big = (v - lo) % major == 0; o += line(pol(c, r0, d), pol(c, r0 + tick[big], d), st, .6 if big else .3)
    return o

# ---- panel and picture -----------------------------------------------------------------------------------------------------
class Panel:
    """panel.json from panel_from_kicad.py. "parts" is written by hand: {"kind": "knob"|"led"|"screw", x, y, d} on top,
    {"kind": "rect", x, y, w, h, fill} below the panel (sockets seen through a notch, jack noses past the edge)."""
    def __init__(s, f):
        d = json.load(open(f)); s.__dict__.update(d); P = lambda q: 'M' + 'L'.join(f'{x} {y}' for x, y in q) + 'Z'
        s.path = P(s.outline); s.cut = ''.join(P(q) for q in s.slots); x, y, w, h = s.box; s.view = (x - 6, y - 5, w + 12, h + 10); s.screws = [p for p in s.parts if p['kind'] == 'screw']
    def cutouts(s, grow=0): return ''.join(circ((h['x'], h['y']), h['r'] + grow, 'black') for h in s.holes) + f'<path d="{s.cut}" fill="black" stroke="black" stroke-width="{grow*2}"/>'
    def keepout(s): return s.cutouts(.4) + ''.join(circ((p['x'], p['y']), p['d'] / 2 + .7, 'black') for p in s.screws)          # no art under screw heads
def svg_of(items): return ''.join(i[1] for i in items)
def sheet(p, body, skin='black', metal='enig', hw=True, uid=''):
    """The panel as it will look. hw=False leaves out knobs, screws and sockets."""
    b, s, t = SKIN[skin]; g = METAL[metal]; x, y, w, h = p.view; o = body
    for k, v in (('S', s), ('B', b), ('T', t), ('G', f'url(#gold{uid})')): o = o.replace(f'"{k}"', f'"{v}"')
    d = f'''<defs><linearGradient id="gold{uid}" gradientUnits="userSpaceOnUse" x1="{p.box[0]}" y1="{p.box[1]}" x2="{p.box[0]+p.box[2]}" y2="{p.box[1]+p.box[3]}"><stop offset="0" stop-color="{g[0]}"/><stop offset=".5" stop-color="{g[1]}"/><stop offset="1" stop-color="{g[2]}"/></linearGradient>
<mask id="cut{uid}"><path d="{p.path}" fill="white"/>{p.cutouts()}</mask><mask id="ink{uid}"><path d="{p.path}" fill="white" stroke="black" stroke-width=".6"/>{p.keepout()}</mask>
<linearGradient id="kn{uid}" x2="1" y2="1"><stop offset="0" stop-color="#3c3d41"/><stop offset="1" stop-color="#17181a"/></linearGradient><linearGradient id="st{uid}" x2="1" y2="1"><stop offset="0" stop-color="#e8e9ea"/><stop offset="1" stop-color="#8b8d90"/></linearGradient>
<filter id="sh{uid}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.6"/></filter></defs>'''
    under = over = ''
    for q in p.parts if hw else []:
        c = (q.get('x'), q.get('y')); r = q.get('d', 0) / 2
        if q['kind'] == 'rect': under += f'<rect x="{q["x"]}" y="{q["y"]}" width="{q["w"]}" height="{q["h"]}" rx="{q.get("rx", .5)}" fill="{"url(#st"+uid+")" if q["fill"]=="steel" else q["fill"]}"/>'
        if q['kind'] == 'screw': over += circ(c, r, f'url(#st{uid})') + circ(c, r * .45, '#3a3b3d')
        if q['kind'] == 'led': over += circ(c, r, q.get('color', '#58e07a')) + circ(c, r * .6, 'white', x='opacity=".7"')
        if q['kind'] == 'knob': over += circ((c[0] + .7, c[1] + 1.3), r + .2, 'black', x=f'opacity=".42" filter="url(#sh{uid})"') + circ(c, r, '#1b1c1e') + circ(c, r * .9, f'url(#kn{uid})') + line(pol(c, r * .25, 27), pol(c, r * .87, 27), '#f4f3ef', 1)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}mm" height="{h}mm" viewBox="{x} {y} {w} {h}">{d}<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#cfd1d3"/><path d="{p.path}" transform="translate(.8 1.6)" fill="black" opacity=".35" filter="url(#sh{uid})"/>{under}'
            f'<g mask="url(#cut{uid})"><path d="{p.path}" fill="{b}"/></g><g mask="url(#ink{uid})">{o}</g>{over}</svg>')
def chrome(page, *args):
    with tempfile.TemporaryDirectory() as t:
        f = t + '/p.html'; open(f, 'w').write(page)
        subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', f'--user-data-dir={t}/u', *args, 'file://' + f], capture_output=True, timeout=120)
def png(svg, view, out, k=14):
    """k = pixels per mm"""
    W, H = round(view[2] * k), round(view[3] * k); chrome(f'<body style="margin:0">{svg.replace("<svg ", f"<svg style=width:{W}px;height:{H}px;display:block ", 1)}', f'--window-size={W},{H}', f'--screenshot={out}')
    if not os.path.exists(out): raise SystemExit('Chrome wrote no picture; set CHROME to its path')
def true_size_pdf(p, designs, out):
    """designs: [(title, body svg, skin)], one A4 page each, printed at 100 %"""
    q = '<style>@page{size:A4;margin:0}body{margin:0}div{height:296mm;padding:20mm 0 0 15mm;box-sizing:border-box;break-after:page;font:4mm Helvetica}</style>'
    for i, (t, b, skin) in enumerate(designs): q += f'<div>{html.escape(t)}. Print at 100 %. The panel is {p.box[2]:g} x {p.box[3]:g} mm.<br><br>{sheet(p, uids(b, i), skin, hw=False, uid=str(i))}</div>'
    chrome(q, '--no-pdf-header-footer', f'--print-to-pdf={out}')
def uids(b, i):                                                 # hatch ids must differ when several designs share a page
    import re
    for n in set(re.findall(r'<pattern id="([^"]+)"', b)): b = b.replace(f'id="{n}"', f'id="{n}_{i}"').replace(f'url(#{n})', f'url(#{n}_{i})')
    return b

# ---- fab side --------------------------------------------------------------------------------------------------------------
def masks(p, items, k=40):
    """Exact ink / metal / tone masks per group, holes and edges already cleared. Group 0 is the labels"""
    gs = [n for n, b in items if isinstance(n, str)]; o = ''; tok = {}
    for i, (n, b) in enumerate(items):
        lab = not isinstance(n, str); j = 0 if lab else gs.index(n) + 1
        for t, c in (('S', (255, j, 0)), ('G', (0, 255, j)), ('T', (j, 0, 255)), ('B', (0, 0, 0))): b = b.replace(f'"{t}"', '"#%02x%02x%02x"' % c); tok[(t, j)] = c
        o += b
    x, y, w, h = p.view; f = tempfile.mktemp(suffix='.png'); draw = lambda q: (png(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {w} {h}" shape-rendering="crispEdges">{q}</svg>', p.view, f, k), np.array(Image.open(f).convert('RGB')).astype(int), os.remove(f))[1]
    a = draw(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#000"/>{o}'); free = draw(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#000"/><path d="{p.path}" fill="#fff" stroke="#000" stroke-width=".6"/>{p.keepout()}')[..., 0] > 128
    r, g, b = a[..., 0], a[..., 1], a[..., 2]; M = {'S': (r > 128) & (g < 100) & (b < 100), 'G': (g > 128) & (r < 100), 'T': (b > 128) & (r < 100) & (g < 100)}; own = {'S': g, 'G': b, 'T': r}
    return {t: m & free for t, m in M.items()}, own, gs, k
def edt(m, k): return cv2.distanceTransform(m.astype('uint8'), cv2.DIST_L2, 5) / k          # mm to the nearest pixel outside m
def opened(m, w, k): return m & (edt(~(edt(m, k) >= w / 2 - .5 / k), k) <= w / 2 + .5 / k)     # keeps only what a disc of diameter w can paint
def spots(m, view, k, least=.03):
    n, _, st, c = cv2.connectedComponentsWithStats(m.astype('uint8'))
    return sorted(((round(st[i, 4] / k / k, 3), [round(c[i, 0] / k + view[0], 1), round(c[i, 1] / k + view[1], 1)]) for i in range(1, n) if st[i, 4] / k / k >= least), reverse=True)
def check(p, items, k=40, m=None):
    """Prints what the fab cannot make: [(area mm2, [x, y] mm)]. Labels are included as drawn."""
    M = m or masks(p, items, k)[0]; S, G = M['S'], M['G']; near = (edt(~G, k) < MIN['ink_gold'] - 1 / k) & S if G.any() else S & False; web = ~G & ~opened(~G, MIN['web'], k)
    res = {'ink lines too thin': spots(S & ~opened(S, MIN['ink'], k), p.view, k), 'metal too thin': spots(G & ~opened(G, MIN['gold'], k), p.view, k), 'ink too close to metal': spots(near, p.view, k), 'mask web too thin': spots(web, p.view, k),
           'text too small': [(n['text'], n['cap']) for n, _ in items if not isinstance(n, str) and n['cap'] < MIN['text']]}
    for n, v in res.items(): print(f'{n}: {len(v)}', v[:5])
    return res
def export(p, items, out, k=40):
    """Cleaned polygons per group plus label specs -> art.json for art_to_kicad.py. Anything below the limits is trimmed off here."""
    from shapely.geometry import Polygon
    from shapely.geometry.polygon import orient
    from separate import curves
    M, own, gs, k = masks(p, items, k); Mt = {t: v.copy() for t, v in M.items()}; at = {t: np.rint(own[t]).astype(int) for t in own}; ids = {}
    for t in M:                                                 # remember the group of every pixel, text (0) goes out as text
        ids[t] = np.where(M[t], at[t], -1); M[t] = M[t] & (ids[t] > 0)
    G = opened(M['G'], MIN['gold'], k); web = ~G & ~opened(~G, MIN['web'], k); G = opened(G & ~(edt(~web, k) <= .05) if web.any() else G, MIN['gold'], k)
    S = opened(M['S'] & (edt(~G, k) >= MIN['ink_gold'] + .01) if G.any() else M['S'], MIN['ink'], k); T = opened(M['T'] & ~G, .2, k)
    def polys(m):                                               # one connected shape at a time: potracer is slow on large bitmaps
        n, lb, st, _ = cv2.connectedComponentsWithStats(m.astype('uint8'), connectivity=8); return [q for i in range(1, n) if st[i, 4] > .015 * k * k for x, y, w, h in [st[i, :4]] for q in shape_of(lb[y:y+h, x:x+w] == i, x, y)]
    def shape_of(m, ox, oy):
        z = Polygon()
        for c in curves(m, turd=int((.12 * k) ** 2), tol=.2):
            pt = [(c.start_point.x, c.start_point.y)]
            for s in c.segments:
                a = pt[-1]; e = (s.end_point.x, s.end_point.y)
                if s.is_corner: pt += [(s.c.x, s.c.y), e]
                else:
                    n = max(2, min(10, int(math.dist(a, e) / k / .12) + 2)); u = [i / n for i in range(1, n + 1)]
                    pt += [tuple((1-v)**3*a[i] + 3*(1-v)**2*v*(s.c1.x, s.c1.y)[i] + 3*(1-v)*v*v*(s.c2.x, s.c2.y)[i] + v**3*e[i] for i in (0, 1)) for v in u]
            z = z.symmetric_difference(Polygon(pt).buffer(0))
        q = lambda r: [[round((x - 2 + ox) / k + p.view[0], 4), round((y - 2 + oy) / k + p.view[1], 4)] for x, y in r.coords[:-1]]; z = z.simplify(.004 * k)
        return [[q(orient(g).exterior)] + [q(i) for i in orient(g).interiors] for g in (getattr(z, 'geoms', [z])) if g.area / k / k > .015]
    art = []
    for j, n in enumerate(gs, 1):
        q = {t: polys(m & (ids[t] == j)) for t, m in (('S', S), ('G', G), ('T', T))}; q['C'] = polys(edt(~(G & (ids['G'] == j)), k) <= .15) if q['G'] else []   # copper runs 0.15 under the mask edge
        if any(q.values()): art.append(dict(name=n, **q))
    json.dump(dict(art=art, labels=[n for n, _ in items if not isinstance(n, str)]), open(out, 'w')); print('art', {a['name']: {t: len(a[t]) for t in 'SGTC'} for a in art})
    return M
