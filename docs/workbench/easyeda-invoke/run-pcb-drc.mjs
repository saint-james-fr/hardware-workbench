// EasyEDA Pro invoke snippet — run PCB design rule check and print a one-line summary.
// Pass to: EasyEDA-Pro invoke --session <id> --code-file run-pcb-drc.mjs
// Adjust API calls per `doc api` on your installed 4.1.x client.

export default async function run(api) {
  const pcb = api.dmt_Pcb?.getActive?.() ?? api.dmt_Pcb?.getCurrent?.();
  if (!pcb) {
    console.log(JSON.stringify({ ok: false, error: 'no_active_pcb' }));
    return;
  }
  const drc = await api.dmt_Pcb?.runDrc?.(pcb);
  console.log(JSON.stringify({ ok: true, drc: drc ?? 'invoked' }));
}