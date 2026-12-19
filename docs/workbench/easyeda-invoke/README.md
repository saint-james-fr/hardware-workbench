# EasyEDA Pro invoke recipes (agent reference)

Use with `hardware-eda-sync` / `hardware-pcb-layout` skills. Always:

1. `node scripts/easyeda-cli.mjs doctor` (connected: true)
2. `open --path <abs>/eda/<project>/<project>.eprj3 --headless true`
3. `invoke --session <id> --code-file <recipe.js>`
4. `session close --session <id>` for headless sessions you opened

API discovery (installed client is authoritative):

```bash
node scripts/easyeda-cli.mjs doc api --class-name DMT_Pcb
node scripts/easyeda-cli.mjs doc api --class-name DMT_Schematic
```

## Recipes in this folder

| File | Purpose |
| --- | --- |
| [run-pcb-drc.mjs](./run-pcb-drc.mjs) | Run PCB DRC; log summary for manifest `pcb.drc` |
| [export-gerber-hint.mjs](./export-gerber-hint.mjs) | Comments-only checklist for Gerber/pick-place CLI export paths |

Agents should copy/adapt these per project; never edit `.epcb2` on disk while the GUI has the project open.

## Manifest after exports

Prefer `hwb pcb export-sync --revision <id> --file <abs-export.zip>:gerber` to copy blobs into `pcb/versions/` and append sha256 rows to `eda/manifest.yaml`.
