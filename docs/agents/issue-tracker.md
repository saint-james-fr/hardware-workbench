# Issue tracker: GitHub

Issues and specs for this repo live as **GitHub Issues** on [saint-james-fr/hardware-workbench](https://github.com/saint-james-fr/hardware-workbench). Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open` with `--label` filters as needed.
- **Comment / label / close**: `gh issue comment`, `gh issue edit --add-label`, `gh issue close`.
- **Sub-issues / blocking**: prefer `gh issue create --blocked-by` / `--add-blocked-by` when available; else `Blocked by: #n` in the body.

Infer the repo from `git remote origin`; run `gh` from the repo root. Confirm target with `gh repo view --json nameWithOwner` before filing.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Triage on GitHub

Apply label strings from `triage-labels.md` via `gh issue edit <n> --add-label "ready-for-agent"`.

## Wayfinding (`wayfinder` skill)

- **Map issue**: label `wayfinder:map`
- **Child tickets**: sub-issues or `Part of #<map>`; types via `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, `wayfinder:task`

## Local `.scratch/` (deprecated)

Earlier setup used markdown under `.scratch/`. **Superseded by GitHub Issues** (2026-12-19). Do not create new work there unless offline-only.