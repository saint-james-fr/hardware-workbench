"""Starter and self-check: example.py [out dir] [panel.json]. Copy it, replace the drawing, keep the last lines.
Writes concept-1.svg/png, concepts-true-size.pdf and art.json, and fails if the kit no longer catches a line that is too thin."""
import json, os, sys
from faceplate_kit import *
out = sys.argv[1] if len(sys.argv) > 1 else '.'; os.makedirs(out, exist_ok=True); F = 'Arial Bold.ttf'          # file name in a font folder, or a full path
f = sys.argv[2] if len(sys.argv) > 2 else out + '/panel.json'
if not os.path.exists(f):                                       # real work: panel_from_kicad.py writes this file; "parts" is added by hand
    json.dump(dict(box=[0, 0, 60, 80], outline=[[0, 0], [60, 0], [60, 80], [0, 80]], holes=[dict(x=30, y=45, r=3.6)] + [dict(x=x, y=y, r=1.6) for x in (5, 55) for y in (5, 75)], slots=[],
                   parts=[dict(kind='knob', x=30, y=45, d=22)] + [dict(kind='screw', x=x, y=y, d=5.5) for x in (5, 55) for y in (5, 75)]), open(f, 'w'))
P = Panel(f); C = (30, 45)
def c1():
    """A moon behind the knob: G crescent, S gauge, labels"""
    it = [('moon', circ(C, 25, 'G') + circ((33, 43), 23.4, 'B')), ('gauge', gauge(C, 0, 10, 5, r0=13)), ('sky', star(12, 16, 2) + star(48, 18, 1.4, 'G') + '<defs>' + hatch('h1', 1, .4, 45) + '</defs><rect x="12" y="74" width="36" height="3" fill="url(#h1)"/>')]
    return it + [label(str(v), *pol(C, 17, -135 + v * 27), 2.2, F) for v in (0, 5, 10)] + [label('Rate', 30, 62.3, 2.6, F)]
if __name__ == '__main__':
    it = c1(); s = sheet(P, svg_of(it)); open(out + '/concept-1.svg', 'w').write(s); png(s, P.view, out + '/concept-1.png')
    true_size_pdf(P, [('1. Moon', svg_of(it), 'black'), ('2. Moon, white board', svg_of(it), 'white')], out + '/concepts-true-size.pdf')
    check(P, it); export(P, it, out + '/art.json')
    assert check(P, [('bad', path('M20 25L40 25', 'S', .08))])['ink lines too thin'], 'check() missed a 0.08 mm line'
