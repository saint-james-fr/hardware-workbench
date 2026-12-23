"""Put art.json (faceplate_kit.export) on a faceplate board. Run with KiCad's own Python:
art_to_kicad.py faceplate.kicad_pcb art.json [mask colour, default Black] [finish, default ENIG]
Replaces every drawing on the front silkscreen and all earlier ART footprints. Outline, holes and fab notes stay as they are.
Each group is one movable footprint: ink on F.SilkS, metal on F.Cu + F.Mask, tone on F.Cu only. Labels are KiCad text in their real font."""
import json, os, re, sys, tempfile, uuid, pcbnew
f, art = sys.argv[1], json.load(open(sys.argv[2])); colour, finish = (sys.argv[3:] + ['Black', 'ENIG'][len(sys.argv) - 3:])[:2]
b = pcbnew.LoadBoard(f); V = lambda x, y: pcbnew.VECTOR2I_MM(float(x), float(y)); mm = pcbnew.FromMM
for d in list(b.GetDrawings()):
    if d.GetLayer() in (pcbnew.F_SilkS, pcbnew.F_Cu, pcbnew.F_Mask): b.Delete(d)
for q in list(b.GetFootprints()):
    if q.GetFPIDAsString().startswith('ART'): b.Delete(q)
for a in art['art']:
    pts = [p for t in 'SGTC' for q in a[t] for p in q[0]]; cx = round((min(p[0] for p in pts) + max(p[0] for p in pts)) / 2, 2); cy = round((min(p[1] for p in pts) + max(p[1] for p in pts)) / 2, 2)
    fp = pcbnew.FOOTPRINT(b); fp.SetFPIDAsString('ART_' + a['name'].upper()); fp.SetReference('G***'); fp.SetValue(a['name']); fp.Reference().SetVisible(False); fp.Value().SetVisible(False)
    fp.SetAttributes(pcbnew.FP_BOARD_ONLY | pcbnew.FP_EXCLUDE_FROM_POS_FILES | pcbnew.FP_EXCLUDE_FROM_BOM); fp.SetPosition(V(cx, cy)); b.Add(fp)
    for t, layer in (('C', pcbnew.F_Cu), ('T', pcbnew.F_Cu), ('G', pcbnew.F_Mask), ('S', pcbnew.F_SilkS)):
        for rings in a[t]:
            ps = pcbnew.SHAPE_POLY_SET()
            for i, r in enumerate(rings):
                c = pcbnew.SHAPE_LINE_CHAIN(); [c.Append(V(*p)) for p in r]; c.SetClosed(True); ps.AddOutline(c) if i == 0 else ps.AddHole(c, 0)
            ps.Fracture(); s = pcbnew.PCB_SHAPE(fp, pcbnew.SHAPE_T_POLY); s.SetPolyShape(ps); s.SetFilled(True); s.SetWidth(0); s.SetLayer(layer); fp.Add(s)
tmp = tempfile.mkdtemp() + '/face.kicad_pcb'; pcbnew.SaveBoard(tmp, b, True); s = open(tmp).read().rstrip(); assert s.endswith(')')      # the API cannot set a font: write the text, load it again
for i, l in enumerate(art['labels']):
    s = s[:-1] + f'''	(gr_text {json.dumps(l['text'], ensure_ascii=False)} (at {i} 0) (layer "F.SilkS") (uuid "{uuid.uuid4()}")
		(effects (font (face {json.dumps(l['font'])}) (size {l['cap']} {l['cap']}) (thickness 0.15))))
)'''
open(tmp, 'w').write(s); b = pcbnew.LoadBoard(tmp); new = [d for d in b.GetDrawings() if d.GetClass() == 'PCB_TEXT' and d.GetLayer() == pcbnew.F_SilkS]
new.sort(key=lambda d: d.GetPosition().x); assert [d.GetText() for d in new] == [l['text'] for l in art['labels']]
def box(t):
    ps = pcbnew.SHAPE_POLY_SET(); t.TransformTextToPolySet(ps, 0, mm(.002), pcbnew.ERROR_INSIDE); q = ps.BBox(); return [v / 1e6 for v in (q.GetLeft(), q.GetTop(), q.GetRight(), q.GetBottom())]
bad = 0
for l, t in zip(art['labels'], new):                             # size and place the text so that its outline equals the drawn one
    t.SetPosition(V(0, 0)); w = l['box'][2] - l['box'][0]; q = box(t); s = round(l['cap'] * w / (q[2] - q[0]), 3); t.SetTextSize(V(s, s)); q = box(t); t.SetPosition(V(l['x'] + l['box'][0] - q[0], l['y'] + l['box'][1] - q[1]))
    q = box(t); e = max(abs(q[i] - l['box'][i] - (l['x'], l['y'])[i % 2]) for i in range(4)); bad += e > .1
    if l['rot']: t.Rotate(V(l['x'], l['y']), pcbnew.EDA_ANGLE(-l['rot'], pcbnew.DEGREES_T))
    print('label', repr(l['text']), 'size', s, 'off by %.3f mm' % e, '' if e <= .1 else '<-- wrong font or shaping?')
pcbnew.SaveBoard(f, b, True)                                     # True: leave the .kicad_pro with the design rules alone
s = open(f).read()                                              # colour and finish live in the stackup, which the API does not write
if '(stackup' not in s:
    s = s.replace('(setup\n', f'''(setup
		(stackup
			(layer "F.SilkS" (type "Top Silk Screen") (color "White"))
			(layer "F.Mask" (type "Top Solder Mask") (color "{colour}") (thickness 0.01))
			(layer "F.Cu" (type "copper") (thickness 0.035))
			(layer "dielectric 1" (type "core") (thickness 1.51) (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02))
			(layer "B.Cu" (type "copper") (thickness 0.035))
			(layer "B.Mask" (type "Bottom Solder Mask") (color "{colour}") (thickness 0.01))
			(layer "B.SilkS" (type "Bottom Silk Screen") (color "White"))
			(copper_finish "{finish}")
			(dielectric_constraints no)
		)
''', 1)
else: s = re.sub(r'\(copper_finish "[^"]*"\)', f'(copper_finish "{finish}")', s)
open(f, 'w').write(s); print('saved', f, '| labels off:', bad); sys.stdout.flush(); os._exit(1 if bad else 0)
