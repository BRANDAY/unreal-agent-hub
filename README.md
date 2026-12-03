<div align="center">

# Unreal Agent Hub

**One Unreal editor, one C++ build, one cook, one test machine - and many AI agent chats.
The hub is the queue between them.**

[![Version](https://img.shields.io/badge/version-0.12.0-blue)](CHANGELOG.md)
[![License: PolyForm Small Business](https://img.shields.io/badge/license-PolyForm%20Small%20Business%201.0.0-green)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](package.json)
[![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen)](package.json)
[![Tests: 95 passing](https://img.shields.io/badge/tests-95%20passing-brightgreen)](test)
[![Agents](https://img.shields.io/badge/agents-Claude%20Code%20%7C%20Codex%20%7C%20Cursor-8A2BE2)](docs/AGENTS.md)
[![Unreal Engine 5](https://img.shields.io/badge/Unreal%20Engine-5.8%20%7C%205.9-0E1128?logo=unrealengine)](docs/PROFILES.md)
[![Six languages](https://img.shields.io/badge/i18n-EN%20DE%20FR%20IT%20ES%20RU-orange)](docs/BOARD.md#languages)

<img src="docs/images/hero.jpg" alt="Unreal Agent Hub in one picture: a person at one screen, the board laying out who holds the C++ build, the cook, the editor and the smoke tests, while several AI agents queue their work over build servers, a test laptop and a render workstation" width="100%">

</div>

Several AI coding agents - Claude Code, OpenAI Codex, Cursor - and your own build scripts work on the same game.
They share one Unreal editor (which is also their MCP server), one C++ build, one cook and a GPU laptop that runs
the smoke tests. Unreal Agent Hub is for the developer or small studio that runs many agent chats on one Unreal
project: it makes them take turns. A heavy launch **waits its turn by itself**, everyone sees **who holds what** on a
live board, a restarted editor **comes back by itself** while the other chats' MCP calls wait for it, and a machine
that a person is sitting at **is never taken from them** - a remote run asks first. One machine or many (a hub plus
nodes over ssh), no daemons on the nodes, no model turns spent on waiting.

**Node.js >= 18, no runtime dependencies · board: React 19 + Mantine 9 · Windows 11 (macOS, Linux less tested) ·
PolyForm Small Business 1.0.0 · version 0.12.0**

## Contents

- [Quick start](#quick-start)
- [How it works](#how-it-works) - C4 levels 1-3
- [Screenshots](#screenshots)
- [Documentation](#documentation)
- [Limitations and status](#limitations-and-status)
- [License](#license) and [Contributing](#contributing)

## Quick start

### 1. Install

```bash
npm i -g unreal-agent-hub     # or: git clone https://github.com/BRANDAY/unreal-agent-hub && node bin/hub.cjs
hub doctor                    # Node version, config, state folder, board port, hooks
```

Node.js 18 or newer; nothing from npm at runtime.

### 2. Describe the machine - `~/.unreal-agent-hub/config.json`

```json
{
  "role": "hub", "id": "studio", "label": "Studio PC",
  "roles": ["hub", "build", "workstation"],
  "lang": "auto",
  "resources": [ { "id": "cpp", "scope": "machine", "ttlMin": 90, "label": "C++ build", "icon": "cpp" } ]
}
```

### 3. Describe the project - `.unreal-agent-hub.json` next to the `.uproject`

```json
{
  "project": "MyGame", "profile": "unreal",
  "resources": [
    { "id": "editor", "ttlMin": 30,  "label": "Editor", "icon": "editor" },
    { "id": "cook",   "ttlMin": 180, "slots": 4, "label": "Cook / packaged build", "icon": "cook" },
    { "id": "smoke",  "ttlMin": 90,  "slots": 2, "hold": false, "label": "Smoke test", "icon": "smoke" }
  ],
  "gates": [ { "tools": "^mcp__unreal-mcp__", "resource": "editor", "mode": "wait" } ],
  "watch": { "start": ["powershell", "-NoProfile", "-File", "Tools/start_editor.ps1"] }
}
```

### 4. Run

```bash
hub serve                                                  # the board: http://127.0.0.1:8790 (hooks also start it)
hub lock cpp -- build.bat MyGameEditor Win64 Development   # waits its turn, runs, releases
hub status                                                 # who holds what, who waits
```

### 5. A second machine (optional) - for example a laptop that runs smoke tests

1. On the hub: `hub node add laptop --ssh laptop --roles runner,workstation` - writes the node into the config and
   prints the node's config with its token.
2. On the laptop: install the hub and save the printed JSON as `~/.unreal-agent-hub/config.json` (`"role": "node"`).
3. Check from the hub that `ssh laptop node .unreal-agent-hub/bin/hub.cjs probe` works (your ssh keys; the hub
   never creates or changes keys).
4. Restart `hub serve`: it opens the tunnel and shows the laptop under **Machines**.
5. Runs take the laptop with `hub lock @node:laptop -- ...` (or `role:runner`). If you sit at the laptop, they wait
   and ask you.

`hub node install laptop` prints the same steps again.

### 6. Connect your agents

```bash
hub install-hooks --agent claude     # or codex, cursor; --dry-run shows the change first
hub mcp-proxy install --agent claude # keeps unreal-mcp connected through editor restarts
```

Claude Code can take the plugin instead (`/plugin marketplace add BRANDAY/unreal-agent-hub`, then
`/plugin install unreal-agent-hub@unreal-agent-hub`). Paste [AGENTS.snippet.md](AGENTS.snippet.md) into the
project's `AGENTS.md` / `CLAUDE.md`. Codex, Cursor, the commands and every option: the [user guide](docs/GUIDE.md).

## How it works

A **resource** is a named lock with a TTL (and optionally several places): a thing on the hub (`cpp`, a project's
`editor`, `cook`, `smoke`) or a whole machine (`@node:laptop`). The **holder** is a script (alive while its pid
lives), a chat's hold (while the agent runs), a node chat, or a person's presence. **Gates** in the profile and the
project overlay decide which agent calls wait for which resource. All state is plain JSON files with atomic create
and rename-aside break - no mutex, no database, any language can join ([PROTOCOL](docs/PROTOCOL.md),
[ARCHITECTURE](docs/ARCHITECTURE.md)).

```mermaid
sequenceDiagram
  participant A as Chat A
  participant H as Hub
  participant B as Chat B
  A->>H: hub lock cpp -- build.bat
  H-->>A: TAKE cpp
  B->>H: PreToolUse: Bash "Build.bat ..."
  H-->>B: WAIT (cpp held by Chat A)
  Note over B: the hook waits, the model is not called
  A->>H: build done, FREE cpp
  H-->>B: GO - the call runs
```

The diagrams below follow the [C4 model](https://c4model.com/): each level zooms into the one before it. They are
drawn by [`docs/images/make_diagrams.py`](docs/images/make_diagrams.py) (`python docs/images/make_diagrams.py`).

### Level 1 · System context

Who uses the hub and what it talks to.

![C4 level 1: the developer gives tasks to the AI agent chats and watches the hub's board; the chats and the build scripts ask the hub before heavy work; the hub forwards MCP calls to the Unreal Editor and starts it again, keeps ssh tunnels and probes to other machines, and reads the Claude records for chat titles, subagents and usage](docs/images/c4-context.png)

### Level 2 · Containers

What runs on the hub machine, and where the state lives. A node runs the same package in role `node`: its hooks
post to the board through the tunnel, and `hub probe` says what the machine is busy with.

![C4 level 2: agent chats run the hook command, the hub MCP server and the MCP proxy; build scripts run the CLI or the PowerShell module; hook, MCP server and CLI take and free locks in the state store; the board reads and writes it, keeps the tunnels to other machines, reads the Claude records and starts the editor again; the MCP proxy forwards calls to the editor](docs/images/c4-containers.png)

| Container | Technology | What it does |
|---|---|---|
| **Hook command** | `hub hook` - Node.js, one short process per agent event | Records the chat for the board; a heavy call (gate) waits for its resource or is denied after `gateWaitSec`; fails open |
| **Hub MCP server** | `hub mcp` - Node.js, MCP over stdio, one per chat | `hub_status`, `hub_hold`, `hub_release`, `hub_here`, `hub_grant`, `hub_decline` |
| **MCP proxy** | `hub mcp-proxy --stdio` - Node.js, one per chat | Stands in front of the editor's MCP server (`127.0.0.1:8000/mcp`): answers `initialize` and the lists from its cache, holds calls while the editor restarts, re-opens the editor session |
| **CLI** | `hub` - `bin/hub.cjs` | `lock`, `hold`, `release`, `status`, `stamp`, `whose`, `watch`, `node`, `install-hooks`, `doctor` ... |
| **PowerShell module** | `ps/AgentHub.psm1` | `Enter-HubLock`, `Exit-HubLock`, `Invoke-HubLocked`, `Get-HubStatus`, `Set-HubStamp`, `Assert-HubOwn`; wraps the CLI |
| **Board** | `hub serve` - Node.js HTTP + SSE on `127.0.0.1:8790`; page `web/` (React 19, Mantine 9, Vite) | The live page and its actions; ssh tunnels, probes and holds of nodes; the editor watchdog (every 30 s); chats, subagents, usage |
| **State store** | JSON files in `~/.unreal-agent-hub/state` (`UAH_HOME`) | Locks and places, waiters, asks, presence, chats, `events.jsonl`, `log.txt` - atomic create, rename-aside break ([PROTOCOL](docs/PROTOCOL.md)) |

No daemon is required: scripts and hooks read and write the store directly. The board is needed for nodes and for
people, and the hooks start it when its port is silent.

### Level 3 · Components

The modules of `lib/`: the path of a heavy call, shared by the hook, the MCP server and the CLI, and the board.

![C4 level 3: in the lock path a tool call goes through the agent adapters, the hook, config and profiles, the gates and the lock client, which uses the queue and deadlock check, handover and presence, and the store that writes the state files; in the board the HTTP and SSE server feeds the page and drives nodes and transports, the watchdog and chats and usage, and reads the state files](docs/images/c4-components.png)

### Level 4 · Code

The source is in [`lib/`](lib) (the CLI: [`bin/hub.cjs`](bin/hub.cjs), the board page: [`web-src/`](web-src)). Every
module, a heavy call step by step and the design choices: [ARCHITECTURE](docs/ARCHITECTURE.md); the lock protocol
for other languages: [PROTOCOL](docs/PROTOCOL.md).

## Screenshots

The board on made-up data (`node examples/demo.cjs`, then `http://127.0.0.1:8791`): a handover request, the
resources with holders, timers and queues, a laptop with a person at it, the chats.

![The board: a request "Studio PC asks for Laptop", the C++ build held by a Codex chat with a queue, the cook held by a Claude chat, a laptop with a person at it, and the list of chats with their state and resources](docs/images/screenshots/board.png)

Nine chats share one build machine and a laptop; one colour is one chat, hatched bars are a stage waiting its turn.

![Three hours: each colour walks build -> cook -> smoke, and waits (hatched) while the stage ahead is taken](docs/images/timeline-pipeline.jpg)

## Documentation

| Document | What is in it |
|---|---|
| [User guide](docs/GUIDE.md) | Why, what it does, connecting the agents, commands, configuration, many chats on one project, files and logs, troubleshooting, FAQ, comparison |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Concepts, processes, a heavy call end to end, the source layout, design choices |
| [PROTOCOL](docs/PROTOCOL.md) | The lock files, the queue, places, handover, deadlocks - enough to write a client in another language |
| [ROLES](docs/ROLES.md) | Machine roles, pools such as `role:runner`, presence, priorities and who gets a resource next |
| [CONFIG](docs/CONFIG.md) | Every key of the machine file and the project overlay, resource names, environment variables, examples |
| [PROFILES](docs/PROFILES.md) | Profiles, gates, app-wide calls and `calls.only`, the probe and what "busy" means |
| [FILES](docs/FILES.md) | The file gate: shared files held until the change is merged |
| [TRANSPORTS](docs/TRANSPORTS.md) | How nodes and the hub reach each other: reverse ssh tunnel (built), direct HTTP and a synced folder (partly built) |
| [HANDOVER](docs/HANDOVER.md) | Presence, "may I take your machine?", the "yours again" notice |
| [WATCH](docs/WATCH.md) | The editor watchdog, calls that wait through a restart, stall alarms |
| [MCP-PROXY](docs/MCP-PROXY.md) | The proxy in front of `unreal-mcp`: setup, behaviour, `--probe` |
| [BOARD](docs/BOARD.md) | The board page section by section, languages, notifications, its HTTP endpoints and access checks |
| [CLI](docs/CLI.md) | Every command, its options and exit codes |
| [POWERSHELL](docs/POWERSHELL.md) | The PowerShell module for build scripts |
| [AGENTS](docs/AGENTS.md) | Hook events and payloads of Claude Code, Codex and Cursor; installing hooks; plugin manifests |
| [MCP](docs/MCP.md) | The hub's own MCP server: its six tools, who owns a hold, registering it in each agent |
| [MIGRATION](docs/MIGRATION.md) | Moving a project from its own lock scripts to the hub in small, reversible steps |
| [SECURITY](docs/SECURITY.md) | The threat model: the board, nodes, ssh, what leaves a node, fail open; reporting |
| [CHANGELOG](CHANGELOG.md) | What changed in each version |

## Limitations and status

- **Advisory, not enforced.** Only work that goes through the hub waits: agent calls caught by the hooks and scripts
  under `hub lock`. Hooks fail open - with the hub down, chats work as if there were none.
- **Never preempts, never kills.** A live lock is broken only by a person (`hub break --force`); priorities order the
  queue only.
- **Local board.** It listens on 127.0.0.1 only; nodes reach it through an ssh tunnel with a token.
- **Tested on Windows 11 with Node.js 24** (95 tests, `node:test`); macOS and Linux paths exist but are less tested.
- **Not yet:** on-demand probes over direct HTTP, the write side of the folder transport, delivering notices into a
  chat over Claude's messaging socket (they are queued), the Codex plugin manifest and Codex/Cursor hook names on a
  live install.

**Version 0.12.0** (2026-11-27). In daily use since October 2026 on a production Unreal Engine project (UE 5.8, now
5.9) with many parallel chats and a second machine for test runs.

```bash
npm test                           # node:test, no dependencies
npm run board:build                # rebuild the board page from web-src/ (React + Mantine)
node examples/demo.cjs --lang en   # a busy made-up day on http://127.0.0.1:8791
```

## License

Unreal Agent Hub is source-available under the [PolyForm Small Business License 1.0.0](LICENSE) - not OSI open
source. It is free to use, change and run for everyone below the size line, commercial work included; larger
companies buy a license.

| Can I use it? | |
|---|---|
| Individual, hobby, study, non-commercial project | **Yes, free** |
| Studio or company with fewer than 100 people **and** under ~1M USD revenue last year | **Yes, free** - including for commercial games |
| Larger studio or company | **Needs a license** - [contact us](COMMERCIAL.md) |

- **Does the license touch my game?** No. The hub is a development tool; it does not ship inside your game, and the
  license has no claim on what you make with it.
- **I am a freelancer working for a big studio.** The license follows the company you work for: the studio needs
  the license, not you personally.
- **Why this model?** Like Unreal Engine's "free until you earn 1M USD": small teams pay nothing, large companies
  that get real value pay a fair price. Unsure whether you qualify? [Ask](COMMERCIAL.md) - that is the point.

Unreal Agent Hub is an independent project. It is not affiliated with, endorsed or sponsored by Anthropic, OpenAI,
Anysphere (Cursor) or Epic Games. Claude Code, Codex, Cursor and Unreal Engine are named only as tools this
project works with; the names are trademarks of their owners.

## Contributing

Issues and pull requests are welcome; pull requests need the [Contributor License Agreement](CLA.md) (a checkbox in
the template). See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: privately, see
[docs/SECURITY.md](docs/SECURITY.md#reporting).
