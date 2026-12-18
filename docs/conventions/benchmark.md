# Circuit & parts benchmark (before BOM)

**Why:** HWB does not ship "whatever generic part works". Reference designs, brands and part choices are part of the product quality. Before a BOM baseline or any material part change, the agent must do a quick **reference benchmark** and write it down.

This applies to **all** projects, including cheap ones. It matters **more** when the PO asks for “best”, “exceptional”, “boutique”, “pro”, “low-noise”, “high-end” or similar — look up what respected builders actually use, even for a $5 pedal.

## When required

| Moment | Minimum effort |
| --- | --- |
| First BOM revision for a full project | Full benchmark note (`spec/circuit-benchmark.md` or `spec/benchmark.md`) |
| New circuit block / IC / topology change | Update the benchmark note before changing the BOM |
| Part substitution (“equivalent”, “cheaper”, “in stock”) | Check the reference + datasheet; log why the substitute is acceptable |
| PO asks for exceptional/best/boutique parts | Always look up named reference designs/builders/vendor BOMs first, even for low-cost parts |

## What to look up

1. **Named reference designs/products** — who built this circuit well and what did they do differently (filters, modulation, companding, protection, bypass, connectors)?
2. **Primary docs** — IC datasheet (pinout + application circuit), manufacturer BOMs/build notes, reputable distributor/kit documentation.
3. **Series of parts** — not only the IC: resistors, capacitors, regulator, sockets, pots, jacks, footswitch, enclosure, LED, protection.
4. **Sourcing risk** — known counterfeit/reject parts, discontinued parts, lifecycle/availability.
5. **At least two alternatives** with a trade-off (quality, noise, cost, size, hand-solderability), and what was **rejected** and why.

Prefer primary/vendor pages and real build docs over SEO listicles or generic forum claims. Record exact URLs and access date. If a source contradicts another (e.g. pinout or value), resolve it from the datasheet and note it.

## Required output

Write `spec/circuit-benchmark.md` (or `spec/benchmark.md`) before the BOM revision that acts on it. It must contain:

- **Scope** — circuit/project and the decision being benchmarked.
- **References** — named products/designs/builders/vendor docs with URLs; what each does well and its trade-off.
- **Selected parts & rationale** — concrete series/MPN/grade choices (not just “10k resistor”) and why.
- **Rejected alternatives** — at least one alternative and why it lost.
- **Open decisions / verification** — anything the PO must choose or the schematic/LVS must confirm.
- **Cost trade-off** — when the PO says cheap/harness-focus, pick proven quality within budget, not luxury defaults; record the cost trade-off explicitly.
- **Log** — append a `benchmark.<topic>` line to `decisions/log.jsonl` pointing at the note.

The copyable template is [templates/project/spec/benchmark.md](./templates/project/spec/benchmark.md).

`hwb validate` emits a `BENCHMARK_MISSING` warning when a full project has no benchmark markdown under `spec/`.

## Anti-patterns

- Picking placeholder MPNs or generic unbranded parts without looking up references.
- Benchmarking only the IC and forgetting jacks, pots, footswitch, enclosure, sockets, protection.
- Copying a famous pedal's schematic without checking its documented notes/mods or datasheet limits.
- Using “equivalent” parts without checking the reference, datasheet, and sourcing risk.
- Claiming a part is “the best” without a citation.

## Related

- [README.md](./README.md)
- [bom.md](./bom.md)
- [hwb-yaml.md](./hwb-yaml.md)
- `GLOSSARY.md` — **Circuit benchmark (reference pass)**
