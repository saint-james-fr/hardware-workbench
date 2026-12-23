"""Measure the PLOTTED faceplate layers, not the drawing they came from: check_plot.py faceplate.kicad_pcb   (exit 1 on a problem)
Set KICAD_CLI if kicad-cli is not on the PATH. Screw holes are reported as "opening without copper"; anything else there is bare laminate."""
import os, re, shutil, subprocess, sys, tempfile
import cv2, numpy as np
from PIL import Image
from faceplate_kit import MIN, edt, opened, png, spots
CLI = os.environ.get('KICAD_CLI') or shutil.which('kicad-cli') or '/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli'
k = 40; T = tempfile.mkdtemp(); S = {}; M = {}; L = ('F.Cu', 'F.Mask', 'F.Silkscreen', 'Edge.Cuts')
run = [subprocess.Popen([CLI, 'pcb', 'export', 'svg', '--mode-single', '--layers', l, '--page-size-mode', '0', '--exclude-drawing-sheet', '--black-and-white', '--drill-shape-opt', '0', '-o', f'{T}/{l}.svg', sys.argv[1]], stdout=-3, stderr=-3) for l in L]
for r in run:
    if r.wait(): sys.exit('kicad-cli could not plot the board')
for l in L: s = open(f'{T}/{l}.svg').read(); S[l] = s[s.index('<svg'):]
v = [float(q) for q in re.findall(r'[ML](-?[\d.]+) (-?[\d.]+)', S['Edge.Cuts']) for q in q]; x, y = min(v[::2]) - 1, min(v[1::2]) - 1; view = (x, y, max(v[::2]) + 1 - x, max(v[1::2]) + 1 - y)
for l in L:
    png(re.sub(r'width="[\d.]+mm" height="[\d.]+mm" viewBox="[^"]+"', 'viewBox="%g %g %g %g"' % view, S[l], count=1), view, f'{T}/{l}.png', k)
    M[l] = np.array(Image.open(f'{T}/{l}.png').convert('L')) < 128
cu, mk, si, ed = (M[l] for l in L); bad = 0
def say(n, v, limit, ok): global bad; bad += not ok; print('ok  ' if ok else 'FAIL', n, v, f'(limit {limit})')
gap = lambda a, b: float(edt(~a, k)[b].min()) if a.any() and b.any() else 99
say('ink to opening, mm', round(gap(mk, si), 3), MIN['ink_gold'], gap(mk, si) >= MIN['ink_gold'] - 1.5 / k)
say('ink to board edge, mm', round(gap(ed, si), 2), .2, gap(ed, si) >= .2); say('copper to board edge, mm', round(gap(ed, cu), 2), .2, gap(ed, cu) >= .2)
for n, m, w in (('ink thinner than limit', si, MIN['ink']), ('metal thinner than limit', mk, MIN['gold']), ('mask web thinner than limit', ~mk, MIN['web'])):
    q = spots(m & ~opened(m, w - 1 / k, k), view, k); say(n + ', spots [mm2, [x, y]]', q[:5], w, not q)
print('opening without copper:', spots(cv2.erode((mk & ~cu).astype('uint8'), np.ones((3, 3))), view, k)); sys.exit(bool(bad))
