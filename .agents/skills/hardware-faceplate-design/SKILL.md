---
name: hardware-faceplate-design
description: >-
  Design creative faceplate or panel artwork for a hardware product: ask for inspiration, reference
  images and drafts, draw five different concepts at true size on the real panel outline, deliver
  pictures plus a print-at-100% PDF, then put the chosen concept on the KiCad faceplate as white ink,
  bare metal and mask, checked against the fab limits.
---

# Creative faceplate design

Use when the user asks for faceplate artwork, a panel graphic, a nicer front, or "a creative faceplate".
The mechanical side (holes, stack-up, clearances) stays with `hardware-pcb-layout` and
`docs/conventions/panel-faceplate.md`. Product renders stay with `hardware-product-visualization`.

Two phases. **Draw first, change no KiCad file until the user has picked a concept.**

## 1. Ask, after you have looked

Search the project first: earlier faceplates and board revisions, `assets/`, `visualization/`, notes, logos,
fonts used on older boards. Show what you found, then ask in one round what is still missing:

- What inspires them: a story, a mood, a period, other products or panels they like?
- Reference images, images that must be used, first drafts or doodles, a logo? Ask for the files.
- Fonts, or the lettering of an earlier board. How large do the labels have to be?
- Tone: sober or playful, how full may the panel be?
- Mask colour and finish. Bare metal is gold only with ENIG, and silver with HASL.
- Which labels are required, and what may be dropped or added?

Rules that save a round trip:

- The user's own material comes first. Use their picture, not another picture of the same subject.
- Show any image you found yourself, and get a yes, before you build a concept on it.
- If a character, logo or font belongs to someone else, say so once: fine for a private unit, a licence
  matter if the product is sold.

## 2. Tools

| Tool | Used for |
| --- | --- |
| KiCad Python (`pcbnew`), `kicad-cli` | true outline and holes; put the art on the board; DRC, render, plots |
| fonttools, uharfbuzz | text as outlines with the font's real kerning and ligatures |
| scikit-image, scipy, potracer | split a drawing into regions, trace them to vectors |
| opencv, numpy, shapely | measure and trim line widths and gaps, build polygons |
| Google Chrome, headless | SVG to PNG, and the A4 PDF at 100 % |
| Blender (optional) | the finished product, through `hardware-product-visualization` |

```bash
K=<this skill>/scripts
python -m venv .venv && .venv/bin/python -m pip install fonttools uharfbuzz pillow numpy scipy scikit-image potracer opencv-python-headless shapely
KP=/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/3.9/bin/python3   # macOS; elsewhere the Python that can import pcbnew
.venv/bin/python $K/example.py /tmp/face      # self-check, 20 s: writes a concept, a PDF and art.json
```

Set `CHROME` and `KICAD_CLI` if the programs are not in their usual macOS place. potracer is GPL: use it as a tool.

## 3. Prepare

1. `$KP $K/panel_from_kicad.py faceplate.kicad_pcb panel.json` reads the real outline, holes and cutouts.
   Add `parts` by hand (knobs, LEDs, screws, sockets seen through a notch, jacks past the edge). Every
   concept is drawn with them, because a knob hides artwork and a jack takes room.
2. Work in `visualization/faceplate-concepts-<variant>/`. Copy `faceplate_kit.py` and `separate.py` there, and
   start `build.py` from `example.py`.
3. Take drawings apart: `separate.py map art.png map.png` numbers each closed region; write a recipe
   (`{"face": [4, 7], "coat": [12], "dark": [[x0,y0,x1,y1]]}`); `separate.py build` gives one path per
   material. That is what lets a coat be hatched, a watch be metal and a face be ink. A plain one-colour
   trace of a picture looks cheap.
4. Make a small type specimen with the user's fonts and the real label words before you choose one.

The four materials, written as fill colours in the kit:

| Token | On the board | Looks |
| --- | --- | --- |
| `S` | silkscreen | white, matte (black on a white board) |
| `G` | copper with the mask open | gold with ENIG, silver with HASL |
| `T` | copper under the mask | tone on tone, seen in raking light |
| `B` | plain mask | the ground; also cuts shapes out |

Good panels play these against each other: metal for the one thing that matters, ink for what must be
read, hatching for a middle grey, and enough empty ground.

## 4. Five concepts

Draw five that differ in **idea**, not in detail. A spread that works:

1. the user's own draft or earlier board, tidied up and taken further;
2. one large image that owns the panel;
3. another ground colour, or ink and ground swapped;
4. a quiet one: type, scale and one small picture;
5. a graphic system: a pattern, a map, a line that links the controls.

In each one the hardware takes part in the picture: the knob is a moon, a dial or an eye, the LED sits in
something that glows, the holes and the cutout have a reason, every output gets its own sign. All required
labels stay readable, sit next to their part, and the scale around the knob is correct.

Then **look at every picture at full size** and fix it before the user sees it: art under a knob or a screw,
labels that touch, ink against metal, a shape that reads as a mistake, uneven margins. Run `check()`.

Deliver, in this order:

- five PNG pictures, shown in the chat, and their SVG files;
- one PDF with one A4 page per concept, printed at 100 %, so they can lay the real knob on it
  (`true_size_pdf`);
- for each concept one or two sentences: the idea, and what is ink, metal and mask;
- the one you would choose and why, what it needs from the fab (mask colour, ENIG), and the question which
  one to build.

## 5. Build the chosen one

1. Write `final.py`: a list of `(group name, svg)` and `label(...)` items, back to front. Apply the requested
   changes. Labels that have the same job get the same size: 2.5 to 3 mm capitals for ports, 2 mm at least.
2. `check(panel, items)` lists what is too fine. Redraw what you care about: `export()` trims the rest, and
   a small detail that is only trimmed looks broken. Small charms need their own simpler drawing.
3. `export(panel, items, 'art.json')`.
4. Look at the board first: `art_to_kicad.py` **replaces all front silkscreen, front copper and front mask drawings**.
   Commit or copy the board if it holds work that is not in git. Then
   `$KP $K/art_to_kicad.py faceplate.kicad_pcb art.json Black ENIG`. Each group is one movable footprint,
   labels stay real KiCad text in their font, the outline and holes are not touched.
5. Check, each from its own source:
   - `kicad-cli pcb drc --severity-all`: 0 errors, 0 warnings;
   - `python $K/check_plot.py faceplate.kicad_pcb` measures the plotted layers, not the drawing;
   - `kicad-cli pcb render --side top`, compared with the concept picture;
   - `hwb pcb fab-check --variant <id>`, and with `--bundle` on the folder that will be uploaded.
6. Write down the finish and the mask colour in the ordering notes, the art step in the board's build notes, and
   the choice with `hwb log decision`. The next render uses the new board.

The author of a board does not sign it off. Export and order only when the user asks.

## Fab limits used by the kit

`MIN` in `faceplate_kit.py`, from the [JLCPCB capabilities page](https://jlcpcb.com/capabilities/pcb-capabilities)
read in 2026-12: ink line 0.15 mm, text 1.0 mm high, ink to mask opening 0.15 mm, mask web 0.13 mm on black and
white boards (the kit uses 0.15), copper to a routed edge 0.2 mm. Read the page again for another fab or a later year.

## Learned the hard way

- Bare metal needs copper under it that reaches 0.15 mm past the opening. A mask opening without copper shows
  brown laminate. `check_plot.py` lists those spots; only screw holes belong there. Metal lettering is
  `text(..., fill='G')` in a group, never a KiCad label on the mask layer.
- potracer reads True as paper, so masks are inverted before tracing. It is slow on a whole panel: trace one connected shape at a time.
- KiCad's Python has no call to set a font: the text is written into the file and the board loaded again.
  A KiCad text size is not the height of the capitals, so the script fits each label to the drawn outline.
- Save with `SaveBoard(file, board, True)`, or the design rules in `.kicad_pro` are reset.
- KiCad loads the fonts installed on that computer. Plot the Gerbers on the machine that has them.
