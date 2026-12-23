# HEA upstream snapshot

- Repository: https://github.com/VLab-Software/HEA
- Commit: `95bb610b09e97901adfa6bd23bb26fcb120eea71`
- License: MIT (see `LICENSE` in this folder)
- Vendored: 2026-12-19 for hardware-workbench agent skills, advisory schematic/PCB audits and deterministic calculators.
- Usage: read `skills/<skill>/SKILL.md` (relative links to references/templates work from this folder); run `python scripts/<calc>.py`.
- HEA is advisory promptware + simplified calculators: verify datasheets/pins/pricing facts before acting; never promote HEA output to human locks.
- Local HWB additions (not upstream):
  - 45° trace-angle and copper-island/dead-copper DFM rules in `skills/pcb-dfm-jlcpcb/SKILL.md` and `templates/dfm-report-template.md`.
  - 11-rule PCB layout checklist additions: via-in-pad (filled/capped) in `skills/pcb-dfm-jlcpcb/SKILL.md`; board-edge keepout for high-speed traces and general ground stitching vias in `skills/high-speed-and-routing/SKILL.md`; decoupling placement and power/thermal layout placement in `skills/power-tree-and-thermal/SKILL.md` and `references/power-thermal-formulas.md`; antenna hardware/component keepout in `skills/rf-antenna-and-wireless/SKILL.md`; layout checklist items in `templates/dfm-report-template.md`.
