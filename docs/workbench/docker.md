---
date: 2026-12-19
topic: docker-appliance
status: manual-build
audience: users + agents
---

# Docker appliance — manual image build

Hardware Workbench can run as a single local container: the container serves the built
`/app/` and `/desk/` surfaces plus the same APIs as the dev server, and the browser
provides the 3D/simulation runtime. Images are built locally — no registry publishing is assumed.

This is the **appliance** path for the web UI, `hwb` CLI and stdio MCP; the external EDA desktop
tools stay on the host (see limitations).

## Build and run the UI

```bash
docker build -t hardware-workbench:local .
docker run --rm \
  -p 127.0.0.1:5173:5173 \
  -v "$HOME/hardware-projects:$HOME/hardware-projects" \
  -e HWB_PROJECT_ROOTS="$HOME/hardware-projects" \
  -v hwb-config:/data \
  hardware-workbench:local
```

Open `http://localhost:5173/` (the workspace). The same-path mount keeps `projectDir` paths identical
on the host and inside the container, which is what host agents, CLI and MCP expect. A simpler
mapping works for UI-only use:

```bash
docker run --rm -p 127.0.0.1:5173:5173 \
  -v "$HOME/hardware-projects:/projects" \
  -v hwb-config:/data hardware-workbench:local
```

Then use project paths under `/projects` inside the container (or set `HWB_PROJECT_ROOTS`). The
settings file lives at `/data/workspace-settings.json` (`HWB_CONFIG_DIR=/data`), so it survives
recreating the container when `/data` is a volume. `/data` is optional for an ephemeral try-out.

### Compose

```bash
HWB_HOST_PROJECTS="$HOME/hardware-projects" docker compose up --build
```

That maps the host folder to `/projects` inside the container. For host-agent/CLI/MCP parity use
same-path mounts with Compose too:

```bash
HWB_HOST_PROJECTS="$HOME/hardware-projects" \
HWB_CONTAINER_PROJECTS="$HOME/hardware-projects" \
HWB_PROJECT_ROOTS="$HOME/hardware-projects" \
docker compose up --build
```

`docker-compose.yml` binds the port to `127.0.0.1:5173` only and keeps `/data` in the `hwb-config`
named volume. Stop with `Ctrl+C` / `docker compose down`.

## CLI and stdio MCP in the image

The runtime image contains the harness CLI and MCP server. Reuse the same volume/path contract;
with same-path mounts host project paths work unchanged inside the container.

```bash
docker run --rm \
  -v "$HOME/hardware-projects:$HOME/hardware-projects" \
  -e HWB_PROJECT_ROOTS="$HOME/hardware-projects" \
  -v "$HOME/.config/hardware-workbench:/data" \
  hardware-workbench:local \
  ./node_modules/.bin/tsx scripts/hwb.ts validate "$HOME/hardware-projects/demo-pedal"
```

For an MCP client, point it at a containerized stdio server — copy
[`.mcp.docker.json.example`](../../.mcp.docker.json.example) and replace the placeholder paths:

```json
{
  "mcpServers": {
    "hardware-workbench": {
      "command": "docker",
      "args": [
        "run",
        "--rm",
        "-i",
        "-v",
        "/absolute/path/to/hardware-projects:/absolute/path/to/hardware-projects",
        "-v",
        "/absolute/path/to/hardware-workbench-config:/data",
        "-e",
        "HWB_PROJECT_ROOTS=/absolute/path/to/hardware-projects",
        "hardware-workbench:local",
        "./node_modules/.bin/tsx",
        "scripts/hwb-mcp.ts"
      ]
    }
  }
}
```

On Linux, pass `--user "$(id -u):$(id -g)"` to `docker run` (and use host config directories rather
than a named volume if needed) so files written to bind-mounted projects are owned by you. Docker
Desktop on macOS/Windows usually handles bind ownership transparently.

## What is inside the image

- Node 24, all npm dependencies, built `dist/`, the harness (`hwb` CLI, stdio MCP), skills/docs
  needed by `hwb prime`/`context`/HEA, and `scripts/serve.ts` (the production server).
- `poppler-utils` (`pdftotext` for datasheet extraction), `python3` (standard-library HEA calculators),
  `ca-certificates`.
- `npm run build` is done once in the image build; **no Vite dev server/HMR runs at runtime**.

Not installed in the base image: `kicad-cli`, SKiDL Python packages, and EasyEDA Pro desktop. The
container's core harness/visualizer does not need them; use the host's KiCad/EasyEDA/SKiDL setup for
those scenes, or extend the runtime image yourself if you want them baked in.
Host-side installation and MCP registration for EasyEDA Pro (official CLI/MCP and VLab extension) and
KiCad/SKiDL (+ optional `kicad-mcp-pro`) are covered in
[agent-setup.md](./agent-setup.md).

## Run it on another computer

The production server is how you use the workbench on a machine you are not sitting at (a lab mini-PC,
a home server, a cloud VM). There is no separate remote protocol: **everything runs on the machine that
has the project files**, and your browser is only the screen.

| Part | Runs on | How you reach it |
| --- | --- | --- |
| Application, 3D desk, `/api/…` | the remote machine, `npm run serve` or the container | browser, over HTTP |
| 3D rendering and circuit simulation | your browser | — |
| `hwb` CLI and MCP server (stdio) | the remote machine | an agent running there, or `ssh host 'cd hardware-workbench && npm run hwb -- …'` |
| Project files, settings, locks | the remote machine | git, or the application |

The server has **no login**: whoever can reach the port can read and change the projects. Its write
tokens only stop other web pages from writing; they are not passwords. So leave it on `127.0.0.1` and open
an SSH tunnel:

```bash
# on the remote machine
npm run build && HWB_PROJECT_ROOTS="$HOME/hardware-projects" npm run serve
# on your computer, then open http://localhost:5173/
ssh -N -L 5173:127.0.0.1:5173 user@remote
```

Set `HOST=0.0.0.0` only behind a VPN or a reverse proxy that asks for a login. "Reveal folder", "Open in
KiCad" and "Open in EasyEDA" act on the remote machine, so they do nothing useful through a browser.

## Production server

`npm run serve` (also the container `CMD`) starts `scripts/serve.ts` on `HOST`/`PORT` (defaults
`127.0.0.1:5173`; the image sets `0.0.0.0:5173` inside the container):

- serves `dist/` with per-surface HTML token injection (same token contract as the dev server);
- redirects `/`, `/workspace/` and old desk links like the dev server ([urls.md](./urls.md));
- mounts the existing `/api/workspace`, `/api/projects`, `/api/desk`, `/api/workspaces`,
  `/api/circuits` middleware once in Node — no HTTP-only compatibility shim;
- exposes `GET /healthz` for the Docker healthcheck;
- supports `HWB_DIST_DIR`, `HWB_CONFIG_DIR`, `HWB_PROJECT_ROOTS`, `HOST`, `PORT`.

Run it without Docker:

```bash
npm run build
HWB_PROJECT_ROOTS="$HOME/hardware-projects" npm run serve
```

## Limitations and conventions

- **Local single-user only:** the server inherits the dev API's per-process human-channel tokens
  (injected into served pages) and public project reads. See
  [Run it on another computer](#run-it-on-another-computer) before you bind it to anything but `127.0.0.1`.
- **EasyEDA Pro desktop** stays host-side (Electron GUI + user-data directories + CLI quirks);
  KiCad/SKiDL adapters remain import-only and optional. Baked-in `pdftotext` and Python cover
  datasheet extraction and HEA calculators.
- **Host actions:** "reveal in Finder/Explorer" from the workspace calls the container runtime
  (`xdg-open`) and cannot open a host file manager; use the mounted folder path instead. The folder
  picker only sees container directories (`/projects`, etc.).
- **File events:** desk history uses `fs.watch`; on macOS/Windows bind mounts events can be delayed.
  Reload the desk/workspace if an external edit does not appear immediately.
- **Docker runtime required:** "no installs" means no Node/Python/poppler setup; users still need
  Docker (or a compatible runtime). Build for your machine's platform, or use
  `docker buildx build --platform linux/amd64,linux/arm64` if you need multi-arch images.
- **Verification:** `tests/production-server.test.ts` covers static surfaces, token injection,
  APIs, health and `HWB_CONFIG_DIR`; `npm run test:all` also covers the existing middleware suites.
