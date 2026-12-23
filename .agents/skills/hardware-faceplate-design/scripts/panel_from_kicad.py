"""Read the true outline and holes of a faceplate from its .kicad_pcb. Run with KiCad's own Python:
panel_from_kicad.py faceplate.kicad_pcb panel.json      (an existing panel.json keeps its hand-written "parts")"""
import json, os, sys, pcbnew
b = pcbnew.LoadBoard(sys.argv[1]); mm = lambda v: round(v / 1e6, 4)
ps = pcbnew.SHAPE_POLY_SET()
if not b.GetBoardPolygonOutlines(ps, False): sys.exit('Edge.Cuts is not a closed outline')
pts = lambda c: [[mm(c.CPoint(i).x), mm(c.CPoint(i).y)] for i in range(c.PointCount())]
out = max((ps.Outline(i) for i in range(ps.OutlineCount())), key=lambda c: abs(c.Area())); bb = out.BBox()
circles = [d for d in b.GetDrawings() if d.GetLayer() == pcbnew.Edge_Cuts and d.GetClass() == 'PCB_SHAPE' and d.GetShape() == pcbnew.SHAPE_T_CIRCLE]
holes = [dict(x=mm(d.GetCenter().x), y=mm(d.GetCenter().y), r=mm(d.GetRadius())) for d in circles]
for f in b.GetFootprints():
    for p in f.Pads():
        if p.GetDrillSize().x: holes.append(dict(x=mm(p.GetPosition().x), y=mm(p.GetPosition().y), r=mm(p.GetDrillSize().x / 2), ref=f.GetReference()))
slots = []                                                      # cutouts inside the outline that are not circles
for i in range(ps.OutlineCount()):
    for h in range(ps.HoleCount(i)):
        c = ps.Hole(i, h); m = c.BBox().Centre()
        if not any(abs(mm(m.x) - q['x']) < .05 and abs(mm(m.y) - q['y']) < .05 for q in holes): slots.append(pts(c))
old = json.load(open(sys.argv[2])) if os.path.exists(sys.argv[2]) else {}
d = dict(box=[mm(bb.GetLeft()), mm(bb.GetTop()), mm(bb.GetWidth()), mm(bb.GetHeight())], outline=pts(out), holes=holes, slots=slots, parts=old.get('parts', []))
json.dump(d, open(sys.argv[2], 'w')); print('box', d['box'], 'outline points', len(d['outline'])); [print('hole', h) for h in holes]; print('slots', len(slots))
sys.stdout.flush(); os._exit(0)                                 # KiCad's Python can crash while it shuts down
