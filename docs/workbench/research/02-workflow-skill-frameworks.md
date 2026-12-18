---
date: 2026-12-17
lane: workflow-skill-frameworks
title: Frameworks that ship workflows to agents as skills, rules, commands, templates and a directory structure
repos_inspected: 9
resources_read: 13
method: shallow clones in /tmp/hw-bench (read only, nothing installed or executed), gh API metadata, web fetch of primary docs
---

# Workflow and skill frameworks for agents: benchmark for the Hardware Workbench

## TL;DR

The frameworks that hold up best put deterministic code behind short skills. OpenSpec's skills mostly run `openspec status --json` / `openspec instructions --json` and obey what comes back. BMAD v7's `SKILL.md` is a 19-line stub that runs a Python renderer. Beads' agent instructions are "run `bd prime`, then `bd ready`". spec-kit's commands start by running a script that returns paths as JSON. Workflows that rely only on prose (checklists the model ticks itself, capitalized "iron laws") are exactly where Böckeler saw agents ignore or over-apply instructions. For the Workbench this argues for:

- one `hwb` CLI, with a thin MCP wrapper, that answers "what is next" and "is this valid";
- skills that are short stubs calling it, plus a fixed project tree of typed YAML/JSON artifacts;
- a rule that every hard lesson (like the optocoupler pin map) becomes a check, not a note. This is compound-engineering's "cheapest durable form".

On storage, keep files in git as the only source of truth. SQLite (`node:sqlite`) should be at most a gitignored index that can be rebuilt from those files. Beads ran exactly the "SQLite cache plus JSONL in git" design from Oct 2025 to Feb 2026. Its changelog records deleted issues resurrected by git merges, tombstones, and merge-driver field drift. It then deleted about 7,634 lines of JSONL sync code and moved to Dolt, a version-controlled SQL database. A single-user hardware project does not need that machinery.

## 1. Repos inspected

All nine requested repos were cloned and read. `steveyegge/beads` now redirects to `gastownhall/beads`. Stars and dates come from `gh repo view` on 2026-12-17.

| Repo | What it is | License | Last push / latest release | Stars |
|---|---|---|---|---|
| [github/spec-kit](https://github.com/github/spec-kit) | Python CLI (`specify`) that writes slash commands/skills, templates and scripts into a project for "spec-driven development" | MIT | 2026-12-17 / v1.5.1 (2026-12-15) | 156k |
| [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | Persona-based agile method (analyst, PM, architect, PO, dev) as 32 skills, with Python scripts and TOML config | MIT | 2026-12-17 / v7.2.1 (2026-12-07) | 57k |
| [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) | Node CLI plus skills; specs and change proposals with delta specs, validator, archive | MIT | 2026-12-17 / v2.4.1 (2026-12-12) | 77k |
| [buildermethods/agent-os](https://github.com/buildermethods/agent-os) | Bash installer plus 5 commands to discover, index and inject coding standards; shapes specs in plan mode | MIT | 2026-10-07 / v3.0.0 (2026-01-20) | 5.7k |
| [EveryInc/compound-engineering-plugin](https://github.com/EveryInc/compound-engineering-plugin) | 39-skill plugin: brainstorm, plan, work, review, "compound" lessons into durable forms; ships to 14 hosts | MIT | 2026-12-17 / v3.41.0 (2026-12-15) | 26k |
| [obra/superpowers](https://github.com/obra/superpowers) | 15 process skills (brainstorm, plans, TDD, subagent execution, verification) bootstrapped by a SessionStart hook | MIT | 2026-12-16 / v7.1.0 (2026-12-12) | 340k |
| [anthropics/skills](https://github.com/anthropics/skills) | Anthropic's 19 example skills (pdf, docx, xlsx, skill-creator, mcp-builder) and a plugin marketplace file | Apache-2.0 per skill (no root license) | 2026-12-17 / no releases | 209k |
| [eyaltoledano/claude-task-master](https://github.com/eyaltoledano/claude-task-master) | Task graph in `tasks.json`, MCP server with 34 tools; calls LLMs itself to parse PRDs and expand tasks | MIT + Commons Clause | last commit on `main` 2026-04-23 / 0.43.1 (2026-03-31) | 29k |
| [gastownhall/beads](https://github.com/gastownhall/beads) (was steveyegge/beads) | Go CLI `bd`: dependency-aware issue graph and memory for agents, stored in Dolt | MIT | 2026-12-17 / v1.4.0 (2026-12-10) | 30k |

---

### 1.1 github/spec-kit

**Installed layout** (from `docs/upgrade.md`, `docs/quickstart.md`, `templates/commands/specify.md`, `templates/commands/plan.md`, `src/specify_cli/`):

```text
project/
├── .specify/
│   ├── memory/constitution.md        # human-owned project principles ("constitution")
│   ├── templates/                    # spec/plan/tasks/checklist templates (managed)
│   │   └── overrides/                # project-local overrides (human)
│   ├── scripts/{bash,powershell,python}/   # create-new-feature, setup-plan, setup-tasks,
│   │                                       # check-prerequisites, resolve-template (managed)
│   ├── init-options.json             # integration + feature numbering choice
│   ├── integration.json
│   ├── feature.json                  # pointer to the ACTIVE feature directory (agent-written)
│   ├── extensions.yml                # registered before_*/after_* hooks
│   └── extensions/ presets/          # installed add-ons
├── .claude/skills/speckit-*/SKILL.md # or .cursor/skills/, .agents/skills/, .github/skills/ ...
└── specs/NNN-short-name/             # agent-written, human-reviewed
    ├── spec.md                       # what/why; max 3 [NEEDS CLARIFICATION] markers
    ├── checklists/requirements.md    # spec-quality checklist the agent fills
    ├── plan.md  research.md  data-model.md  quickstart.md  contracts/
    └── tasks.md                      # "- [ ] T001 [P] [US1] ..." checkboxes
```

**Workflow mechanics**
- Nine core commands in `templates/commands/`: `constitution`, `specify`, `clarify`, `plan`, `tasks`, `analyze`, `checklist`, `implement`, `converge`. Each is Markdown with YAML frontmatter. `handoffs:` lists the suggested next commands, and `scripts:` (sh/ps/py) names the helper the agent must run first. For example, `specify.md` runs `scripts/bash/resolve-template.sh spec-template --json` and writes the result to `spec.md`.
- The next step is suggested, not computed. Every command ends with a "Completion Report" that names the next phase. The active feature is whatever `.specify/feature.json` points to, not the git branch (`docs/quickstart.md:28`).
- Gates are mostly in the prompts. The spec-quality checklist is re-validated by the model up to 3 times, and the plan template has "constitution gates". There is also a declarative workflow: `workflows/speckit/workflow.yml` runs specify → `type: gate` (approve/reject, `on_reject: abort`) → plan → gate → tasks → implement.
- Extension hooks live in `.specify/extensions.yml`. The command prompt tells the agent to read the YAML and print `EXECUTE_COMMAND: <hook>`, so hook dispatch depends on the model following prose (`specify.md` lines 25–58).
- `analyze` is a read-only cross-artifact consistency check judged by the LLM. `converge` compares code against spec, plan and tasks, and appends any missing work to `tasks.md`.

**Where code backs the prose**
- Scripts compute feature numbering, paths and template composition. Presets layer templates with `replace`, `wrap`, `prepend` and `append` strategies, and `specify artifact list --json` shows the resulting stack (`docs/overview/artifacts.md`).
- `src/specify_cli/integrations/manifest.py` records a SHA-256 hash for every installed file. Uninstall removes only files whose hash still matches. `specify integration upgrade` stops on locally edited files unless `--force` is passed.
- `specify mcp` is an experimental, read-only stdio MCP server exposing artifact and workflow listing.

**Portability and updates.** There are 43 integration folders in `src/specify_cli/integrations/`. The Cursor integration writes `.cursor/skills/speckit-<name>/SKILL.md` and maps canonical hook events to `.cursor/hooks.json` names (`cursor_agent/__init__.py`). The CLI updates with `specify self upgrade`, and project files with `specify integration upgrade <key>`. These never touch `specs/` or the constitution.

**Size.** The command prompts run from 1,120 words (`plan.md`) to 2,994 words (`checklist.md`).

**Steal**
- A pointer file for the active unit of work (`feature.json`).
- Helper scripts that return paths and context as JSON.
- A hash manifest of installed files.
- Layered template overrides.
- A hard cap on open questions (max 3 `[NEEDS CLARIFICATION]`).
- Workflow gates declared in YAML.

**Avoid**
- Hook dispatch that depends on the model reading YAML.
- Checklists that the same model writes and grades as the only gate.
- Many overlapping Markdown files per feature (Böckeler, §2.12).

### 1.2 Fission-AI/OpenSpec

**Installed layout** (`docs/getting-started.md`, `docs/concepts.md`, `docs/supported-tools.md`):

```text
project/
├── openspec/
│   ├── config.yaml                       # project context, default schema (human)
│   ├── specs/<capability>/spec.md        # CURRENT behavior; changed only via archive
│   └── changes/
│       ├── <change-id>/                  # one folder per change (agent-written, human-reviewed)
│       │   ├── .openspec.yaml            # schema, created, skip_specs, retire_capabilities
│       │   ├── proposal.md  design.md  tasks.md
│       │   └── specs/<capability>/spec.md   # DELTA: ADDED/MODIFIED/REMOVED/RENAMED Requirements
│       └── archive/YYYY-MM-DD-<change-id>/   # moved here by `openspec archive`
└── .claude/skills/openspec-*/SKILL.md    # .agents/skills/ for Codex; opsx-* command files per tool
```

**Workflow mechanics**
- The workflow is data. `schemas/spec-driven/schema.yaml` lists artifacts with `id`, `generates`, `template`, `instruction` and `requires` (proposal → specs + design → tasks), plus `apply.requires: [tasks]` and `apply.tracks: tasks.md`. Projects can define their own schemas.
- The CLI decides what comes next (`docs/agent-contract.md` §4.4–4.6):
  - `openspec status --change X --json` returns each artifact as `done|ready|blocked|skipped`, in dependency order. "The first `ready` entry is the artifact to write next."
  - `openspec instructions <artifact> --json` returns the instruction, template, dependencies and `unlocks`.
  - `openspec instructions apply --json` returns the tasks with done flags and an overall state: `blocked`, `all_done` or `ready`.
- Skills are wrappers around the CLI. Skill frontmatter says `allowed-tools: Bash(openspec:*)` (`skills/openspec-propose/SKILL.md`). The propose skill sets a hard "planning boundary": write planning artifacts only, then stop.
- Errors share one envelope: `{severity, code, message, target, fix}` plus `recovery: agent|user`, so the skill knows whether to self-repair or stop.

**Where code backs the prose**
- `openspec validate [--strict]` checks specs and changes against Zod schemas (`src/core/schemas/spec.schema.ts`, `change.schema.ts`) and a Markdown parser (`src/core/parsers/`).
- The rules include "Requirement must contain SHALL or MUST", "at least one scenario" and "Change must have at least one delta", plus task-numbering and checkbox checks (`src/core/validation/`). The command emits a JSON report and exits 1 when anything fails.
- `openspec archive` merges delta specs into `openspec/specs/` by matching requirement names. It refuses with codes such as `archive_tasks_incomplete`.

**Portability.** OpenSpec supports 30+ tools. The invocation differs per host: `/opsx:propose`, `/opsx-propose`, `@opsx-propose`, `$openspec-propose`. A table in `docs/supported-tools.md` exists just to explain this.

**State and sharing.** All state is files. "Stores" (beta) put the `openspec/` tree in a separate git repo shared by several code repos.

**Size.** The 13 skills run from 1,881 to 3,499 words; `schema.yaml` alone is 2,300 words.

**Steal**
- Workflow as a dependency graph of artifacts in a schema file.
- A `status --json` that names the next artifact.
- Delta specs plus a deterministic archive into the current-truth tree.
- A validator with stable error codes and one-line fixes.
- A published "agent contract" for the JSON shapes.

**Avoid**
- Markdown used as a data format with brittle rules. The schema itself warns: "Scenarios MUST use exactly 4 hashtags ... Using 3 hashtags or bullets will fail silently."
- Skills that grow long because they encode CLI edge cases (store selection, legacy fallbacks).

### 1.3 bmad-code-org/BMAD-METHOD (v7)

**Installed layout** (`docs/reference/configuration.md`, `tools/ticket-tree-rules.md`, `docs/_STYLE_GUIDE.md`):

```text
project/
├── _bmad/
│   ├── config.toml                      # setup answers (committed)
│   ├── custom/config.toml               # team overrides (committed, human)
│   ├── custom/config.user.toml          # personal overrides (gitignored)
│   ├── custom/<skill>.toml, rules.toml, facilitate-templates/   # never touched by updates
│   ├── scripts/render_skill.py  resolve_config.py  resolve_customization.py ...
│   └── method/scripts/tickets.py  spec_lint.py
├── _bmad-output/                        # core.output_folder
│   ├── initiative-<slug>/
│   │   ├── initiative-<slug>.md  .memlog.md
│   │   └── tickets/tickets.toml  epic-<slug>/  story-<slug>.md  story-<slug>-plan.md
│   └── backlog/
├── .claude/skills/bmad-*/ (or .agents/, .cursor/)
└── AGENTS.md                            # optional, via bmad-project-context
```

**Workflow mechanics**
- `skills/method/bmad-build/SKILL.md` is 19 lines long. It runs `uv run _bmad/scripts/render_skill.py --project-root ... --skill ... --require-version 2`.
- The renderer merges up to 7 TOML layers (`docs/reference/configuration.md`) into `workflow.md`, a template with `{% if ... %}{{ halt(...) }}` guards, and prints the result. The agent follows that printed workflow and stops on `HALT:`.
- Workflows are split into step files (`step-01-clarify-and-route.md` … `step-05-present.md`), with the instruction "Just-In-Time Loading: Only load the current step file".
- Routing is metadata. Each skill's `bmod.toml` has `[skill.help]` with `phase`, `when`, `not_when`, `writes` and `after`, which the `bmad` help agent reads to suggest what to run next.
- `tickets.py` (3,967 lines) handles `next|status|trace|find|mark|mirror|note|add|move` over a ticket tree made of Markdown frontmatter plus `tickets.toml`. It returns one JSON object and exits 0 (ok), 1 (malformed tree) or 2 (forbidden).

**Where code backs the prose**
- `tickets.py trace` checks that every declared `REQ-`/`CAP-`/`INV-`/`OKR-` ID is covered and that no `covers` link dangles. It also checks that `context:` paths exist and that plans carry the story IDs verbatim.
- `spec_lint.py` (506 lines) lints for EARS clause shape and ASD-STE100 clarity. It is advisory by default; `--fail-on-findings` makes it a CI gate.
- The rules state who may write each status. Only the user, through `tickets.py mark`, sets `done`; "No skill moves a ticket past `built`" (`tools/ticket-tree-rules.md`).
- `memlog.py` keeps an append-only decision log: one OS append write per line, no edit or delete command, and no "complete" flag.
- On the repo side, `tools/validate_skills.py` and `validate_file_refs.py` check the skills, and `bmad-eval/scripts/run_evals.py` and `run_triggers.py` evaluate them.

**Install and update.** Install with `npx bmad-method install -m method -t claude-code -y`, with `npx skills add bmad-code-org/BMAD-METHOD/skills/method --skill '*'`, or through the plugin marketplaces for Claude Code, Codex, Copilot, Qwen and Cursor. It needs `uv` and Node 22+. Updates never touch `_bmad/custom/`. Moving from v6 to v7 needs `bmad migrate`.

**Steal**
- A thin `SKILL.md` that calls a renderer, so customization is merged by code rather than by the model.
- A `next`/`trace` oracle that reads the file tree.
- Requirement and invariant IDs carried verbatim through specs, plans and tickets.
- A table of who is allowed to write which status, with human-only `done`.
- An append-only memlog.

**Avoid**
- The weight: personas, 7 config layers and a v6→v7 migration.
- A Python plus `uv` runtime for a TypeScript project.

### 1.4 buildermethods/agent-os (v3)

**Installed layout** (`scripts/project-install.sh`, `commands/agent-os/shape-spec.md`):

```text
~/agent-os/                                  # base install = a clone of the repo
  config.yml  profiles/<name>/...  commands/agent-os/*.md  scripts/
project/
├── agent-os/
│   ├── standards/<area>/<name>.md           # human-curated conventions
│   ├── standards/index.yml                  # generated by the installer; descriptions by /index-standards
│   ├── product/mission.md roadmap.md tech-stack.md
│   └── specs/YYYY-MM-DD-HHMM-<slug>/plan.md shape.md standards.md references.md visuals/
└── .claude/commands/agent-os/{discover-standards,index-standards,inject-standards,plan-product,shape-spec}.md
```

**Workflow mechanics**
- There are five commands.
- `shape-spec` refuses to run outside plan mode. Its plan always has "Task 1: Save spec documentation", so the shaping work is written to disk before any code.
- `inject-standards` reads `index.yml` and suggests the standards that apply.
- `sync-to-profile.sh` copies project standards back into a reusable base profile.

**State and code.** Everything is Markdown and YAML. The only code is the bash installer and sync script; nothing validates the documents.

**Notable.** The v3.0 changelog (2026-01-20) retired `write-spec`, `create-tasks`, `implement-tasks` and `orchestrate-tasks` because "Claude Code's plan mode, extended thinking, and improved models now handle much of the scaffolding". The framework shrank to its standards library.

**Steal**
- A standards library with a generated index.
- A project → profile sync, which suits a reusable hardware parts and lessons library.
- Dropping phases the host agent already does well.

**Avoid**
- Claude-only assumptions: it installs only to `.claude/commands` and relies on the AskUserQuestion tool.
- No validation at all.

### 1.5 EveryInc/compound-engineering-plugin

**Installed layout** (`README.md`, `skills/ce-compound/SKILL.md`, `CONCEPTS.md`):

```text
project/
├── .compound-engineering/config.yaml      # docs_root etc. (committed); config.local.yaml gitignored
├── compound.yaml                          # optional `uses:` Compound Packs (path or ref-pinned git URL)
├── CONCEPTS.md                            # glossary, grows as lessons are captured
├── CODING_STANDARDS.md                    # optional, human-owned
└── docs/                                  # or <docs_root>
    ├── brainstorms/  plans/
    └── solutions/<category>/<lesson>.md   # learnings with schema'd frontmatter
plugin: skills/<name>/{SKILL.md, references/, scripts/, assets/}  (39 skills, 2,387 SKILL.md lines total)
host manifests: .claude-plugin .cursor-plugin .codex-plugin .grok-plugin .kimi-plugin .devin-plugin ...
```

**Workflow mechanics**
- The pipeline is ideate → brainstorm → plan → work → review → compound (`CONCEPTS.md`, "Pipeline").
- Each skill has an "outcome spine": the result, the done condition, the safe failure direction, and the facts the agent cannot derive from the repo.
- Detail moves into `references/*.md` behind "load stubs". A load stub names what the reference holds and what goes wrong if it is skipped, so reading it is required rather than optional.

**Where code backs the prose**
- `skills/ce-compound/references/form.md` picks the cheapest durable form for a lesson, in this order:
  1. One owner and one way (reported, not done by the skill).
  2. **A check.** A test or lint rule is kept only after it has been seen to pass on the current tree and fail on the defect's shape in a throwaway copy.
  3. A line in `CODING_STANDARDS.md`.
  4. A learning document, and only then.
- `scripts/validate-frontmatter.py` catches YAML that parsers silently truncate.
- `references/schema.yaml` defines bug and knowledge tracks with required fields.
- `scripts/validate-doc-claims.py` and `packs-resolve.py` back the remaining steps.

**Install and update.**
- The plugin installs through native plugin manifests on 14 hosts (Claude Code, Cursor and Codex marketplaces, Grok, Kimi, Cline and others).
- The rule for the install manifest: "a Writer never claims a path it did not write". User-replaced paths are preserved on reinstall.
- The "host prompt budget" concept warns that hosts silently truncate long skill bodies, keeping the beginning. Content that must survive therefore goes first.

**Steal**
- The lesson ladder (one way → check → standard → note). It maps directly onto the optocoupler incident.
- Outcome spine and load stubs.
- A write boundary: only the orchestrator writes product files; subagents write to scratch.
- Schema'd learnings under `docs/solutions/`.

**Avoid**
- 39 skill names in every session's context.
- A converter layer per host.

### 1.6 obra/superpowers

**Installed layout.** It is a global plugin; it creates no project scaffold. Its skills write:

```text
docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md
docs/superpowers/plans/YYYY-MM-DD-<feature-name>.md
plugin: skills/<15 skills>/SKILL.md (+ references/, scripts/, prompt files)
        hooks/hooks.json         # Claude Code: SessionStart matcher "startup|clear|compact"
        hooks/hooks-cursor.json  # Cursor: sessionStart
        hooks/session-start      # prints using-superpowers/SKILL.md as session context
```

**Workflow mechanics**
- A hook injects `skills/using-superpowers/SKILL.md` at session start and after compaction. That skill orders: "If you think there is even a 1% chance a skill might apply ... you ABSOLUTELY MUST invoke the skill".
- Process skills (brainstorming, systematic-debugging) run before implementation skills.
- `writing-plans` → `subagent-driven-development` uses a fresh implementer subagent per task, then a review for spec compliance and code quality after each task, then a whole-branch review.
- `verification-before-completion` maps each claim to the evidence it needs. For example, "Tests pass" requires test output with 0 failures, and "Agent completed" requires a VCS diff showing the changes.

**Where code backs the prose**
- `tests/skill-size/test-skill-size.sh` fails any `SKILL.md` of 20,000 bytes or more, because Claude Code re-attaches invoked skills truncated after compaction (issue #2481 cited in the script).
- `tests/skill-layout/` checks that no dev files sit inside skills, and there are per-host install tests.
- `writing-skills` treats skill authoring as TDD: run a pressure scenario with a subagent without the skill, watch it fail, then write the skill.

**State.** Markdown plans only.

**Steal**
- Re-injecting a primer on `compact`.
- The claim → required-evidence table.
- A CI test on skill size.
- Pressure-testing skills against a baseline.

**Avoid**
- Enforcement through capitals and threats ("EXTREMELY-IMPORTANT", "YOU DO NOT HAVE A CHOICE"). It is untestable, and it costs context in every session.

### 1.7 anthropics/skills (Agent Skills reference implementation)

**Repo layout.**
- `skills/` holds 19 skills, and `template/SKILL.md` is the starting template.
- `spec/agent-skills-spec.md` now only points to agentskills.io.
- `.claude-plugin/marketplace.json` groups the skills into plugins (`document-skills`, `example-skills`, `claude-api`).

**Workflow mechanics: the PDF form skill**
- `skills/pdf/` holds `SKILL.md`, `FORMS.md`, `REFERENCE.md` and 8 scripts. `FORMS.md` opens with "CRITICAL: You MUST complete these steps in order", and the steps are:
  1. `check_fillable_fields.py` decides between two branches.
  2. `extract_form_field_info.py` or `extract_form_structure.py` writes JSON.
  3. The agent writes `fields.json` with bounding boxes.
  4. `check_bounding_boxes.py` fails on intersecting or undersized boxes.
  5. `create_validation_image.py` renders an overlay that the agent inspects visually.
  6. Only then is the form filled.

**Other skills with real code**
- `skill-creator/scripts/` has `quick_validate.py` (an allowlist of frontmatter keys) and `run_eval.py`, `run_loop.py`, `improve_description.py`, `aggregate_benchmark.py`. Grader, comparator and analyzer prompts live in `agents/`.
- `mcp-builder/scripts/evaluation.py` evaluates MCP servers.

**Steal.** The PDF pattern almost exactly: extract with a script → agent writes structured JSON → script validates geometry and consistency → render an image for a visual check → act. For a pin map, read "datasheet pin table" for "form fields" and "breakout legs" for "entry boxes".

**Avoid.** Nothing structural. The README says the skills are "for demonstration and educational purposes only".

### 1.8 eyaltoledano/claude-task-master

**Installed layout** (repo's own `.taskmaster/`, `docs/task-structure.md`, `README.md`):

```text
project/
├── .taskmaster/
│   ├── config.json               # model roles main/research/fallback, defaults
│   ├── state.json                # currentTag, branchTagMapping
│   ├── tasks/tasks.json          # { "<tag>": { "tasks": [ {id,title,description,status,
│   │                             #   dependencies,priority,details,testStrategy,subtasks} ] } }
│   ├── tasks/task_001_<tag>.txt  # generated per-task text files
│   ├── docs/prd.txt              # input PRD (human)
│   └── templates/example_prd*.md
├── .cursor/rules/taskmaster/{taskmaster.mdc, dev_workflow.mdc}   .cursor/mcp.json
├── .kiro/steering/*.md  .kiro/hooks/*.kiro.hook  .claude/commands/ ...
```

**Workflow mechanics.** PRD → `parse-prd` → tasks → `analyze-complexity` → `expand` → `next` → `set-task-status`.
- The MCP server has 34 tool files in `mcp-server/src/tools/`.
- `TASK_MASTER_TOOLS=core|standard|all` loads 7, 14 or all tools to cut the token cost of tool schemas (`tool-registry.js`).
- `validate-dependencies` and `fix-dependencies` are deterministic.
- Tags separate task lists per branch or context.

**The difference from the other eight.** Task Master calls LLMs itself (`parse-prd`, `expand`, `analyze-complexity`, `research`). It needs provider API keys, or the Claude Code/Codex CLI as a provider, plus model config in `.taskmaster/config.json`. That is "pipeline inside the tool", the opposite of harness-first.

**Steal**
- A JSON task graph where every task carries a `testStrategy`.
- A deterministic `next`.
- Tiered MCP tool sets.

**Avoid**
- Its own LLM calls and API keys.
- Coupling to a hosted product (`hamster.mdc`, exported "briefs" in `state.json`).
- The Commons Clause license.
- Activity on `main` has slowed: the last commit there is 2026-04-23.

### 1.9 gastownhall/beads (formerly steveyegge/beads)

**Installed layout today** (`README.md`, `docs/architecture/index.md`, `docs/getting-started/ide-setup.md`):

```text
project/
├── .beads/
│   ├── embeddeddolt/  (server mode: dolt/)   # Dolt database = source of truth
│   ├── config.yaml  metadata.json
│   ├── issues.jsonl                          # passive export "for viewers and interchange"
│   ├── interactions.jsonl                    # audit log of status/assignee/priority changes
│   └── formulas/
├── AGENTS.md / CLAUDE.md                     # managed beads section with hash/version markers
├── .claude/settings.json                     # SessionStart → bd prime --hook-json
└── .cursor/rules/beads.mdc  .cursor/hooks.json  .agents/skills/beads/
sync: bd dolt push / bd dolt pull  →  refs/dolt/data on the existing git remote
```

**The SQLite ↔ JSONL ↔ git history** (`CHANGELOG.md`, README at tag v0.20.1 fetched via `gh api`):

| Version (date) | Storage design |
|---|---|
| 0.1.0 | SQLite only |
| 0.9.0 (2025-10-12) | "Switched to JSONL as source of truth (from binary SQLite). SQLite database now acts as ephemeral cache." Export sorted by ID "for consistent git diffs". Import with collision detection and ID remapping. |
| 0.9.8 (2025-10-16) | Daemon mode and `bd sync` git integration |
| 0.20.1 README | "Each machine has a local SQLite cache (`.beads/*.db`, gitignored). Source of truth is JSONL (`.beads/issues.jsonl`, committed to git). SQLite → JSONL after CRUD operations (5-second debounce), JSONL → SQLite when JSONL is newer (e.g., after `git pull`)." Optional pre-commit and post-merge git hooks. Hash IDs (`bd-a1b2`) replace sequential IDs, which collided across branches. |
| 0.25.1 (2025-11-25) | "Zombie Resurrection Prevention: stale clones can no longer resurrect deleted issues ... Prevents git's 3-way merge from re-adding issues that were deleted elsewhere". `deletions.jsonl` is replaced by inline tombstones. Later entries: "CRITICAL: Dependency resurrection bug"; "Merge driver field drift" (#1480–#1482). |
| 0.50.0 (2026-02-14) | Dolt becomes the default backend. "Removed JSONL sync layer ... (~7,634 lines)". |
| 0.56.0 (2026-02-23) | "The entire JSONL-based sync system (`bd sync`, git-portable mode, belt-and-suspenders mode) has been removed." |
| 0.58.0 (2026-03-02) | "Beads Classic SQLite backend ... removed. Dolt is the only backend." |
| 1.4.0 (2026-12-10) | Current. JSONL is export-only; `interactions.jsonl` "survives Dolt GC flatten" (`NEWSLETTER.md`). |

The 2026-03-04 audit (`engdocs/staged-for-removal/audit-sync-mode-complexity.md`) records that three sync modes (git-portable, belt-and-suspenders, dolt-native) were collapsed into one.

**Workflow mechanics**
- `bd prime` is "the single source of truth for operational workflow commands". A SessionStart hook injects about 1–2k tokens of current context.
- `bd ready --json` lists claimable work: tasks with no open blockers. `bd update <id> --claim` claims atomically.
- `bd remember` stores durable facts that `bd prime` re-injects.
- A schema-version guard refuses to run a stale binary against a newer database.

**Steal**
- A `prime` command for session context.
- A `ready` oracle.
- Hash IDs if several writers ever exist.
- A flat append-only JSONL audit log.
- Managed instruction-file sections with hash markers and a `--check`.
- A schema-version guard.

**Avoid**
- A two-way sync between a DB and text files in git. Beads ran it for about four months and then deleted it.
- Dolt as a dependency for single-user projects.

---

## 2. Primary resources read

### 2.1 Agent Skills specification
[agentskills.io/specification](https://agentskills.io/specification). Agent Skills, a Series of LF Projects; no date shown.
- A skill is a folder with `SKILL.md`. Required frontmatter: `name` (1–64 chars, lowercase, must match the folder name) and `description` (≤1024 chars). Optional: `license`, `compatibility` (≤500 chars), `metadata` (string map) and `allowed-tools` (experimental).
- Optional `scripts/`, `references/` and `assets/` folders. References should stay one level deep.
- Progressive disclosure budget: about 100 tokens of metadata at startup, a body under 5,000 tokens (under 500 lines), and resources on demand.
- `skills-ref validate ./my-skill` checks frontmatter and naming. The format can be validated in code.

### 2.2 "Equipping agents for the real world with Agent Skills"
[anthropic.com/engineering/...](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills). Anthropic, 2025-10-16.
- Three levels of loading: metadata in the system prompt, the `SKILL.md` body when relevant, linked files when needed. Bundled context is "effectively unbounded".
- Scripts are there for determinism: "many applications require the deterministic reliability that only code can provide". The PDF skill runs a field-extraction script without loading the script or the PDF into context.
- "Start with evaluation": find real gaps first, then write skills.
- Security: skills run code. Audit the scripts and any network access before installing.

### 2.3 AGENTS.md
[agents.md](https://agents.md/). Now stewarded by the Agentic AI Foundation (Linux Foundation); claims use by 60k+ open-source projects.
- Plain Markdown with no required fields: setup and test commands, conventions, PR rules.
- Nested `AGENTS.md` files are allowed; the closest one to the edited file wins, and the user's chat prompt overrides everything.
- Agents "will attempt to execute relevant programmatic checks" listed there.
- Read by Codex, Cursor, Copilot, Gemini CLI, Jules, Amp, Zed, Warp, goose and others. This is the lowest common denominator for rules.

### 2.4 Claude Code docs: Skills
[code.claude.com/docs/en/skills](https://code.claude.com/docs/en/skills). Anthropic, fetched 2026-12-17.
- Custom commands are merged into skills: `.claude/commands/x.md` still works, and `.claude/skills/x/SKILL.md` adds supporting files.
- Claude Code adds fields beyond the standard: `disable-model-invocation`, `context: fork` (run in a subagent), `model`, `effort`, `disallowed-tools` and `hooks`.
- `description` plus `when_to_use` is truncated at 1,536 characters in the skill listing.
- Dynamic context: a `` !`command` `` line in the body runs before the model sees it.
- After compaction, each invoked skill is re-attached with only its first 5,000 tokens, within a combined 25,000-token budget, most recent first. Older skills can drop out entirely.

### 2.5 Claude Code docs: Hooks reference
[code.claude.com/docs/en/hooks](https://code.claude.com/docs/en/hooks). Anthropic, fetched 2026-12-17.
- About 30 events, including `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`, `TaskCompleted`, `PreCompact` and `FileChanged`.
- Exit code 2 blocks blockable events: it blocks a `PreToolUse` tool call, keeps Claude working on `Stop`, prevents a task being marked complete on `TaskCompleted`, and blocks compaction on `PreCompact`. A validator can therefore refuse "done".
- Hooks can live in skill frontmatter and stay active only after that skill is invoked.
- Handlers can be shell commands, HTTP endpoints, MCP tool calls, LLM prompts or subagents.

### 2.6 Claude Code docs: Plugins overview
[code.claude.com/docs/en/plugins](https://code.claude.com/docs/en/plugins). Anthropic, fetched 2026-12-17.
- A plugin is a folder with `.claude-plugin/plugin.json` plus skills, agents, hooks and MCP servers, installed as one unit. A marketplace is just a repo with `.claude-plugin/marketplace.json`.
- Install scopes: user, project (through committed `.claude/settings.json`) and local.
- "An enabled plugin is part of every session": the name and description of every invocable skill cost tokens on every turn, even unused.
- Plugins run as you, with your privileges.

### 2.7 Cursor docs: Rules
[cursor.com/docs/context/rules](https://cursor.com/docs/context/rules). Fetched 2026-12-17; the pages now use the product name "Grok Build".
- Four rule types come from `.mdc` frontmatter (`alwaysApply`, `globs`, `description`): always, auto-attached by glob, agent-requested by description, and manual `@`-mention. Precedence is Team → Project → User.
- Best practice: under 500 lines; "Copying entire style guides: Use a linter instead".
- Surfaces differ. The Terminal UI reads `.grok/rules/*.md` plus `.cursor/rules/*.md` and `.claude/rules/*.md`, and "Every rule loads every session, in full", while the Agents Window reads only `.mdc` files.
- `AGENTS.md` is read in the root and in subdirectories.

### 2.8 Cursor docs: Hooks
[cursor.com/docs/agent/hooks](https://cursor.com/docs/agent/hooks). Fetched 2026-12-17.
- Configured in `.cursor/hooks.json` (`"version": 1`) with camelCase events: `sessionStart`, `preToolUse`, `beforeShellExecution`, `afterFileEdit`, `preCompact`, `stop`, `subagentStop` and others.
- Permission hooks fail closed on a malformed response. Otherwise set `failClosed: true` to block on crash or timeout. Stop hooks have a default `loop_limit` of 5.
- Project hooks are committed to git and run only in trusted workspaces; cloud agents load them too.
- Claude Code hooks can be loaded ("Third Party Hooks"), but the Terminal UI uses different file locations and PascalCase event names.

### 2.9 Cursor docs: Agent skills
[cursor.com/docs/context/skills](https://cursor.com/docs/context/skills). Fetched 2026-12-17.
- Project skills live in `.agents/skills/` and `.cursor/skills/`; user skills in `~/.agents/skills/` and `~/.cursor/skills/`.
- For compatibility it also loads `.claude/skills/` and Codex directories.
- Supports scripts, `disable-model-invocation`, nested skill folders in monorepos, and syncing personal skills to cloud agents.

### 2.10 OpenAI Codex docs: Build skills
[developers.openai.com/codex/skills](https://developers.openai.com/codex/skills). OpenAI, fetched 2026-12-17.
- Codex scans `.agents/skills` in every folder from the CWD up to the repo root, then `$HOME/.agents/skills` and `/etc/codex/skills`. Same-name skills are not merged.
- Since CLI 0.176.0 the initial skill list holds only names and locations, not descriptions. "If the task appears only in a skill's description, mention the skill explicitly or give it a name that describes the task."
- The skill list may use up to 2% of the context window (8,000 characters if unknown). Descriptions are shortened first, then skills are dropped with a warning.
- "Prefer instructions over scripts unless you need deterministic behavior or external tooling."
- Distribute through plugins. Optional `agents/openai.yaml` declares invocation policy and tool dependencies.

### 2.11 Kiro docs: Specs
[kiro.dev/docs/specs](https://kiro.dev/docs/specs/). AWS, page updated 2026-12-15.
- Each spec has three files: `requirements.md` (or `bugfix.md` for bugfix specs), `design.md` and `tasks.md`. Feature specs come in requirements-first or design-first variants; "Quick Spec" generates all three without approval gates.
- A parent task completes only when its required sub-tasks are done; optional sub-tasks are marked `*`.
- "Run all tasks" builds a dependency graph and runs independent tasks in parallel waves.
- "Correctness (property-based testing)" exists in the IDE only. A Markdown Review mode lets humans comment on exact passages. The on-disk path for specs (`.kiro/specs/<name>/`) is not stated on this page (unverified).

### 2.12 "Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl"
[martinfowler.com](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html). Birgitta Böckeler, 2025-10-15.
- Three levels: spec-first, spec-anchored (the spec is kept and evolved) and spec-as-source (humans edit only the spec). Most tools are only spec-first.
- Kiro turned a small bug into "4 user stories with a total of 16 acceptance criteria". With spec-kit, "I'd rather review code than all these markdown files".
- "False sense of control": the agent ignored research notes and regenerated existing classes, or over-applied a constitution article.
- A parallel with model-driven development: parseable specs gave tool support for valid, complete and consistent specs, which LLM-era natural-language specs lose. Hardware netlists are parseable, which is an advantage the Workbench should keep.

### 2.13 "Claude Skills are awesome, maybe a bigger deal than MCP"
[simonwillison.net](https://simonwillison.net/2025/Oct/16/claude-skills/). Simon Willison, 2025-10-16.
- Skills are "Markdown with a tiny bit of YAML metadata and some optional scripts". Each costs "a few dozen extra tokens" until used.
- They depend on a filesystem and code execution. The safety of that environment is the open problem.
- The slack-gif-creator skill ships a validator (`check_slack_size()`) that the model uses to retry until it is under the limit: a script gate inside a skill.
- MCP's token cost is large (GitHub's MCP "consumes tens of thousands of tokens"), while "LLMs know how to call `cli-tool --help`". He argues for CLI over MCP where possible.

---

## 3. Cross-cutting patterns

1. **Short skill, real CLI.** The skill says which command to run and how to read its output; the command owns paths, numbering, state changes and validation.
   - Evidence: OpenSpec (`allowed-tools: Bash(openspec:*)`, `status`/`instructions --json`); BMAD (19-line `SKILL.md` → `render_skill.py`; `tickets.py`); beads (`bd prime`, `bd ready`); spec-kit (`scripts:` frontmatter, `check-prerequisites.sh --json`).
   - Supported by: Anthropic (§2.2), Codex docs (§2.10), Willison (§2.13).
2. **"What next" is computed from files, not remembered by the model.** OpenSpec `status --json` (first `ready`), BMAD `tickets.py next`, beads `bd ready`, Task Master `next-task`, Kiro parallel waves. spec-kit only gives static `handoffs`, and Böckeler's complaints apply most to tools in that mode.
3. **One folder per unit of work, a separate "current truth" tree, and a pointer to the active unit.**
   - Units of work: spec-kit `specs/NNN-name/` + `.specify/feature.json`; OpenSpec `changes/<id>/` → `archive/`; BMAD `initiative-*/tickets/`; agent-os and superpowers use dated folders and files.
   - Current truth: OpenSpec `specs/`, agent-os `standards/`, the spec-kit constitution, Kiro steering.
4. **Typed artifacts validated by code, with error codes and fix text.** OpenSpec Zod + `validate --strict` + the `{code, fix, recovery}` envelope; BMAD `spec_lint.py` and `tickets.py trace` (requirement coverage, dangling links, path existence); compound-engineering `schema.yaml` + `validate-frontmatter.py`; Agent Skills `skills-ref validate`. Checklists the model fills and grades itself (spec-kit, Kiro) are weaker; Böckeler observed them being skipped.
5. **Humans own the gates and the "done" state.** spec-kit `type: gate` steps; Kiro per-phase approval; OpenSpec's "planning boundary"; BMAD's `<frozen-after-approval>` block and human-only `done` via `tickets.py mark`; agent-os plan mode. Claude Code `TaskCompleted`/`Stop` hooks with exit 2 can enforce "not done until the validator passes" (§2.5).
6. **Lessons are turned into checks.**
   - compound-engineering's ladder: one way → check → standard → note. The check is kept only after it has been seen to fail on the defect.
   - superpowers `writing-skills`: red/green testing of skills against a baseline agent.
   - skill-creator and `bmad-eval` evaluate skills; Cursor's rules page says to use a linter rather than rules for style.
7. **Context budget is a hard limit, and the limits differ per host.**

   | Host or framework | Limit |
   |---|---|
   | Agent Skills spec | body under 5,000 tokens and 500 lines |
   | Claude Code | description capped at 1,536 chars; 5k tokens per skill and 25k total re-attached after compaction |
   | superpowers | CI test fails any `SKILL.md` of 20,000 bytes or more |
   | Codex | names-only skill list since 0.176.0, capped at 2% of context |
   | Cursor | rules under 500 lines; the Terminal UI loads all rules in full |
   | Task Master | MCP tool tiers of 7 / 14 / all |
   | compound-engineering | "host prompt budget": hosts truncate silently from the end |

   Measured here: spec-kit commands run 1,120–2,994 words, OpenSpec skills up to 3,499 words.
8. **Hooks prime the session and guard completion.** beads SessionStart → `bd prime`; superpowers SessionStart on `startup|clear|compact`; spec-kit maps canonical events to `.cursor/hooks.json`; Cursor `stop` hooks with `loop_limit`; Claude Code exit-2 blocking.
9. **Install means writing files plus a manifest of what was written.** spec-kit records SHA-256 hashes per file and refuses to overwrite edits; compound-engineering's Writer "never claims a path it did not write"; BMAD updates never touch `_bmad/custom/`; beads manages instruction-file sections with hash/version markers and `--check`; agent-os has `--commands-only`.
10. **Portability converges on `.agents/skills/` plus per-host copies.**
    - Codex reads only `.agents/skills`; Cursor reads `.agents/skills` and `.cursor/skills` and also loads `.claude/skills`; Claude Code reads `.claude/skills` or plugins.
    - Invocation differs per host: `/x`, `$x`, `/skill:x`, `@x` (OpenSpec `docs/supported-tools.md`).
    - Every framework that targets many hosts ships per-host manifests or writers: spec-kit 43 integrations, OpenSpec 30+, compound-engineering 14 hosts, superpowers 8 plugin manifests (`.claude-plugin`, `.codex-plugin`, `.cursor-plugin`, `.kimi-plugin` …) plus `gemini-extension.json` and install tests for OpenCode and Pi.
    - `AGENTS.md` is the shared fallback for rules.
11. **State lives in files in git; a database appears only for concurrent writers.**
    - spec-kit, OpenSpec, BMAD, agent-os, compound-engineering and superpowers use Markdown plus YAML/TOML/JSON in git. Task Master uses one JSON file.
    - Only beads uses a database, because it targets many agents on many machines writing concurrently. Its history shows a DB plus a text file both acting as source of truth is the costly part.
12. **Decision and audit history is append-only.** BMAD `.memlog.md` (`memlog.py`: no edit or delete, one append per line); beads `interactions.jsonl` (survives DB compaction); OpenSpec dated archive folders; compound-engineering learnings with dates in frontmatter.
13. **Recurring criticism: ceremony, review overload, false control and spec drift.**
    - Böckeler (§2.12) on ceremony and review overload.
    - agent-os v3 deleted its own spec, tasks and orchestration phases.
    - OpenSpec markets itself against spec-kit as "heavyweight"; BMAD v7 advertises a "fast lane" and "zero skill bloat".
    - Drift between spec and code is handled by spec-kit `converge`, OpenSpec delta/archive, and compound-engineering's stale-learning refresh. All of these are LLM-driven except OpenSpec's archive merge.

---

## 4. Implications for the Hardware Workbench

This section is a proposal, not a design. It reuses what bredbord-compile already has: the YAML netlist → layout → LVS compiler, `npm run lvs`/`compile`, the MCP server in `scripts/bredbord-mcp.ts`, and the skill in `.cursor/skills/bredbord-visualization/`.

### 4.1 Packaging shape

- **One CLI, `hwb`** (Node ≥ 24, TypeScript), plus an MCP server that exposes the same commands with no extra logic. CLI first: it is cheaper in context (Willison, §2.13), scriptable in CI, and the same code serves every host. Commands, sketched:

  | Command | Purpose |
  |---|---|
  | `hwb init` | Write the project tree and the install manifest |
  | `hwb status --json` | Next artifact or step, in OpenSpec's `done/ready/blocked` style |
  | `hwb instructions <step> --json` | Template, dependencies and validators for one step |
  | `hwb validate [--changed] [--strict]` | Schemas plus cross-artifact rules; error codes with fix text |
  | `hwb lvs`, `hwb compile`, `hwb bom` | Existing compiler, made project-aware |
  | `hwb datasheet fetch <MPN>` | Download into the project and record URL and SHA-256 |
  | `hwb pinout extract <MPN>` | Script-extracted pin table with page references |
  | `hwb prime` | Short session primer, as with beads' `bd prime` |
  | `hwb log "<decision>"` | Append-only decision log |

- **The workflow is a data file**, like OpenSpec's `schema.yaml`. `workflow.yaml` lists the lifecycle steps (idea → spec → parts → datasheets → pinouts → BOM → proto netlist → LVS → visual check → schematic/PCB). For each step it gives `requires`, `generates`, `template`, `validators` and `gate: human|auto`. `hwb status` computes the next step from it, so phases are not encoded in prose.
- **Skills follow the Agent Skills format**, one per lifecycle step plus a few cross-cutting ones (debug, compound a lesson).
  - Each `SKILL.md` starts with an outcome spine (result, done condition, safe failure direction) and lists the `hwb` commands to run. Domain detail sits in `references/`, for example optocoupler packages and breadboard rail rules.
  - Keep each skill under about 2,000 words and test the size in CI (superpowers).
  - Use names that describe the task (`hwb-verify-pinout`, not `hwb-pins`), because Codex shows names only (§2.10).
- **Rules:** a managed section in `AGENTS.md` (hash markers, `hwb setup --check`, as in beads) that says: run `hwb prime`, never edit generated files, run `hwb validate` before claiming done. Add one short always-apply Cursor rule with the same content. No style guides in rules; use checks instead.
- **Hooks are optional but supported:**
  - SessionStart → `hwb prime`.
  - Claude Code `Stop`/`TaskCompleted` → `hwb validate --changed`, exiting 2 to block.
  - A Cursor `stop` hook with the same check.
  - Hooks are a safety net. The CLI gate must work without them.
- **Install and update.** `hwb init` and `hwb update` write `.agents/skills/hwb-*`, copy or symlink into `.claude/skills/` and `.cursor/skills/`, and record SHA-256 hashes in `.hwb/manifest.json`. Updates refuse to overwrite files the user has edited (spec-kit, compound-engineering). Plugin manifests for Claude Code, Cursor and Codex can come later from the same source folder.

### 4.2 Candidate project tree (big picture)

```text
my-board/
├── AGENTS.md                         # managed hwb section → "run hwb prime"
├── hwb.yaml                          # project config, workflow version, tool versions
├── 00-idea/brief.md                  # human
├── 10-spec/requirements.yaml         # REQ-/INV- IDs, EARS-style; approved by human (gate)
├── 20-parts/
│   ├── parts.yaml                    # chosen parts: MPN, package, role (agent)
│   ├── datasheets/<MPN>.pdf          # always downloaded; + <MPN>.source.yaml (URL, sha256, date)
│   └── pinouts/<MPN>.<package>.yaml  # pin table: pin → function, datasheet page/figure ref,
│                                     #   extracted_by: script|agent, verified_by: <human>|null
├── 30-bom/bom.yaml                   # agent; bom.csv + orders/ generated
├── 40-proto/
│   ├── modules/<breakout>.yaml       # breakout leg map: leg → chip pin, with evidence (photo, continuity)
│   ├── netlist.yaml                  # bredbord YAML netlist (agent)
│   ├── layout.breadboard.json        # generated by hwb compile
│   └── reports/lvs.json, validate.json   # generated
├── 50-schematic/{kicad,easyeda}/     # later lane
├── decisions/log.jsonl               # append-only, one JSON object per line
├── lessons/                          # compound-style learnings, each pointing to the check it produced
└── .hwb/                             # gitignored: manifest.json, index.sqlite, caches
```

Ownership follows BMAD's status-writer table:

| Kind | Files | Rule |
|---|---|---|
| Human-owned | brief, requirement approvals, every `verified_by` field, `done` on any step | Only a human sets these |
| Agent-owned, human-reviewed | `parts.yaml`, `netlist.yaml`, pinout and breakout files while `verified_by` is null | Agent writes; human reviews |
| Generated | Everything `hwb` emits | Starts with a "generated by hwb, do not edit" header; uses stable key order so two runs are byte-identical |

### 4.3 The optocoupler incident, mapped onto these patterns

Every existing check passed because each one checked internal consistency of the netlist. None checked that the netlist matched the physical part. The patterns above point to a different kind of check:

- **Separate artifacts for separate facts.** Keep three files: the chip pin table from the datasheet (`pinouts/`), the breakout leg map (`modules/`), and the netlist. A single combined "chip pin → leg" table hides the step where the error happens.
- **Extract with a script, validate with a script, look at a render.** This copies the PDF form skill (§1.7):
  - `hwb pinout extract` pulls the pin table and records page references.
  - The agent writes the breakout map.
  - `hwb validate` cross-checks datasheet pin function against leg against netlist use. Examples: the LED anode must reach the drive side through a resistor, and the phototransistor collector and emitter must sit on the isolated side.
  - The visualizer renders the chip pinout next to the breakout for a human to look at.
- **A human gate on physical facts.** A step that depends on an unverified pinout or breakout map cannot be `done`. Only a human-side command sets `verified_by`. How to stop the agent from setting it is an open question (§5).
- **Compound the lesson into a check.** For this incident: a cross-source pin-function rule in `hwb validate`, plus a regression fixture with the wrong map that must fail. A prose note alone is not enough.

### 4.4 Files vs SQLite: recommendation

**Files in git are the only source of truth. SQLite is optional, derived and disposable.**

- **Why files.**
  - All six workflow frameworks that keep project state in the repo (spec-kit, OpenSpec, BMAD, agent-os, compound-engineering, superpowers) keep it as files. So does Task Master, as one JSON file.
  - Agents read and diff files natively. Schemas and validators apply directly. Reviews happen in git.
  - Datasheets and generated layouts are files anyway.
- **Where SQLite fits.**
  - `node:sqlite` can hold a gitignored `.hwb/index.sqlite` that `hwb` rebuilds from the files, checked by hash on each command or with `hwb index --rebuild`.
  - Use it for queries: parts search across projects, BOM rollups, "which nets touch U3", LVS history.
  - Agents never write it directly, and deleting it loses nothing.
- **What not to build.**
  - Do not copy beads' Oct 2025–Feb 2026 design: SQLite as the write target, debounced export to JSONL in git, import on pull.
  - Beads' changelog shows the cost: zombie issues resurrected by 3-way merges, tombstones, a custom merge driver with field drift, a daemon. The project then removed about 7,634 lines and changed databases.
  - Beads needed that machinery for many agents on many machines writing at once. A hardware project with one human and one or two agents does not.
- **If concurrency arrives later** (parallel subagents), take beads' and BMAD's cheap lessons and stay with files:
  - hash-based IDs;
  - one JSON object per line in append-only logs, written with a single OS append (`memlog.py`);
  - all writes through the `hwb` process, holding a file lock.

---

## 5. Open questions

1. How can a "human verified" mark be made something the agent cannot set? Options include a TTY-only command, a signed git commit, a photo or continuity evidence file, or a separate human-run CLI. Without this, the human gate in §4.3 is advisory.
2. One fixed hardware lifecycle, or project-defined workflows (OpenSpec custom schemas)? A fast lane for small boards (BMAD fast lane, Kiro Quick Spec) is probably needed to avoid the ceremony Böckeler describes.
3. Pin-table extraction: how reliable is script extraction (PDF text and tables) compared with agent vision on datasheet pinout figures? How should page and figure references be stored so a human can check them in one click?
4. Once a KiCad or EasyEDA schematic exists, is the YAML netlist still the source of truth ("spec-anchored"), or does truth move to the schematic? A one-way flow is simpler; a two-way flow repeats beads' sync problem.
5. Should there be a shared parts and pinout library across projects (OpenSpec "stores", agent-os profiles)? It conflicts with "datasheets always downloaded into the project". A per-project copy plus a content-hash cache in `~/.hwb/` would satisfy both (proposal, untested).
6. Which hosts are first-class? Cursor, Claude Code and Codex all read Agent Skills, but hook formats differ. Cursor has two hook surfaces with different event names. Codex hooks are known here only from beads' `docs/getting-started/ide-setup.md` (`bd setup codex` writes `.codex/` hooks); the Codex hooks docs were not read (unverified).
7. CLI-only, or CLI plus MCP? If MCP stays, should it expose tiers (Task Master's 7/14/all) to limit tool-schema tokens?
8. How do we evaluate the Workbench skills themselves? Options are pressure scenarios (superpowers), trigger and eval runs (skill-creator, `bmad-eval`), or replaying the optocoupler incident as a fixed regression scenario.
