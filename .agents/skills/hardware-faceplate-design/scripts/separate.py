"""Split a drawing into closed regions, so that each one can get its own material (ink, gold, bare mask, hatch).
  separate.py map   art.png map.png            numbers every region; prints area, colour and centre
  separate.py build art.png recipe.json out.json   recipe: {"material": [region numbers], ..., "dark": [[x0,y0,x1,y1], ...]}
art.png: dark lines on light fills, transparent or --line=light for white lines on black. "dark" boxes hold solid dark masses.
Paths come out in image pixels: fur, jacket, ... + dark, darkrim (inner contour of the dark masses), sil (filled silhouette), ink (the lines)."""
import json, sys
import numpy as np, potrace
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as nd
from skimage import measure
grow = lambda m, r: nd.distance_transform_edt(~m) <= r
shrink = lambda m, r: nd.distance_transform_edt(m) > r
def curves(m, turd=12, tol=.3):
    return potrace.Bitmap(~np.pad(m, 2)).trace(turdsize=turd, opttolerance=tol)   # potracer reads True as paper
def trace(m):
    o = []; p = lambda q: f'{q.x-2:.1f} {q.y-2:.1f}'
    for c in curves(m):
        o.append('M' + p(c.start_point))
        for s in c.segments: o.append(f'L{p(s.c)}L{p(s.end_point)}' if s.is_corner else f'C{p(s.c1)} {p(s.c2)} {p(s.end_point)}')
        o.append('Z')
    return ''.join(o)
def regions(f, light):
    a = np.array(Image.open(f).convert('RGBA')); op = a[..., 3] > 128; lum = a[..., :3].mean(-1)
    line = op & (lum > 140) if light else op & (lum <= 140)
    fill = ~line if light else op & ~line
    return a, line, measure.label(fill, connectivity=1)
if __name__ == '__main__':
    light = '--line=light' in sys.argv; av = [x for x in sys.argv[1:] if not x.startswith('--')]
    a, line, lab = regions(av[1], light); pr = [p for p in measure.regionprops(lab) if p.area > 250]
    if av[0] == 'map':
        pal = np.random.default_rng(3).integers(70, 255, (lab.max() + 1, 3)); pal[0] = 0; im = Image.fromarray(pal[lab].astype('uint8')); d = ImageDraw.Draw(im); F = ImageFont.load_default(max(14, a.shape[1] // 70))
        for p in pr:
            r, c = p.coords[len(p.coords) // 2]; d.text((c - 10, r - 12), str(p.label), fill='black', font=F, stroke_width=2, stroke_fill='white')
            print(p.label, int(p.area), np.median(a[p.coords[:, 0], p.coords[:, 1], :3], axis=0).astype(int).tolist(), [int(v) for v in p.centroid[::-1]])
        im.save(av[2])
    else:
        rec = json.load(open(av[2])); boxes = rec.pop('dark', []); out = {}; un = np.zeros(lab.shape, bool)
        for n, ids in rec.items(): m = np.isin(lab, ids); out[n] = trace(m); un |= m
        k = np.zeros_like(line)
        for x0, y0, x1, y1 in boxes: k[y0:y1, x0:x1] = 1
        dark = grow(shrink(line, 9), 12) & line & k; out['dark'] = trace(dark); out['darkrim'] = trace(dark & ~shrink(dark, 7))
        out['sil'] = trace(nd.binary_fill_holes(grow(un | dark, 9))); out['ink'] = trace(line); json.dump(out, open(av[3], 'w')); print({n: len(v) for n, v in out.items()})
