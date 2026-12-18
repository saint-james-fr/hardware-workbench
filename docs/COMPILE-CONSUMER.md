# Using the compile layer from another repo

## Option A — git dependency

Add this fork as a submodule or `package.json` dependency, then:

```bash
npm run lvs -- path/to/your/circuit.yaml
npm run compile -- path/to/your/circuit.yaml -o build/desk.json
```

Ship only YAML in your hardware repo; keep bredbord-specific extensions under
`catalog/extensions/<project>/` in the compile repo (or contribute them upstream to your fork).

## Option B — CI on the consumer

```yaml
- run: npm ci
  working-directory: tools/hardware-workbench
- run: npm run lvs -- ../hardware/circuits/clocker-debug.yaml
  working-directory: tools/hardware-workbench
```

No browser or simulator required for LVS.

## Project metadata (optional)

```yaml
meta:
  project: clocker
  board: bb830
```

Reserved for multi-board desk layout; default is one `bb830` at the origin.

## Submodule layout example

```
clocker/
  hardware/circuits/*.yaml
  tools/hardware-workbench/   # this fork
```