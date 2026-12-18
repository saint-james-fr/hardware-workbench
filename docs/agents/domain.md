# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

1. **`GLOSSARY.md`** at the repo root — full HWB vocabulary.
2. **`docs/workbench/product-definition.md`** — narrative (not a roadmap).
3. **`docs/workbench/catalog-review-v1.md`** — capability tags (frozen PO 2026-12-19).
4. **`docs/conventions/`** — hardware **project** tree conventions (all repos).
5. **`docs/agents/agent-routing.md`** — this repo vs tape-echo vs skills.
6. **`docs/adr/`** — decisions that outrank casual chat.

Research under `docs/workbench/research/` is benchmark input unless cited in catalog or ADR.

If a term is missing, extend **`GLOSSARY.md`** rather than inventing synonyms.

## File structure

```
/
├── GLOSSARY.md
├── docs/adr/
├── docs/agents/
├── docs/conventions/
├── docs/workbench/
└── src/
```

## Use the glossary's vocabulary

When your output names a domain concept (issue title, refactor, test name), use the term as defined in `GLOSSARY.md`. Avoid deprecated names unless documenting history:

| Avoid as product name | Prefer |
| --- | --- |
| bredbord-compile (alone) | **Hardware Workbench** or **visualizer** |
| “the fork” | **visualizer** (Three.js desk) vs **harness** (`hwb`, skills, project tree) |

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0001 (EasyEDA sole PROOF adapter), but worth reopening because…_