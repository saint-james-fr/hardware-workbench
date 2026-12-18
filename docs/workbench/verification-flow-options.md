---
date: 2026-12-18
topic: datasheet-verification-flows
---

# Datasheet verification — three offers (simple → rich)

You asked for a **true verification session** in the project/visualizer: agent output vs datasheet, optional TypeSafe/Jev, **not too complicated**. No permanent “Compare” wall. Prefer **lock/unlock**.

Synthesis from [05-hitl-typed-ai-in-app-agents.md](./research/05-hitl-typed-ai-in-app-agents.md) and [03-code-first-eda-and-mcp.md](./research/03-code-first-eda-and-mcp.md).

---

## Flow A — “Files + validate” (start here)

**When:** Every new breakout / odd package (TLP, B0505S, SIP adapters).

1. Agent runs skill `hardware-datasheet`: download PDF → `datasheets/<MPN>.pdf` + `datasheets/<MPN>.source.yaml` (url, sha256).
2. Agent drafts `20-parts/pinouts/<MPN>.yaml` (pin → function, page ref) and `40-proto/modules/<breakout-id>.yaml` (pad → leg rule).
3. **`hwb validate`** (deterministic):
   - PDF hash matches source
   - Pin counts / package name consistent
   - Derived `chip_pin → dip_leg` matches any hand map in netlist
   - Flags **UNGROUNDED_***, **PACKAGE_MISMATCH_***, **MAP_DRIFT_***
4. Human opens desk → inspector shows pin row + “Open datasheet p.N” → clicks **Lock** on the **breakout id** (applies to all instances).
5. Compile/publish blocked until locked.

**Jev:** off.  
**SQLite:** optional log `{event: pinout.locked, bridge_id, pdf_sha, by: human}`.

---

## Flow B — “Lock with evidence popover” (default UI)

Everything in A, plus visualizer UX:

- No side-by-side Compare mode.
- **Rail:** part identity, lock chip (`draft` / `locked` / `stale`).
- Click pin → **popover**: cropped figure (or page image) + one-line agent claim + link to full PDF.
- **Lock** applies to evidence hash; if agent changes map or PDF changes → `stale`, queue returns.

Optional **Jev** (text only): one module `pin_table_matches_claim` on extracted page text — output `consistent | needs_human | blocked` → **sorts** queue, does not auto-lock.

---

## Flow C — “Debug session + checklist” (when bench fails)

When something doesn’t work at the bench (your debugging experience):

1. You select part(s) in 3D → open **chat** (BYO API key; framework sends structured selection, nets, lock state, last validate findings).
2. Agent returns **checklist** JSON: steps `{id, kind: cont|ohm|dcv, holes[], expect, notes}`.
3. UI shows **multimeter panel**: pick two points (or one + GND) → auto-records reading → you tap pass/fail.
4. Each answer → event row; checklist cannot mark G6 power until G5 steps pass.
5. Mismatch button → agent revises checklist (new version, old answers kept for audit).

**Jev:** optional per-step (“does measured V match isolation domain?”) — advisory only.

---

## Recommendation

| Phase | Ship |
| --- | --- |
| Now (docs + harness) | Flow A validators + file layout |
| Visualizer v1 | Flow B |
| After Pico merge + point DMM | Flow C |

**Drop** as primary UX: hold-to-approve Compare (brainstorm L4); keep hold only for **first power** if you want one high-friction gesture.

## TypeSafe / Jev role (narrow)

Use for **ranking** and **extra questions on extracted text**, not for pin arithmetic:

- Weak: counting pins, indirection, “is pin 1 upper-left” on images (Dreamer / prototype — off by default).
- Strong: “does this sentence name pin 6 as VCC?” on page text next to citation.

Decisions stay in **`hwb validate`** and human **lock**.