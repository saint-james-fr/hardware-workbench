---
title: Project build medium, PCB-only layout & SMD breakout configuration
type: decision brief (brainstorm)
status: decided & implemented (DS-4, 2026-12-20)
date: 2026-12-19
audience: PO + agents
---

# Project build medium, PCB-only layout & SMD breakout configuration

**Why this brief exists:** the PO asked how to declare a whole project PCB-only (e.g. SMD
design), why the PCB-only state only shows on **Bredbord** and not on **Bench**, and how SMD parts
on SparkFun-style breakout boards (BOB) should be configured. This brief maps what exists today,
the gaps in the user flows, options with tradeoffs, and a recommended default to decide.

Related canon: [circuit-desk.md](../conventions/circuit-desk.md),
[hwb-yaml.md](../conventions/hwb-yaml.md), [bom.md](../conventions/bom.md),
[modules.md](../conventions/modules.md), [workspace-frontend.md](../workbench/workspace-frontend.md),
[kickoff-questionnaire.md](../conventions/kickoff-questionnaire.md). Reference project:
[Clocker](/Users/maxencerobinet/code/micro/clocker).

## PO decision (2026-12-20) — DS-4 accepted

PO answers: **1A, 2 yes (explained), 3A, 4A + agents must ask all build-config questions during
interaction, 5A (agent's choice), 6A (agent's choice)**.

Q2 in plain words: *does choosing `build_medium: pcb` automatically turn the bredbord desk off?*
**Accepted yes** — a PCB build has no breadboard desk by default, so `build_medium: pcb` derives
`desk: skip`; a variant can explicitly override (`meta.layout: desk` / `meta.desk: auto`) for a
breadboard proof variant in the same repo. If neither project nor variant declares anything, behavior
stays `auto` (backward compatible).

Implemented in this session:

- `hwb.yaml` `desk: auto|skip` + `assembly`; variant `meta.build_medium`, `meta.layout`/`meta.desk`,
  `meta.assembly`; resolution `variant → project → build_medium derivation → auto`.
- Validation/lint: new meta + module-ref/breakout checks; per-variant effective medium for
  `BOM_BREAKOUT_ON_PCB` (declared breakout/mixed assembly downgrades to info); audit/context print
  build/desk/assembly sources.
- Scaffold/CLI/MCP/Settings/Kickoff/New-variant/Project configuration card on Home write the config;
  kickoff prompt + questionnaire tell agents to ask build medium, desk/PCB-only and SMD breakout
  strategy and record decisions.
- Workspace UX: Bredbord **and** Bench skip/checklist-only states, Bredbord nav hidden for skip
  variants, Home CTA → PCB & fab, Bredbord stage row shows `Skipped`, PCB-only variant cards/config
  show effective values + source.
- **Schematic fix:** the live viewer was empty for desk-skipped netlists because the engine dropped
  parts when the abstract breadboard solver could not place them (e.g. Clocker PCB: 60 parts failed
  on the 60-column grid → only off-board parts left). `compileFromYaml` now emits a symbolic
  netlist CircuitDoc with synthetic pin refs + declared nets for desk-skipped variants, and
  `drawSchematic` lays out all parts/nets from it (generic SMD/DIP packages registered in the
  schematic def catalog). The PDF below remains the emitted/EDA-authored artifact.

---

## 1. What exists today (the three knobs are disconnected)

| Concept | Where declared | What reads it | What it actually controls |
| --- | --- | --- | --- |
| **Build medium** | `hwb.yaml` → `build_medium: breadboard \| perfboard \| pcb` (optional) | `validate` BOM checks (`BOM_BREAKOUT_ON_PCB`), `hwb bredbord audit`, `hwb context` text | **Only** BOM extra/package rules. Does **not** hide/skip the desk, Bench, or LVS, and is **project-global**. Not exposed in workspace UI/scaffold/project summary. |
| **Desk layout mode** | `circuits/<variant>.yaml` → `meta.layout: netlist` (skip) or `meta.layout: desk` (pinned) or `meta.desk: skip` | `desk-policy.ts`, compile/LVS pipeline, `validate`/audit info, project registry (`deskLayoutMode`), **Bredbord page** guard, `/app/` embed | Skips bredbord auto-place + geometry LVS for **that variant**. This is the only real "PCB-only" signal today. |
| **SMD / breakout assembly** | `spec/footprint-assignments.yaml` (per-EDA SMD footprints), `modules/<id>.yaml` (adapter pad→leg map), BOM items with `kind: breakout\|module\|socket\|...` + `used_by`, circuit part `type`/`part` | `hwb footprints check`, `validate` module checks, BOM validation, desk catalog part models (some hardcoded, e.g. `tlp-optocoupler` = BOB-13655 legs) | Conventions only; no explicit project/variant strategy, no circuit-ref → module link, no cross-check between breakout build and PCB build. |

**Reference example — Clocker** ([hwb.yaml](/Users/maxencerobinet/code/micro/clocker/hwb.yaml)):
project has `build_medium: pcb`, two PCB variants with `meta.layout: netlist`, **and** one perfboard
variant `clocker-perma-full-2x` with `meta.layout: desk` whose BOM labels `BOB1 kind: breakout`
for TLP2355/2361 on SparkFun BOB-13655 (`modules/bob-13655.yaml`). `hwb validate` currently emits a
false warning `BOM_BREAKOUT_ON_PCB` on the perfboard BOM because build medium is project-global.

---

## 2. Gaps found in the user flows

1. **No project-level PCB-only declaration.** You must remember to add `meta.layout: netlist` to
   every variant; `build_medium: pcb` alone does nothing to the desk. New projects scaffold a
   starter `circuits/<variant>.yaml` with no `meta.layout`, so a PCB-only project opens on a
   working (and misleading) Bredbord auto-place until an agent edits the variant.
2. **Configuration is invisible in the workspace.** `ProjectSummary` / project cards / sidebar /
   Home do not expose `build_medium` or the effective layout mode. `hwb context` prints build
   medium, but workspace UI does not.
3. **Kickoff / New project does not ask.** The kickoff form asks adapters, git policy,
   verification mode — not build medium or desk/PCB lane. The workspace scaffold request
   (`ScaffoldRequest`) has no `buildMedium`/layout field even though CLI `hwb project new
   --build-medium` exists. Workspace Settings has no default build medium / layout either.
4. **Variant creation cannot declare mode.** `+ New variant` dialog only has id/name/from/copy
   layout. `createProjectVariant` strips `meta.layout` when copying unless `copyLayout` is set,
   so copying a PCB-only variant produces an auto/desk variant; blank variants are always auto.
5. **PCB-only guard is Bredbord-only.** `src/workspace/pages/bredbord.ts` checks
   `deskLayoutMode === 'skip'`; `src/workspace/pages/bench.ts` never checks it and always mounts
   the live 3D desk iframe/probe controls. Home's primary CTA is always **Open Bredbord**; sidebar
   always shows Bredbord + Bench; Home stage table always has a Bredbord row; `hwb_bredbord_audit`
   / project cards still treat desk work as normal. The Bredbord copy hardcodes
   `meta.layout: netlist` even when `meta.desk: skip` (or inheritance) was the real signal.
6. **Mixed projects break with a project-global build medium.** Clocker proves it:
   `BOM_BREAKOUT_ON_PCB` false positive, and a project-level "PCB-only" would wrongly affect the
   perfboard variant unless variant overrides exist.
7. **SMD-on-breakout is representable but not declared or checked.**
   - `modules/<id>.yaml` records pad→leg + `bom_ref`, BOM `used_by` lists refs, and the perfboard
     netlist uses **breakout leg numbers** (e.g. TLP2355 8-pin BOB) while the PCB netlist uses
     **chip/SMD pin numbers** (6-pin SO-6). Both are valid, but nothing in config states "this
     variant mounts these refs on `bob-13655`", and nothing checks the two variants are equivalent
     at chip-pin level.
   - The chip pin → adapter pad landing is free text in `modules/bob-13655.yaml#notes`; only the
     pad→leg map is structured. The chip pinout (locks/datasheets), breakout map (`modules/`), and
     netlist remain separate layers (good), but no compositional check exists yet.
   - `BOM_BREAKOUT_ON_PCB` assumes no breakout can ever be intentional on a PCB (e.g. a carrier /
     stamp module); the rule is a blunt project-level warning.

---

## 3. Proposed model — separate the three concepts

Keep the layers distinct instead of overloading `build_medium`:

| Layer | Question | Scope | Values |
| --- | --- | --- | --- |
| **Build medium** | How is the physical board assembled? | project default + variant override | `breadboard`, `perfboard`, `pcb` (unchanged enum) |
| **Desk mode** | Does the 3D breadboard desk + geometry LVS apply? | project default + variant override | `desk` (auto/desk) vs `netlist` (skip) |
| **Assembly strategy** | How are SMD parts carried? | explicit per variant / per ref carrier link | `direct` (SMD footprints on PCB), `breakout` (SMD on adapter/module), `mixed`; declared module ids |

### Recommended declaration shape (option A in Q1/Q2/Q5)

```yaml
# hwb.yaml — project defaults
build_medium: pcb     # existing: default for variants & BOM/package rules
desk: skip            # NEW: auto (default) | skip — project default for bredbord desk/LVS
```

```yaml
# circuits/<variant>.yaml — optional per-variant overrides (existing + additions)
meta:
  layout: desk            # existing explicit layout: desk | netlist (wins over defaults)
  build_medium: perfboard # NEW override: variant is perfboard even if project defaults to pcb
  assembly:
    smd: breakout         # NEW optional: direct | breakout | mixed (unset = unspecified)
    breakouts: [bob-13655] # NEW optional: module ids carried by this variant
```

Effective resolution per variant:

1. `effective.build_medium = variant.meta.build_medium ?? manifest.build_medium ?? unset`
2. `effective.desk = variant.meta.layout (desk/netlist) ?? variant.meta.desk.skip/auto ?? manifest.desk ?? (effective.build_medium === 'pcb' ? skip : auto)`
   - Variant explicit layout/desk always wins (keeps Clocker's mixed repo working).
   - If neither project nor variant says anything, `pcb` derives skip; breadboard/perfboard derive
     auto; unset stays auto (backward compatible).
3. **Part-level breakout link (optional, initial slice):**
   ```yaml
   parts:
     U3:
       type: dip
       part: TLP2355(TPL,E)
       module: bob-13655   # NEW: this ref is mounted on that carrier; pins in netlist are carrier legs
   ```
   `modules/<id>.yaml` gains an optional structured `mounts` / `chip_pin_to_pad` block (chip pin
   functions stay in `locks/`; pad→leg stays in `pads`; three-layer grounding never collapses).
   Validation can then check: module `bom_ref` exists in the variant BOM, `used_by` covers the refs,
   netlist pin set matches the carrier legs, and (later) chip-pin function parity between a PCB
   variant and a breakout variant via datasheet locks.

### Clocker after the change (concrete)

```yaml
# clocker/hwb.yaml
build_medium: pcb
desk: skip                 # optional; pcb would derive skip anyway

# clocker/circuits/clocker-perma-full-2x.yaml
meta:
  layout: desk             # explicit: pinned desk layout
  build_medium: perfboard  # NEW: override project default → no BOM_BREAKOUT_ON_PCB warning
  assembly:
    smd: breakout
    breakouts: [bob-13655]

# clocker/circuits/clocker-pcb-v2-{kicad,easyeda}.yaml
meta:
  layout: netlist          # explicit or inherited from project default
```

Result: PCB variants skip desk/LVS; the perfboard variant keeps desk + LVS + breakout extras with
no false BOM warning; BOM/package checks use the effective **per-variant** medium.

### SMD-on-breakout flow (the SparkFun BOB case)

Present today as conventions (works in Clocker), with remaining work:

1. Declare `build_medium: breadboard|perfboard` (project or variant) — desk stays on.
2. Record the carrier in `modules/<id>.yaml` (pad→leg + dimensions + source + `bom_ref`), and
   optionally `mounts` for chip-pin → pad landing.
3. Add the BOM extra row (`kind: breakout`, `needed_qty`, `order_qty`, `pack_size`, `used_by`) and
   a `module: <id>` link on each mounted ref.
4. Build the netlist with the carrier's board-facing legs (the current Clocker perfboard convention);
   PCB variants use chip/SMD pins plus `spec/footprint-assignments.yaml` footprints.
5. **New checks:** module `bom_ref` ↔ variant BOM, `used_by` ↔ circuit refs, module refs ↔ board
   leg count; if `assembly.smd: breakout`, require modules for SMD refs; if `pcb` + `breakout` is
   declared intentionally, downgrade `BOM_BREAKOUT_ON_PCB` to info/waive.
6. **Later:** composed chip-pin ↔ pad ↔ leg verification across PCB vs breakout variants (using
   human locks + module landing map, never inventing the map).

---

## 4. User flows after the change (per surface)

| Flow | Today | Proposed |
| --- | --- | --- |
| **Kickoff / New project** | No build medium/layout; starter variant always auto (desk). | Add a "Build & layout" choice: Breadboard/Perfboard proof (desk on), PCB-only (desk off), Mixed (per-variant). Write `hwb.yaml` `build_medium`/`desk` and starter variant accordingly; include values in the kickoff prompt. |
| **Workspace Settings** | Defaults: adapters, git policy, verification mode, variant, actor, strictness, tools, retention. | Add default build medium + default desk mode for new projects (same selectable-card pattern). Machine-local only. |
| **Project configuration** | Files only; no project YAML editor in workspace. | Project-level config card (Home or a project settings surface) showing project defaults + effective per-variant medium/desk/assembly with source (`inherited` vs `override`), writing `hwb.yaml`/variant `meta` via token-protected API. |
| **Project card / sidebar / Home** | No build/layout badges; Home CTA always "Open Bredbord"; stage table always includes Bredbord. | Badges: `PCB-only`, `Breadboard`, `Perfboard`, `Mixed`. Home CTA becomes "Open PCB & fab" (or Schematic) for PCB-only. Bredbord/Bench nav de-emphasized or hidden for skip variants (see Q3). |
| **+ New variant dialog** | id/name/from/copy layout; `meta.layout` stripped on copy. | Add medium + desk mode selectors: **inherit project default** (default), desk/PCB-only, breadboard/perfboard/pcb. Show what the new variant will inherit. |
| **Bredbord page** | Intentional empty state for `deskLayoutMode === 'skip'`; copy hardcodes `meta.layout: netlist`. | Keep empty state; copy names the effective source (project default / variant override) and links to Project config + Schematic/PCB. No iframe. |
| **Bench page** | Always mounts the 3D desk iframe/probes even for skip variants. | Respect effective desk mode. Option A: checklist-only mode (scenario guide + measurement log, no desk pane). Option B: same empty state as Bredbord. Decide in Q3. |
| **Home stage table / status** | Bredbord row can show `needs` for a PCB-only project. | Bredbord stage shows `skipped (PCB-only)`/n/a, or row is folded into PCB/EDA; status/`hwb context` expose effective mode. |
| **BOM / validate / audit** | `BOM_BREAKOUT_ON_PCB` uses project global medium. | Use effective per-variant medium; new lint codes for missing overrides/modules/assembly declarations; `BUILD_MEDIUM_UNSET`/layout source in audit/context. |
| **Variant config → agent** | Cold agents discover rules from variant YAML only. | `hwb context`, `status`, prime/skills print effective build medium, desk mode, assembly strategy and override sources. |
| **Direct `/app/` desk URL** | Already shows skipped warning for `meta.layout: netlist`. | Resolve effective mode (project default included); same warning. |

### Where the implementation will touch (after decisions)

- Engine/harness: `src/engine/compile/intent/desk-policy.ts` (or a resolution helper taking manifest
  defaults), `src/harness/project-registry.ts` (`scanVariants` currently reads only circuit doc),
  `src/harness/project.ts` (manifest schema/validate/context/scaffold), `src/harness/audit.ts`,
  `src/engine/compile/pipeline.ts`, `src/harness/bom.ts` + `bom-extras.ts` (per-variant medium),
  `src/harness/modules.ts`, `src/harness/variants.ts`, `scripts/hwb.ts` (`project new` flags).
- Workspace: `src/shared/workspace-settings.ts`, `src/shared/workspace-types.ts`,
  `src/harness/workspace/projects.ts` + `read-model.ts` + `commands.ts`,
  `scripts/vite-workspace-api.ts`, `src/workspace/pages/{kickoff,settings,home,bredbord,bench,pcb,projects}.ts`,
  `src/workspace/shell.ts`, `src/workspace/ui.ts` (kickoff prompt), `src/shared/urls.ts` if nav
  changes.
- Docs: `docs/conventions/{hwb-yaml,circuit-desk,bom,modules,kickoff-questionnaire}.md`,
  `docs/workbench/workspace-frontend.md`, templates/skills. Tests for resolution precedence, mixed
  projects, scaffold, Bench/Bredbord empty states, per-variant BOM warning.

---

## 5. Decision session — DS-4 (QCM)

Reply with letters (`1A 2A 3B 4A 5A 6A`) or `all recommended`. Each question links to local canon.
Recommended options are defaults to confirm, not silently assumed decisions.

### Q1. Where should "PCB-only" be declared?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Project default in `hwb.yaml` (e.g. `desk: skip` / `build_medium: pcb`) inherited by variants, with per-variant override in `circuits/<variant>.yaml` `meta` | One-line single-medium project; mixed Clocker-style repos still work; backward compatible | Needs resolution helper + every consumer (registry, LVS, UI) updated to resolve effective config |
| B | Per-variant only (`meta.layout: netlist` on each variant) | No new schema; explicit per variant | Doesn't answer "declare a project PCB-only"; easy to forget on new/copied variants |
| C | Hard project mode (`pcb_only: true`); desk variants forbidden in that project | Very explicit; no accidental desk | Mixed projects (Clocker) need a second project or cannot mix; duplicates netlist/BOM machinery |
| D | Other — describe your own choice | | |

**Recommended: A** — [docs/conventions/circuit-desk.md](../conventions/circuit-desk.md) already
notes `meta.layout: netlist` is per-variant today because of mixed repos; adding project defaults
solves single-medium projects without breaking that.

### Q2. Should `build_medium: pcb` automatically mean "desk skipped"?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Yes: effective medium `pcb` derives desk skip unless a variant explicitly overrides (`meta.layout: desk`/`meta.desk: auto`) | One setting declares PCB-only; matches user intent; existing `meta.layout: netlist` stays compatible | A PCB project that wants breadboard proof must set a variant override (which is semantically right: that's a breadboard build) |
| B | No: keep `build_medium` for BOM/assembly only; desk mode is a separate explicit field everywhere | Clean separation of concerns | Two settings to remember for the common PCB-only case; easy to end up with PCB medium + desk still on |
| C | Only for newly scaffolded projects (old projects unchanged unless edited) | Zero behavior change risk | Confusing: two rules depending on project age |
| D | Other | | |

**Recommended: A** — with explicit override as the escape hatch. (If Q2 = B, still add project-level
`desk: skip` so there is a project default.)

### Q3. What should the workspace do for PCB-only variants/pages?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Hide/de-emphasize Bredbord in nav for PCB-only variants, make Home CTA open PCB/Schematic, direct URLs show an intentional empty state on **both** Bredbord and Bench; Bench becomes a checklist-only guide (no 3D desk pane) when debug scenarios exist | Honest pages; still supports physical bench logging on a real PCB; direct links don't break | Checklist-only Bench is a small new rendering branch |
| B | Keep the pages in nav; **both** Bredbord and Bench show the same intentional empty state (Bench skipped entirely) | Simpler; no desk anywhere for PCB-only | Loses bench measurement logging for PCB builds; user must use notes/events |
| C | Hide Bredbord only; leave Bench fully as-is with live desk | Smallest change | Current inconsistency (the reported issue): Bench still embeds a desk that cannot work |
| D | Other | | |

**Recommended: A** — see [workspace-frontend.md](../workbench/workspace-frontend.md) (Bredbord vs
Bench) and [circuit-desk.md](../conventions/circuit-desk.md). Note: if PO prefers minimal scope,
**B + Bench empty state** is the smallest honest fix.

### Q4. How should SMD-on-breakout be configured?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Keep `modules/` + BOM extras; add per-variant `meta.assembly.smd: direct\|breakout\|mixed` + optional `breakouts` list and part-level `module: <id>` link; validate module/BOM/ref consistency; keep chip-pin→pad landing optional | Matches existing Clocker data; makes the strategy explicit and checkable; modest schema/validator work | Pin numbering between PCB and breakout variants is still authored per variant; chip-pin parity check is later work |
| B | Keep conventions only (no new schema), just fix per-variant build medium and docs/UI copy | Smallest change | Cannot validate "SMD via BOB" declaration; easy to miss BOM/module link; doesn't answer config question |
| C | Full derived chip-pin ↔ pad ↔ leg bridge now (structured `mounts` required, validator composes locks + module + netlist and cross-checks PCB vs breakout variants) | Strongest grounding; catches pin-layer mistakes | Larger slice; depends on human-locked pinouts/module landing evidence existing; blocks near-term UX |
| D | Other | | |

**Recommended: A** — [modules.md](../conventions/modules.md) and [bom.md](../conventions/bom.md)
already define the pieces; A closes the declaration/validation gap. C can follow as a second slice.

### Q5. How should mixed-medium projects (Clocker) resolve build medium?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Project `build_medium` is the default; variant `meta.build_medium` overrides per variant; BOM/assembly checks use effective variant medium | Fixes Clocker's false `BOM_BREAKOUT_ON_PCB`; no new enum; natural inheritance | A variant that forgets its override inherits the project medium (validator can flag when desk/extras disagree) |
| B | Add project `build_medium: mixed`; require every variant to declare its own medium and reject inherited use | Explicit for mixed repos | New enum value affects schema/audit/UI; more friction for simple projects |
| C | Keep build medium project-global only; disallow BOM extras outside a project of that medium | No resolution logic | Clocker mixed project stays broken/misleading; contradicts the reference project's actual use |
| D | Other | | |

**Recommended: A** — Clocker is the concrete test case (`hwb validate` currently warns on
`clocker-perma-full-2x` BOM rev `2026-12-18-b` `BOB1 kind: breakout` solely because project
`build_medium: pcb`).

### Q6. Where should humans edit project/variant build config?

| Option | Reference | Pros | Cons |
| --- | --- | --- | --- |
| **A (recommended)** | Kickoff + Settings defaults + New-variant dialog for creation; a Project configuration card on Home (or project settings surface) editing `hwb.yaml` + variant `meta` with effective-value preview | Answers "more project configuration" without hand-editing YAML; files stay source of truth; logs tool/decision events | New UI + token-protected write API + desk-pinned YAML preservation care |
| B | A dedicated per-project Settings tab (workspace Settings stays machine-global) | Clear home for project-wide values | Extra navigation surface; needs new page/route |
| C | Display-only in workspace (badges/summary); humans/agents edit YAML files directly | No write API risk; smallest scope | User still cannot declare it from the UI; less discoverable |
| D | Other | | |

**Recommended: A** — keep machine-local defaults in Settings; project config belongs to the project
(files-first).

---

## 6. Acceptance criteria once decided

- A single project-level setting makes a new project PCB-only; starter variant inherits it; no
  variant YAML edit needed. Mixed projects (Clocker) resolve per variant with no false
  `BOM_BREAKOUT_ON_PCB`.
- Kickoff/Settings/New-variant/Project config all agree on inheritance and show effective values.
- Bredbord **and** Bench both handle PCB-only honestly (empty state or checklist-only per Q3);
  Home CTA/nav/badges/stage row no longer send the user to a desk that does not apply.
- SMD-on-breakout declaration is structured, validated against `modules/` + variant BOM + circuit
  refs, and documented; PCB-only with direct SMD footprints remains the default flow.
- `hwb validate --strict`, tests, `hwb context`/`status`, and conventions/template/skills are updated;
  no existing project becomes invalid (Clocker's false warning disappears).

## 7. Non-goals / later

- Full derived chip-pin ↔ adapter-pad ↔ leg cross-variant equivalence (Q4 option C) — later slice.
- Auto-generating a breakout variant from a PCB netlist (changing pin numbering automatically) —
  not planned; keep explicit authoring + validation.
- In-app kickoff questionnaire / agent chat — workspace stays file-backed; kickoff options are
  plain project config, not a product interview.
