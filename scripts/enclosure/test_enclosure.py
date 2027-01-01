"""Self-check of the geometry engine: one small assembly that passes, then one broken input per finding.

Run: scripts/enclosure/.venv/bin/python scripts/enclosure/test_enclosure.py (also part of `npm test`).
"""

import contextlib
import copy
import sys
import tempfile
from pathlib import Path

from build123d import export_step, export_stl

import enclosure
from enclosure import Scene, box, build, check, overlap, rod

HOLES = [(5, -5, 3.2), (55, -5, 3.2), (5, -35, 3.2), (55, -35, 3.2)]
JACK = [{"box": [-14, -5, 0, 0, 5, 6]}, {"from": [0, 0, 3], "to": [3, 0, 3], "d": 6}]
SCREW = {"d_mm": 3, "head_d_mm": 5.6, "length_mm": 8, "engagement_mm": 4}
TRAY = {
    "kind": "tray", "role": "fitted", "print_rotation": [0, 0, 0], "wall_mm": 2.4, "floor_mm": 2.4, "gap_mm": 0.5,
    "opening_gap_mm": 0.4, "post_height_mm": 6, "post_d_mm": 10, "wall_top_mm": None, "min_pillar_mm": 4, "screw": SCREW,
}  # fmt: skip


def plug(ref, y):
    return {"ref": ref, "kind": "Jack", "x": 63, "y": y, "dx": 1, "dy": 0, "axis_mm": 3, "length_mm": 20, "d": 10}


def make_job(tmp):
    pcb, face = box(0, -40, 0, 60, 0, 1.6), box(0, -40, 0, 60, 0, 1.6)
    for x, y, d in HOLES:
        pcb -= rod((x, y, -1), (x, y, 3), d)
        face -= rod((x, y, -1), (x, y, 3), d)
    face -= rod((20, -20, -1), (20, -20, 3), 7)  # shaft of RV1
    export_step(pcb, str(tmp / "board.step"))
    export_step(face, str(tmp / "face.step"))
    return {
        "out_dir": str(tmp / "out"), "board_step": str(tmp / "board.step"), "faceplate_step": str(tmp / "face.step"),
        "seat_z": 1.6, "faceplate_z": 17.6, "holes": HOLES, "lifts": [],
        "envelopes": [
            {"ref": "J1", "x": 60, "y": -13, "rotation": 0, "solids": JACK},
            {"ref": "J2", "x": 60, "y": -28, "rotation": 0, "solids": JACK},
            {"ref": "RV1", "x": 20, "y": -20, "rotation": 0,
             "solids": [{"box": [-5, -5, 0, 5, 5, 8]}, {"from": [0, 0, 8], "to": [0, 0, 25], "d": 6}]},
        ],
        "plugs": [plug("J1", -13), plug("J2", -28)],
        "parts": {"tray": copy.deepcopy(TRAY)},
        "printer": {"bed_mm": [256, 256, 256], "layer_mm": 0.2, "density_g_cm3": 1.27},
        "limits": {"clearance_mm": 0.3, "bridge_mm": 10, "wall_mm": 1.2},
    }  # fmt: skip


def script(tmp, name, body):
    path = tmp / f"{name}.py"
    path.write_text(f"from build123d import Box, Pos\n\ndef build(scene, params):\n    return {body}\n")
    return {"kind": "script", "role": "separate", "print_rotation": [0, 0, 0], "script": str(path), "params": {}}


def main():
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder)
        good = make_job(tmp)
        scene = Scene(good)
        files = build(good, scene)
        findings, parts = check(good, scene, files)
        assert findings == [], findings
        assert parts["tray"]["screw_engagement_mm"] == 4, parts
        tray = enclosure.import_step(files["tray"]["step"])
        assert overlap(tray, box(61, -23, 1, 63, -18, 17)) == 0, "a row of jacks has no material between them"
        assert overlap(tray, box(61, -5, 1, 63, -2, 17)) > 0, "the wall stays beside the row"
        glb = (tmp / "out/assembly.glb").read_bytes()
        assert glb[:4] == b"glTF" and int.from_bytes(glb[8:12], "little") == len(glb)

        def expect(code, change, rebuild=True):
            """`change` edits a copy of the job; the finding must come with it. rebuild=False: today's facts, old files."""
            job = copy.deepcopy(good)
            job["out_dir"] = str(tmp / "broken")
            change(job)
            broken = Scene(job)
            found = {f["code"] for f in check(job, broken, build(job, broken) if rebuild else files)[0]}
            assert code in found, f"{code} expected, found {sorted(found)}"

        def part(spec):
            return lambda job: job.update(parts={"part": spec})

        def edit(path, value):
            def change(job):
                *way, last = path
                for step in way:
                    job = job[step]
                job[last] = value

            return change

        block = script(tmp, "block", "Pos(30, -20, 9) * Box(80, 60, 40)")
        expect("ENC_CLASH", part(block))
        expect("ENC_ASSEMBLY", part({**block, "role": "fitted"}))
        expect("ENC_PLUG_BLOCKED", part({**block, "role": "fitted"}))
        expect("ENC_CLEARANCE", edit(("parts", "tray", "gap_mm"), 0.1))
        # RV1's body ends at x = 25: a block that starts there touches it without cutting into it.
        expect("ENC_CLEARANCE", part(script(tmp, "touching", "Pos(27.5, -20, 5.6) * Box(5, 5, 4)")))
        expect("ENC_STACK", edit(("faceplate_z",), 9))
        expect("ENC_SCREW", edit(("parts", "tray", "screw", "length_mm"), 6), rebuild=False)
        expect("ENC_SCREW", edit(("holes",), [(7, -7, 3.2), *HOLES[1:]]), rebuild=False)
        expect("ENC_WALL", edit(("parts", "tray", "wall_mm"), 0.8))
        expect("ENC_BED", edit(("printer", "bed_mm"), [50, 256, 256]))
        table = "Pos(0, 100, 20) * Box(40, 40, 3) + Pos(-18, 100, 10) * Box(4, 40, 20) + Pos(18, 100, 10) * Box(4, 40, 20)"
        expect("ENC_OVERHANG", part(script(tmp, "table", table)))
        expect("ENC_SOLID", part(script(tmp, "pair", "Pos(0, 100, 0) * Box(9, 9, 9) + Pos(50, 100, 0) * Box(9, 9, 9)")))
        export_stl(box(0, 0, 0, 10, 10, 10), files["tray"]["stl"])
        expect("ENC_MESH", lambda job: None, rebuild=False)
    print("enclosure engine ok", file=sys.__stdout__)


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        main()
