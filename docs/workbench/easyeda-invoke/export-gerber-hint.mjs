// Checklist for agents — many Gerber exports are CLI `call` paths, not invoke JS.
// After layout + DRC: use EasyEDA-Pro MCP `discover` query "gerber" / "pick place"
// then `call` with documented export paths; copy outputs via hwb pcb export-sync.

console.log(
  JSON.stringify({
    ok: true,
    hint: 'Use MCP EasyEDA-Pro.call export paths; then hwb pcb export-sync --revision <rev> --file <abs>:gerber',
  }),
);