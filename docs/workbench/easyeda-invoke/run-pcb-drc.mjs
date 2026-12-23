// EasyEDA Pro invoke snippet — run PCB design rule check and print a one-line summary.
// Pass to: EasyEDA-Pro invoke --session <id> --code-file run-pcb-drc.mjs
// Adjust API calls per `doc api` on your installed 4.1.x client.

export default async function run(api) {
  const eda = api.eda ?? api;
  const pcb = eda.dmt_Pcb?.getActive?.() ?? eda.dmt_Pcb?.getCurrent?.();
  const drc = pcb ? await eda.dmt_Pcb.runDrc?.(pcb) : undefined;
  // No result means that DRC did not run: never report that as ok.
  const result = drc == null ? { ok: false, error: pcb ? 'drc_not_run' : 'no_active_pcb' } : { ok: true, drc };
  console.log(JSON.stringify(result));
  return result;
}
