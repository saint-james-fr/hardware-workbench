"""Geometry engine of the enclosure adapter (build123d). Called by src/harness/enclosure.ts, not by hand.

stdin: one JSON job. stdout: one JSON report. `build` makes the parts and exports them; then, like `check`, the
report comes from the exported files read back from disk, never from the model in memory.
Frame: millimetres, x right, y up (KiCad y negated), z = 0 at the underside of the main board.
"""

import contextlib
import importlib.util
import json
import math
import struct
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from build123d import (
    Axis,
    Box,
    Cylinder,
    Face,
    Kind,
    Mesher,
    Plane,
    Pos,
    Rot,
    Vector,
    chamfer,
    export_step,
    export_stl,
    extrude,
    fillet,
    import_step,
    offset,
)

VOLUME_EPS = 0.01  # mm3: below this an overlap is boolean noise
BED_EPS = 0.05
ROW_GAP = 20  # mm: connectors of one type closer than this are a row


def box(x0, y0, z0, x1, y1, z1):
    return Pos((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2) * Box(x1 - x0, y1 - y0, z1 - z0)


def rod(start, end, d):
    """Cylinder between two points."""
    a, b = Vector(*start), Vector(*end)
    return Plane(origin=(a + b) / 2, z_dir=(b - a)).location * Cylinder(d / 2, (b - a).length)


def bounds(shape):
    b = shape.bounding_box()
    return (*b.min, *b.max)


def overlap(a, b):
    if any(bounds(a)[i] > bounds(b)[i + 3] or bounds(b)[i] > bounds(a)[i + 3] for i in range(3)):
        return 0.0
    common = a.intersect(b)
    if common is None:
        return 0.0
    solids = common.solids() if hasattr(common, "solids") else [s for c in common for s in c.solids()]
    return sum(s.volume for s in solids)


def outline(shape, z0, z1, grow=0.0):
    """The outer edge of a board (no holes) as a slab from z0 to z1."""
    face = max(shape.faces().filter_by(Axis.Z), key=lambda f: f.area)
    flat = Face(face.outer_wire())
    if grow:
        flat = offset(flat, grow, kind=Kind.ARC)
    flat = flat.moved(Pos(0, 0, z0 - flat.center().Z))
    return extrude(flat, z1 - z0, dir=(0, 0, 1))


class Scene:
    """Everything that is not printed: boards, components, plugs."""

    def __init__(self, job):
        self.seat = job["seat_z"]
        step = import_step(job["board_step"])
        children = [(c.label or "", c) for c in step.children] or [("board_PCB", step)]
        self.pcb = next((c for n, c in children if n.endswith("_PCB")), None) or max(
            (c for _, c in children), key=lambda c: c.bounding_box().size.X * c.bounding_box().size.Y
        )
        self.components = [(n, c) for n, c in children if c is not self.pcb]
        self.models = Counter(n for n, _ in self.components)
        for lift in job["lifts"]:
            near = [
                (abs(c.bounding_box().center().X - lift["x"]) + abs(c.bounding_box().center().Y - lift["y"]), i)
                for i, (n, c) in enumerate(self.components)
                if n == lift["model"]
            ]
            if not near:
                raise ValueError(f"lift {lift['ref']}: no 3D model {lift['model']} in the board STEP")
            index = min(near)[1]
            self.components[index] = (lift["ref"], self.components[index][1].moved(Pos(0, 0, lift["mm"])))
        for env in job["envelopes"]:
            place = Pos(env["x"], env["y"], self.seat) * Rot(0, 0, env["rotation"])
            for solid in env["solids"]:
                if "box" in solid:
                    x0, y0, z0, x1, y1, z1 = solid["box"]
                    shape = box(x0, -y1, z0, x1, -y0, z1)
                else:
                    (ax, ay, az), (bx, by, bz) = solid["from"], solid["to"]
                    shape = rod((ax, -ay, az), (bx, -by, bz), solid["d"])
                self.components.append((env["ref"], place * shape))
        self.plugs = []
        for plug in job["plugs"]:
            x, y, z = plug["x"], plug["y"], self.seat + plug["axis_mm"]
            dx, dy, length = plug["dx"], plug["dy"], plug["length_mm"]
            if "d" in plug:
                shape = rod((x, y, z), (x + dx * length, y + dy * length, z), plug["d"])
            else:
                w, h = plug["w"] / 2, plug["h"] / 2
                ex, ey = x + dx * length, y + dy * length
                shape = box(
                    min(x, ex) - abs(dy) * w, min(y, ey) - abs(dx) * w, z - h,
                    max(x, ex) + abs(dy) * w, max(y, ey) + abs(dx) * w, z + h,
                )  # fmt: skip
            self.plugs.append((plug["ref"], shape))
        self.face, self.face_top = None, None
        if job["faceplate_step"]:
            face = import_step(job["faceplate_step"])
            self.face = face.moved(Pos(0, 0, job["faceplate_z"] - face.bounding_box().min.Z))
            self.face_top = self.face.bounding_box().max.Z
        self.top = max([self.face_top or 0, self.seat] + [c.bounding_box().max.Z for _, c in self.components])


def merged(openings, pillar):
    """Join (low, high, bottom, connector type) openings: a row of one type stays open, and no thin pillars."""
    out = []
    for lo, hi, z, kind in sorted(openings, key=lambda o: o[:3]):
        between = lo - out[-1][1] if out else math.inf
        if between < pillar or (between < ROW_GAP and kind and kind == out[-1][3]):
            out[-1] = (out[-1][0], max(hi, out[-1][1]), min(z, out[-1][2]), kind or out[-1][3])
        else:
            out.append((lo, hi, z, kind))
    return out


def tray(p, scene, job):
    """Open-topped tray under the main board; the faceplate is its lid. Walls open where a connector needs it."""
    wall, floor, gap, post = p["wall_mm"], p["floor_mm"], p["gap_mm"], p["post_height_mm"]
    x0, y0, _, x1, y1, _ = bounds(scene.pcb)
    if scene.face:
        fx0, fy0, _, fx1, fy1, _ = bounds(scene.face)
        x0, y0, x1, y1 = min(x0, fx0), min(y0, fy0), max(x1, fx1), max(y1, fy1)
    top = scene.face_top if p["wall_top_mm"] is None else scene.seat + p["wall_top_mm"]
    if top is None:
        raise ValueError("wall_top_mm is required when the variant has no faceplate")
    z0, o = -post - floor, gap + wall
    part = box(x0 - o, y0 - o, z0, x1 + o, y1 + o, top)
    part = fillet(part.edges().filter_by(Axis.Z), o)
    part = chamfer(part.faces().sort_by(Axis.Z)[0].edges(), 0.6)  # hides the squashed first layer
    part -= box(x0 - gap, y0 - gap, -post, x1 + gap, y1 + gap, top + 1)
    screw = p["screw"]
    material = screw["length_mm"] - screw["engagement_mm"] - scene.seat
    if material <= 0 or material > post + floor:
        raise ValueError(f"screw {screw['length_mm']} mm leaves {material:.2f} mm for the post")
    for x, y, _ in job["holes"]:
        part += Pos(x, y, -post / 2) * Cylinder(p["post_d_mm"] / 2, post)
    for x, y, _ in job["holes"]:
        part -= rod((x, y, z0 - 1), (x, y, 1), screw["d_mm"] + 0.4)
        part -= rod((x, y, z0 - 1), (x, y, -material), screw["head_d_mm"] + 0.8)
    c = p["opening_gap_mm"]
    kinds = {plug["ref"]: plug["kind"] for plug in job["plugs"]}
    for axis, sign, limit in ((0, 1, x1), (0, -1, -x0), (1, 1, y1), (1, -1, -y0)):
        other, spans = 1 - axis, []
        band = box(
            *((limit * sign, y0, z0) if axis == 0 and sign > 0 else (x0 - o - 1, y0, z0) if axis == 0 else (x0, limit * sign, z0) if sign > 0 else (x0, y0 - o - 1, z0)),
            *((x1 + o + 1, y1, top + 99) if axis == 0 and sign > 0 else (limit * -1, y1, top + 99) if axis == 0 else (x1, y1 + o + 1, top + 99) if sign > 0 else (x1, limit * -1, top + 99)),
        )  # fmt: skip
        for name, solid in scene.components + scene.plugs:
            b, w = bounds(solid), bounds(band)
            if b[axis] >= w[axis + 3] - 1e-6 or b[axis + 3] <= w[axis] + 1e-6:
                continue
            reach = b[axis + 3] - limit if sign > 0 else -limit - b[axis]
            near = b[axis] - limit if sign > 0 else -limit - b[axis + 3]
            if reach > gap - c and near < o + c and b[5] > z0:
                spans.append((b[other] - c, b[other + 3] + c, b[2] - c, kinds.get(name)))
        for lo, hi, z, _ in merged(spans, p["min_pillar_mm"]):
            cut = (limit - 1e-3, limit + o + 1) if sign > 0 else (-limit - o - 1, -limit + 1e-3)
            z = max(z, -post)
            part -= box(cut[0], lo, z, cut[1], hi, top + 1) if axis == 0 else box(lo, cut[0], z, hi, cut[1], top + 1)
    return part


def from_script(p, scene, job):
    """A project's own model: `build(scene, params)` returns one solid in the same frame."""
    spec = importlib.util.spec_from_file_location("project_part", p["script"])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.build(scene, p.get("params", {}))


def printed(part, rotation):
    """The part as it lies on the bed: rotated, centred, on z = 0."""
    turned = Rot(*rotation) * part
    b = turned.bounding_box()
    return turned.moved(Pos(-b.center().X, -b.center().Y, -b.min.Z))


def read_stl(path):
    """Binary STL: triangles, enclosed volume and whether every edge is shared by exactly two triangles."""
    raw = Path(path).read_bytes()
    count = int.from_bytes(raw[80:84], "little")
    if len(raw) != 84 + 50 * count:
        raise ValueError("not a binary STL")
    record = np.dtype([("n", "<3f4"), ("v", "<9f4"), ("a", "<u2")])
    v = np.frombuffer(raw, record, count, 84)["v"].reshape(-1, 3, 3).astype(float)
    volume = float(np.einsum("ij,ij->i", v[:, 0], np.cross(v[:, 1], v[:, 2])).sum() / 6)
    _, ids = np.unique(np.round(v.reshape(-1, 3), 4), axis=0, return_inverse=True)
    t = ids.reshape(-1, 3)
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 2] != t[:, 0])]
    edges = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), axis=1)
    closed = bool((np.unique(edges, axis=0, return_counts=True)[1] % 2 == 0).all())
    size = v.reshape(-1, 3).max(axis=0) - v.reshape(-1, 3).min(axis=0)
    return {"triangles": count, "volume": volume, "closed": closed, "size": size.tolist()}


def thinnest(part):
    """Smallest wall seen by rays shot inwards from a 3 x 3 grid on every face. ponytail: sampled, not exact."""
    best = (math.inf, None)
    for face in part.faces():
        for u in (0.15, 0.5, 0.85):
            for v in (0.15, 0.5, 0.85):
                try:
                    point = face.position_at(u, v)
                    if not face.is_inside(point, 1e-4):
                        continue
                    inward = -face.normal_at(point)
                    hits = part.find_intersection_points(Axis(point, inward))
                except Exception:  # a degenerate patch has no normal
                    continue
                for hit, _ in hits:
                    depth = (hit - point).dot(inward)
                    if 1e-3 < depth < best[0]:
                        best = (depth, [round(c, 1) for c in point])
                        break
    return best


def check(job, scene, files):
    findings, report = [], {}
    printer, limits = job["printer"], job["limits"]

    def fail(code, ref, message, expected=None, actual=None, severity="error"):
        row = {"severity": severity, "code": code, "ref": ref, "message": message}
        if expected is not None:
            row["expected"] = expected
        if actual is not None:
            row["actual"] = actual
        findings.append(row)

    parts = {name: import_step(f["step"]) for name, f in files.items()}
    lid_travel = max(scene.top, *(p.bounding_box().max.Z for p in parts.values())) + 1

    for ref, shape in scene.components:
        if scene.face and (v := overlap(scene.face, shape)) > VOLUME_EPS:
            fail("ENC_STACK", ref, "the part goes through the faceplate", "no overlap", f"{v:.2f} mm3")
    for ref, shape in scene.plugs:
        if scene.face and (v := overlap(scene.face, shape)) > VOLUME_EPS:
            fail("ENC_PLUG_BLOCKED", ref, "the faceplate is in the way of the plug", "no overlap", f"{v:.2f} mm3")

    for name, part in parts.items():
        spec = job["parts"][name]
        fitted = spec["role"] == "fitted"
        solids = part.solids()
        if len(solids) != 1 or not part.is_valid:
            fail("ENC_SOLID", name, "the STEP is not one valid solid", 1, len(solids))
        volume = sum(s.volume for s in solids)

        boards = [("main board", scene.pcb)] + ([("faceplate", scene.face)] if scene.face else [])
        clashes = set()
        for ref, shape in boards + scene.components:
            if (v := overlap(part, shape)) > VOLUME_EPS:
                clashes.add(ref)
                fail("ENC_CLASH", f"{name}/{ref}", "the printed part cuts into it", "no overlap", f"{v:.2f} mm3")
        gaps = [(part.distance_to(shape), ref) for ref, shape in scene.components]
        nearest = min(gaps, default=(math.inf, None))
        for gap, ref in gaps:
            if ref not in clashes and gap < limits["clearance_mm"] - 1e-6:  # 0 is touching
                fail("ENC_CLEARANCE", f"{name}/{ref}", "too close for a printed part", limits["clearance_mm"], round(gap, 2))
        if fitted:
            for ref, shape in boards:
                b = bounds(shape)
                slab = outline(shape, b[2] + 0.05, b[5] - 0.05, limits["clearance_mm"])
                if overlap(part, slab) > VOLUME_EPS:
                    fail("ENC_CLEARANCE", f"{name}/{ref}", "the board edge is too close to a wall", limits["clearance_mm"])
                if overlap(part, outline(shape, b[2] + 0.01, lid_travel)) > VOLUME_EPS:
                    fail("ENC_ASSEMBLY", f"{name}/{ref}", "the board cannot go in from above")
            for ref, shape in scene.components:
                b = bounds(shape)
                if overlap(part, box(*b[:3], b[3], b[4], lid_travel)) > VOLUME_EPS:
                    fail("ENC_ASSEMBLY", f"{name}/{ref}", "the part hits the enclosure when the board goes in from above")
            for ref, shape in scene.plugs:
                if (v := overlap(part, shape)) > VOLUME_EPS:
                    fail("ENC_PLUG_BLOCKED", f"{name}/{ref}", "the plug cannot go in", "no overlap", f"{v:.2f} mm3")

        engagement = None
        if spec["kind"] == "tray":
            screw = spec["screw"]
            low = part.bounding_box().min.Z
            for i, (x, y, _) in enumerate(job["holes"]):
                ref, mid = f"{name}/hole{i + 1}", (screw["d_mm"] + 0.4 + screw["head_d_mm"]) / 4
                column = part.intersect(box(x + mid - 0.05, y - 0.05, low - 1, x + mid + 0.05, y + 0.05, 0.5))
                column = [] if column is None else column.solids() if hasattr(column, "solids") else list(column)
                if not column:
                    fail("ENC_SCREW", ref, "no material under the screw head")
                    continue
                material = -min(s.bounding_box().min.Z for s in column)
                engagement = round(screw["length_mm"] - material - scene.seat, 2)
                if engagement < screw["engagement_mm"] - 0.05:
                    fail("ENC_SCREW", ref, "not enough thread in the standoff", screw["engagement_mm"], engagement)
                shank = rod((x, y, -material), (x, y, 0), screw["d_mm"])
                head = rod((x, y, low - 1), (x, y, -material - 0.01), screw["head_d_mm"])
                if overlap(part, shank) + overlap(part, head) > VOLUME_EPS:
                    fail("ENC_SCREW", ref, "the screw does not pass")

        wall, where = thinnest(part)
        if wall < limits["wall_mm"] - 1e-3:
            fail("ENC_WALL", name, f"wall too thin at {where}", limits["wall_mm"], round(wall, 2))
        laid = printed(part, spec["print_rotation"])
        size = laid.bounding_box().size
        for axis, have, room in zip("XYZ", size, printer["bed_mm"]):
            if have > room:
                fail("ENC_BED", name, f"larger than the printer in {axis}", room, round(have, 1))
        bridge = 0.0
        for face in laid.faces():
            normal = face.normal_at(face.center())
            if normal.Z > -math.cos(math.radians(45)) - 1e-6 or face.bounding_box().max.Z < BED_EPS + 0.7:
                continue
            fb = face.bounding_box().size
            bridge = max(bridge, min(fb.X, fb.Y))
        if bridge > limits["bridge_mm"]:
            fail("ENC_OVERHANG", name, "needs supports: unsupported span too wide", limits["bridge_mm"], round(bridge, 1))

        mesh = read_stl(files[name]["stl"])
        if not mesh["closed"]:
            fail("ENC_MESH", name, "the STL is not watertight")
        if abs(mesh["volume"] - volume) > 0.01 * volume or any(
            abs(a - b) > 0.2 for a, b in zip(mesh["size"], size)
        ):
            fail("ENC_MESH", name, "the STL is not the part in the STEP", round(volume), round(mesh["volume"]))
        report[name] = {
            "kind": spec["kind"],
            "role": spec["role"],
            "size_mm": [round(v, 1) for v in size],
            "volume_cm3": round(volume / 1000, 1),
            "mass_g": round(volume / 1000 * printer["density_g_cm3"], 1),
            "layers": math.ceil(size.Z / printer["layer_mm"]),
            "thinnest_wall_mm": round(wall, 2),
            "nearest_component": nearest[1],
            "nearest_component_mm": None if nearest[1] is None else round(nearest[0], 2),
            "widest_bridge_mm": round(bridge, 1),
            "screw_engagement_mm": engagement,
            "triangles": mesh["triangles"],
        }
    for a, b in ((a, b) for i, a in enumerate(parts) for b in list(parts)[i + 1 :]):
        if (v := overlap(parts[a], parts[b])) > VOLUME_EPS:
            fail("ENC_CLASH", f"{a}/{b}", "two printed parts overlap", "no overlap", f"{v:.2f} mm3")
    return findings, report


def write_glb(path, view):
    """One mesh per group: `export_gltf` makes one per CAD face, five times the size."""
    blob, nodes, meshes, materials, views, accessors = b"", [], [], [], [], []

    def accessor(data, target, **info):
        nonlocal blob
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        accessors.append({"bufferView": len(views) - 1, **info})
        blob += data
        return len(accessors) - 1

    for i, (name, color, shapes) in enumerate(view):
        points, index = [], []
        for solid in (solid for shape in shapes for solid in shape.solids()):
            vertices, triangles = solid.tessellate(0.2, 0.8)
            index += [n + len(points) for triangle in triangles for n in triangle]
            points += [(v.X, v.Y, v.Z) for v in vertices]
        axes = list(zip(*points))
        position = accessor(
            struct.pack(f"<{3 * len(points)}f", *(v for p in points for v in p)), 34962,
            componentType=5126, count=len(points), type="VEC3",
            min=[min(a) for a in axes], max=[max(a) for a in axes],
        )  # fmt: skip
        indices = accessor(
            struct.pack(f"<{len(index)}I", *index), 34963, componentType=5125, count=len(index), type="SCALAR"
        )
        look = {"baseColorFactor": [*color, 1], "metallicFactor": 0, "roughnessFactor": 0.8}
        materials.append({"name": name, "pbrMetallicRoughness": look})
        meshes.append({"primitives": [{"attributes": {"POSITION": position}, "indices": indices, "material": i}]})
        nodes.append({"name": name, "mesh": i})
    half = math.sqrt(0.5)  # glTF is y up and in metres
    root = {"name": "assembly", "children": list(range(len(nodes))), "rotation": [-half, 0, 0, half], "scale": [0.001] * 3}
    text = json.dumps({
        "asset": {"version": "2.0", "generator": "hardware-workbench"},
        "scene": 0, "scenes": [{"nodes": [len(nodes)]}], "nodes": [*nodes, root],
        "meshes": meshes, "materials": materials, "accessors": accessors, "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }, separators=(",", ":")).encode()  # fmt: skip
    text += b" " * (-len(text) % 4)
    head = struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob))
    path.write_bytes(head + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(blob), b"BIN\0") + blob)


def build(job, scene):
    out, files = Path(job["out_dir"]), {}
    out.mkdir(parents=True, exist_ok=True)
    view = []
    for name, p in job["parts"].items():
        made = {"tray": tray, "script": from_script}[p["kind"]](p, scene, job)
        if len(made.solids()) == 1:
            made = made.solids()[0]
        files[name] = {kind: str(out / f"{name}.{kind}") for kind in ("step", "stl", "3mf")}
        laid = printed(made, p["print_rotation"])
        export_step(made, files[name]["step"])
        export_stl(laid, files[name]["stl"], tolerance=0.01, angular_tolerance=0.1)
        mesher = Mesher()
        mesher.add_shape(laid, linear_deflection=0.01, angular_deflection=0.1, part_number=name)
        mesher.write(files[name]["3mf"])
        view.append((f"part:{name}", (0.86, 0.47, 0.2), [made]))
    view.append(("board", (0.07, 0.3, 0.2), [scene.pcb]))
    view.append(("components", (0.3, 0.31, 0.34), [c for _, c in scene.components]))
    if scene.face:
        view.append(("faceplate", (0.05, 0.05, 0.06), [scene.face]))
    write_glb(out / "assembly.glb", view)
    return files


def main():
    job = json.load(sys.stdin)
    with contextlib.redirect_stdout(sys.stderr):  # libraries print; stdout is for the report only
        scene = Scene(job)
        files = build(job, scene) if job["mode"] == "build" else job["files"]
        findings, parts = check(job, scene, files)
    json.dump({"findings": findings, "parts": parts, "models": dict(scene.models)}, sys.stdout)


if __name__ == "__main__":
    main()
