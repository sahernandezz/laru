# Laru — the tool's own folder

This folder is Laru itself: the code of the tool, installed from GitHub. Laru is a high-level IDE: an application is
developed from its living documentation (the documentation says what it must be, the code is built from it, recorded
flows prove it, and Laru keeps the three in agreement; `docs/adr/0006-ide-desde-la-documentacion.md`). The work is not here. It lives in a **workspace**:
a folder with `laru.yaml`, `envs/`, `docs/` and its own `CLAUDE.md` / `AGENTS.md`, which documents one application, runs
its environments and keeps the evidence of its flows.

## Where the work is
- The session starts with the workspace in use (the one opened last in Laru): its name and folder, where Laru reaches
  Docker, its envs and their state, its flows with their last result, the person's working agreement and the whole guide.
  Follow that guide: it is the same one the workspace's own `CLAUDE.md` holds.
- `laru workspace list` lists every workspace on this machine; `LARU_WORKSPACE=<id>` or `--ws <id>` picks another.
- Laru's tools (MCP server `laru`, declared in `.mcp.json`, or `laru <command>` in the shell) act on the workspace in use.
  Its files are read by their path in that folder.

## Starting Laru
- `laru open` opens Laru in its desktop app, on the workspace it is called from, when the app is installed: the
  default way to open it. `laru open --browser` starts the service, or finds the one running, and prints its address
  with a token: a credential. Give the address to the person; never pass it to another program's command line or write
  it in a log.
- The service is one per machine. Never stop or restart it (`laru serve --stop`) while a run or a live session is open:
  it cuts them.
- The desktop app is a window on that same service. Every way to start Laru, on macOS, Linux and Windows, is in
  `docs/arrancar.md`.

## What never happens here
- Never edit Laru's code to get past something: it is the installed tool and an update replaces it. Say what failed,
  with the command and its output, so it is fixed in Laru.
- Docker is Laru's to reach, not your shell's: Laru may run where your shell does not see Docker (Windows with the
  engine inside WSL, another DOCKER_HOST). Never conclude there is no Docker from `docker` in your shell, and never run
  docker or compose on Laru's envs: ask `env_status`, or `laru doctor` for the machine.
- One flow, its own env: a flow is written, fixed and played in `f-<flow>` (`flow_env`), never on an env other flows or
  a person are using.

## Developing Laru itself
When the task is to change Laru (not to use it on a workspace), read `CONSTRAINTS.md` before writing code: it is the
quality bar of this repository, with the command behind each rule. Never weaken it to make a change pass.
- Read `docs/architecture.md` (what each package does, what runs where, where each datum lives) and `CONTRIBUTING.md`
  (setup, tests, CHANGELOG, commits); the decisions behind the layout are in `docs/adr/`.
- Run `pnpm check:fast` after each edit and `pnpm check:task` before calling a task done: it is not done while it fails.
- An exception to a rule goes only in the Exceptions table of `CONSTRAINTS.md`, with an owner and an expiry date; never
  as a suppression in the code.
- Keep the layers: `detect`, `diagrams` and `trace` import no other Laru package, `core` never imports `runtime` or
  `trace`, and the web takes only types from `core` and `runtime`.
- No real customer data anywhere: examples are neutral (`SHOP-123`, `shop-api`, `acme`).
- A feature is done only when it was seen working on a real workspace (an isolated copy of one, never the person's own
  state): what Laru shows as unknown for a common project setup («—», «no se puede revisar», «sin medir», a version it
  could not read) is a defect of Laru to fix, not a state to show. When Laru can work the value out itself (resolve a
  build's tree, measure, read again), it does so on the action that needs it; when it cannot, it says why and the exact
  command that fixes it, as a check issue and in `context`, so an agent notices and runs it.
