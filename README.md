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

<img src="docs/images/hero.jpg" alt="One person at one screen: the hub's board lays the work of several AI agents out over build servers, a test laptop and a render workstation" width="100%">

</div>

Several AI coding agents - Claude Code, OpenAI Codex, Cursor - and your own build scripts work on the same game.
They share one Unreal editor (which is also their MCP server), one C++ build, one cook and a GPU laptop that runs
the smoke tests. Unreal Agent Hub makes them take turns: a heavy launch **waits its turn by itself**, everyone sees
**who holds what** on a live board, a restarted editor **comes back by itself** while the other chats' MCP calls wait
for it, and a machine that a person is sitting at **is never taken from them** - a remote run asks first.

One machine or many (a hub plus nodes over ssh), no daemons on the nodes, no model turns spent on waiting.

![The board: resources, a handover request, machines, timeline](docs/images/board.jpg)

## Contents

- [License: free for individuals and small studios](#license-free-for-individuals-and-small-studios)
- [Why](#why)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Connect your agents](#connect-your-agents)
- [Commands](#commands)
- [Configuration](#configuration)
- [Many chats on one project](#many-chats-on-one-project)
- [Files and logs](#files-and-logs)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Compared with](#compared-with)
- [Project status](#project-status)
- [Documentation](#documentation)
- [Contributing](#contributing) and [License](#license)

## License: free for individuals and small studios

Unreal Agent Hub is source-available under the [PolyForm Small Business License 1.0.0](LICENSE). It is free to
use, change and run for everyone below the size line, commercial work included; larger companies buy a license.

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

## Why

| What goes wrong without it | What the hub does |
|---|---|
| Two chats rebuild C++ at once and both fail on locked files | `cpp` is a lock: the second build waits its turn, then runs |
| One chat restarts the editor while another drives it over MCP | The other chats' MCP calls wait for the restart instead of hitting a dead port |
| The editor a chat closed (or that crashed) stays down until somebody notices | The board's watchdog opens it again - never during a build, never after a person closed it |
| After an editor restart every chat needs a manual MCP Reconnect | `hub mcp-proxy` keeps `unreal-mcp` connected through the restart |
| A smoke test is copied to the laptop you are using and steals its GPU | The run waits and asks you: "Yes, take it" / "Not now" |
| Two chats edit the same shared script and overwrite each other | The first chat holds the file until its change is merged |
| A required check passes on another chat's build | Builds are stamped; `hub whose build --require` refuses someone else's |
| Chat A waits for B's laptop, B waits for A's cook place - forever | Deadlocks are found and broken within seconds |

The usual fixes - "tell each chat to check first", a lock file nobody cleans up, messages between chats - cost model
turns and still race. The hub makes the scripts and hooks wait, like `flock(1)` or a CI concurrency group, and shows
the queue.

## What it does

| Area | Feature | Docs |
|---|---|---|
| **Locks** | `hub lock cpp -- build.bat` waits, runs, releases. Hooks make an agent's heavy calls (editor, UnrealBuildTool, RunUAT, `mcp__unreal-mcp__*`) wait the same way; after a timeout the call is denied with the holder's name, never forced through | [CLI](docs/CLI.md) |
| | **Places**: `slots: 2` lets two smoke runs go side by side (`--shared`), a measurement still takes the whole machine; the board shows `k/N` | [CONFIG](docs/CONFIG.md#resources) |
| | **`hold: false`** keeps a resource for the run itself, so nobody parks it over a whole build-and-check chain | [CONFIG](docs/CONFIG.md#resources) |
| | **Priorities without preemption**: a person > a chat on that machine > a chat's hold > scripts; waiting ages a request upwards; nobody is ever pushed out | [ROLES](docs/ROLES.md) |
| | **Deadlock detection**: cycles in the wait-for graph are found every 10 s and broken; `lockOrder` warns about the wrong order | [PROTOCOL](docs/PROTOCOL.md#7-deadlocks) |
| **Editor** | **Watch**: calls wait while a chat restarts the editor; the board's watchdog opens an editor that a chat closed or that crashed | [WATCH](docs/WATCH.md) |
| | **Stall alarm**: the editor down for 3 minutes under a held lock with nothing starting it raises a red banner; a hung hold on the editor is released after 10 minutes; a chat waiting for itself is told so | [WATCH](docs/WATCH.md#4-stalls-down-under-a-lock-and-nobody-starting-it) |
| | **MCP proxy**: one small stdio proxy per chat keeps `unreal-mcp` connected while the editor is down; calls wait for it and pass, no Reconnect | [MCP-PROXY](docs/MCP-PROXY.md) |
| | **App-wide calls in turn**: a level load, save-all, Play-In-Editor or `execute_python` holds the editor for that call only (UE 5.8 and 5.9 tool names) | [PROFILES](docs/PROFILES.md#app-wide-calls) |
| | **`calls.only`**: a gate for a few calls of an app - Live Coding takes `cpp` like a build, every other editor call goes straight through | [PROFILES](docs/PROFILES.md#app-wide-calls) |
| **Files** | **File gate**: the first chat that edits a shared file holds it until its change is committed or merged; edits of what the build compiles wait while another chat builds | [FILES](docs/FILES.md) |
| | **Stamps**: build scripts record who made a build (`hub stamp build`); a smoke test hears "not yours" | [CLI](docs/CLI.md#hub-stamp-and-hub-whose) |
| **Machines** | **Nodes** over a reverse ssh tunnel (or direct HTTP, or a synced folder); nothing to install as a service | [TRANSPORTS](docs/TRANSPORTS.md) |
| | **Roles**: `build`, `workstation`, `runner`, `hub`; ask for `role:runner` and get the first free one | [ROLES](docs/ROLES.md) |
| | **Presence and handover**: "I am at this laptop" (board, `hub here`, MCP) or an open Unreal on its desktop; remote runs queue and ask; the machine comes back with a "yours again" notice | [HANDOVER](docs/HANDOVER.md) |
| | **Load detector**: a workstation whose GPU memory or CPU is eaten by other apps counts as busy (`busy.ignoreProcesses` skips look-alikes) | [PROFILES](docs/PROFILES.md#the-probe) |
| **Board** | Resources with holders, timers and queues; machines with probes; a 24 h timeline; chats with their agent, background work, subagents and cloud sessions | [BOARD](docs/BOARD.md) |
| | **Usage**: what the chats' tokens would cost at API prices - today, 7 days, per chat and model | [BOARD](docs/BOARD.md#usage) |
| **Agents** | One hook command for Claude Code, Codex and Cursor; a Claude Code plugin; an MCP server (`hub_status`, `hub_hold`, `hub_release`, `hub_here`, `hub_grant`, `hub_decline`) | [AGENTS](docs/AGENTS.md), [MCP](docs/MCP.md) |
| | PowerShell module for build scripts (`Enter-HubLock`, `Invoke-HubLocked`) | [POWERSHELL](docs/POWERSHELL.md) |
| **Everywhere** | Board, CLI, hook messages and notices in English, German, French, Italian, Spanish and Russian | [BOARD](docs/BOARD.md#languages) |
| | Safe by default: board on 127.0.0.1 with Host and Origin checks, node tokens, fixed ssh commands, hooks that fail open, nothing that stops processes | [SECURITY](docs/SECURITY.md) |

### A busy day on the board

Nine chats share one build machine and a laptop. Every task runs the same pipeline: C++ build, cook (which keeps
holding the build), smoke test on the laptop. One colour is one chat; hatched bars are a stage waiting its turn.

![Three hours: each colour walks build -> cook -> smoke, and waits (hatched) while the stage ahead is taken](docs/images/timeline-pipeline.jpg)

![24 hours of the same: resource rows, chat rows (blue working, red needs you) and the load of each resource](docs/images/timeline-day.jpg)

Made-up data from `node examples/demo.cjs` (open `http://127.0.0.1:8791/?win=24`).

## How it works

```mermaid
flowchart LR
  subgraph HUB["Hub machine (build + workstation)"]
    S["build scripts<br/>hub lock / Enter-HubLock"] --> ST[("~/.unreal-agent-hub/state<br/>locks, queue, asks, events, log")]
    C1["agent chats<br/>hooks + hub MCP"] --> ST
    C1 -- "unreal-mcp" --> PX["hub mcp-proxy<br/>(one per chat)"]
    PX --> ED["Unreal editor<br/>MCP server"]
    B["board 127.0.0.1:8790<br/>HTTP + SSE, watchdog"] --- ST
    B -. "opens it again" .-> ED
  end
  subgraph NODE["Node (runner + workstation)"]
    C2["agent chats<br/>(hooks, role node)"]
    P["hub probe<br/>Unreal open? GPU busy?"]
  end
  B -- "ssh -N -R tunnel" --> NODE
  C2 -- "POST via tunnel + token" --> B
  B -- "ssh node hub probe" --> P
  U(("person")) -- "Yes, take it / Not now" --> B
```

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

## Connect your agents

| Agent | Hooks | MCP server | Notes |
|---|---|---|---|
| **Claude Code** | the plugin, or `hub install-hooks --agent claude` | the plugin | a backup of `~/.claude/settings.json` is kept |
| **OpenAI Codex** | `hub install-hooks --agent codex` (`~/.codex/hooks.json`) | `[mcp_servers.unreal-agent-hub]` in `~/.codex/config.toml` (the command prints it) | trust the hooks with `/hooks` in Codex |
| **Cursor** | runs Claude Code's hooks already; otherwise `hub install-hooks --agent cursor` | `node ~/.unreal-agent-hub/bin/hub.cjs mcp` in Cursor's MCP settings | |

Claude Code plugin:

```text
/plugin marketplace add BRANDAY/unreal-agent-hub
/plugin install unreal-agent-hub@unreal-agent-hub
```

It brings the hooks (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Notification`, `Stop`,
`SessionEnd`), the MCP server, a skill and the commands `/hub-status`, `/hub-hold`, `/hub-release`. Chats outside an
Unreal (or configured) project are left alone at once.

Keep `unreal-mcp` alive through editor restarts:

```bash
hub mcp-proxy install --agent claude --dry-run   # see what changes
hub mcp-proxy install --agent claude             # the entry keeps its name, the old URL becomes --upstream
hub mcp-proxy --probe                            # does the editor behave as the proxy assumes?
```

Finally, paste [AGENTS.snippet.md](AGENTS.snippet.md) into the project's `AGENTS.md` / `CLAUDE.md`: a dozen lines that
tell every agent how to share.

## Commands

| Command | What it does |
|---|---|
| `hub status [--json]` | Who holds what, who waits, open handover requests |
| `hub lock <res>[,<res>...] [opts] -- <cmd>` | Run a command while holding the resources (like `flock`); several are taken in the given order |
| `hub hold <res>` / `hub release <res>` | Hold a resource for this chat across several steps / let it go |
| `hub break <res> [--force] [--place N]` | Remove a stale lock (`--force`: a live one too - ask its holder first) |
| `hub here [<machine>] [--off] [--ttl N]` | "I am sitting at this machine" (presence) |
| `hub grant` / `hub decline [<res\|machine>]` | Answer a handover request: "Yes, take it" / "Not now" |
| `hub claims [--json]` / `hub claims release <path>` | Files held by chats (file gate) |
| `hub watch [status\|down\|up] [--note TEXT]` | The project's app (the editor): state; `down` = closed by a chat, it comes back |
| `hub stamp <name>` / `hub whose <name> [--require]` | Record who made a build / check it is this chat's (exit 3 if not) |
| `hub serve [--port N] [--no-tunnels]` | Start the board (`http://127.0.0.1:8790`) |
| `hub usage [--json]` / `hub usage --scan` | What the chats' tokens would cost at API prices |
| `hub mcp` / `hub mcp-proxy ...` | The hub's MCP server over stdio / the watchdog proxy in front of the editor's MCP |
| `hub install-hooks --agent A [--uninstall] [--dry-run]` | Install the hooks for `claude`, `codex` or `cursor` |
| `hub node add <id> ...` / `hub node install <id>` | Add a node / print its setup steps |
| `hub take <res> --pid N` / `hub free <res> --token T` | Low-level take and free for script wrappers |
| `hub probe` / `hub dump` / `hub duty` | This machine's load (JSON) / its chats (JSON) / make this chat the duty chat for notices |
| `hub config [--json]` / `hub doctor` / `hub version` | Merged configuration (tokens hidden) / setup check / version |

Options of `lock`, `hold` and `take`: `--ttl N`, `--note TEXT`, `--no-wait`, `--wait-min N`, `--priority N`,
`--ask` / `--no-ask`, `--chat NAME`, `--shared`. Resource names: `cpp`, a project resource (`editor` inside a project
with an overlay), `@machine`, `@node:<id>` or a pool `role:runner`.

```bash
# package: holds the build and the cook for the whole run
hub lock cpp,cook -- RunUAT.bat BuildCookRun -project=MyGame.uproject ...

# two smoke runs side by side, each in its own output folder
hub lock smoke --shared -- run_smoke.bat --out runs/a

# several editor steps that must not be interrupted
hub hold editor --note "rebuild cycle"
# ... close the editor, build, open it again ...
hub release editor

# busy? do something else
hub lock cook --no-wait -- package.bat || echo "exit 75 = cook is busy, try later"

# a required check refuses another chat's build
hub stamp build --note "after build.bat"     # end of the build script
hub whose build --require                    # start of the smoke: exit 3 if not yours
```

PowerShell:

```powershell
Import-Module ./ps/AgentHub.psm1
$l = Enter-HubLock cook; try { .\package.ps1 } finally { Exit-HubLock $l }
Invoke-HubLocked cpp, cook { .\package.ps1 }
```

Exit codes: `0` success, `1` usage error or refused action, `3` `whose --require` failed, `75` the resource could not
be taken (busy with `--no-wait`, timeout, unknown name); otherwise `hub lock` returns the command's own code
([CLI](docs/CLI.md#exit-codes)).

## Configuration

Three layers, merged:

| Layer | File | What goes there |
|---|---|---|
| Machine | `~/.unreal-agent-hub/config.json` | role and id, machine resources (`cpp`), nodes and their tokens, priorities, aging, presence, handover, `lang`, `lockOrder` |
| Project | `.unreal-agent-hub.json` next to the `.uproject` | project resources (`editor`, `cook`, `smoke`), gates, shared files, watch, MCP proxy |
| Profile | `profiles/unreal.json` (built in), `profiles/generic.json` | which chats take part, which calls are heavy, app-wide calls, what "busy" means for a machine |

A fuller project overlay - places, a run-only resource, an app-wide editor call, Live Coding on `cpp`, a live
Blender, shared files:

```json
{
  "project": "MyGame", "profile": "unreal",
  "resources": [
    { "id": "cook",    "ttlMin": 180, "slots": 4, "label": "Cook / packaged" },
    { "id": "smoke",   "ttlMin": 90,  "slots": 2, "hold": false, "label": "Smoke" },
    { "id": "editor",  "ttlMin": 30,  "label": "Editor" },
    { "id": "blender", "ttlMin": 30,  "label": "Blender (live)" }
  ],
  "gates": [
    { "tools": "^mcp__unreal-mcp__", "resource": "editor", "mode": "wait",
      "calls": { "ttlMin": 30, "tools": [ { "tool": "pie_start_smoke", "until": "pie_collect_smoke" }, "pie_collect_smoke" ] } },
    { "tools": "^mcp__unreal-mcp__", "resource": "cpp", "mode": "wait",
      "calls": { "inherit": false, "only": true, "tools": [ "CompileLiveCoding" ] } },
    { "tools": "^mcp__blender__", "resource": "blender", "mode": "wait" }
  ],
  "files": {
    "claim": ["Scripts/**", "Tools/**", "Config/*.ini"],
    "free": ["**/*.md"],
    "claimBranches": ["task/*"],
    "quietMin": 20
  },
  "watch": { "start": ["powershell", "-NoProfile", "-File", "Tools/start_editor.ps1"] }
}
```

Every key, the node keys, environment variables (`UAH_HOME`, `UAH_USAGE`, `UAH_MCP_PROXY_*`, ...) and full examples:
[CONFIG](docs/CONFIG.md); gates, app-wide calls and the probe: [PROFILES](docs/PROFILES.md); shared files:
[FILES](docs/FILES.md); the watchdog: [WATCH](docs/WATCH.md). Ready-made files:
[examples/config.hub.json](examples/config.hub.json), [examples/config.node.json](examples/config.node.json),
[examples/.unreal-agent-hub.json](examples/.unreal-agent-hub.json).

## Many chats on one project

The hub was built for a project where a dozen agent chats work at once. A setup that works well:

- **One task per chat.** Each chat owns one task from plan to done. It splits the work first: offline (scripts, data,
  C++ before the build, headless tools, documents), the editor (only for a concrete operation), the test machine (the
  final run). Most of the time it needs no shared resource at all.
- **A coordinator chat** collects what waits for the person - questions, plans to approve, finished tasks - so the
  person reads one queue instead of a dozen chats. Task chats send it their questions; the person's answers go back
  to the chat that asked. The hub does not need it, but the board makes its job easy: it shows which chats work,
  which wait for a resource and which wait for the person.
- **A duty chat** (`hub duty`) receives the hub's notices: handover requests, "the machine is yours again".
- **Heavy steps go through scripts.** Build, package, editor restart and smoke runs are scripts under `hub lock`, so
  the queue holds for agents and people alike. Hooks catch what an agent starts by hand.
- **Stamps close the loop.** The build script stamps the build; the final check runs with `hub whose build --require`,
  so no chat reports "done" on another chat's build.
- **People decide.** A request "may I take your machine?" is answered only with the person's own words; a live lock
  of another chat is broken only by the person.

## Files and logs

Everything lives in `~/.unreal-agent-hub` (move it with `UAH_HOME`):

| Path | What |
|---|---|
| `config.json` | the machine config |
| `bin/hub.cjs` | a shim the hooks and nodes call |
| `state/*.json` | locks (`<key>.json`, places `<key>.<n>.json`), queue, asks, presence |
| `state/log.txt` | the lock journal for people: `TAKE`, `WAIT`, `FREE`, `BREAK`, `ASK`, `GRANT`, `CLAIM`, `DEADLOCK`, ... (the board shows the last 30 lines) |
| `state/events.jsonl` | the same events as JSON lines, tied by token - the timeline reads it |
| `state/chats.jsonl` | chat states for the timeline |
| `state/watch/<project>.*.json` | the editor's `down` marker and stall alarms |
| `state/mcp-proxy/` | one status file per running proxy, the installed entries |
| `state/usage/` | the usage cache |
| `state/hook-errors.log` | hook errors (hooks fail open, so look here when a hook seems to do nothing) |

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| A chat is not on the board, hooks do nothing | Run `hub doctor`: it shows where each agent's hooks are installed and whether the board answers. Hooks act only in a project with a `*.uproject` or an overlay nearby. Errors go to `state/hook-errors.log` |
| "Resource X is busy" / exit code `75` | Someone holds it: `hub status` or the board shows who and since when. Do other work and try later. Never break a live lock of another chat - ask its holder |
| A lock is left after a crash | The board removes stale locks itself (dead holder or TTL over). `hub break <res>` removes a stale one by hand; `--force` breaks a live one - only after asking the holder |
| After an editor restart the `unreal-mcp` tools are gone | The agent gave up on the dead server. Install the proxy: `hub mcp-proxy install --agent claude`. Without it, reconnect the server in the agent (`/mcp` in Claude Code) |
| MCP calls wait for a long time | The editor is being restarted (a build, a `down` marker, the watchdog starting it); `hub watch status` says which. A red stall banner means it is down under a held lock with nothing starting it: start it, or `hub release` the hold |
| A call is refused with `SELFSTALL` in the log | This chat holds the busy lock itself and the editor is not running: start the editor or release the lock |
| The editor is not opened again | No `watch.start` in the overlay, a build or cook is running, or a person closed it (the watchdog never reopens those) |
| `DEADLOCK` / `CYCLE` in the log | Two waiters held what the other needed; the youngest gave up. Take resources in one order (`lockOrder` in the machine config warns when you don't) |
| Live Coding waits for another chat's build, or every editor call waits for `cpp` | Give the `cpp` gate `"calls": {"only": true, "tools": ["CompileLiveCoding"]}` (0.12.0+) |
| A machine is "busy" with nobody at it | A process matches `busy.processes` (for example a launcher overlay): add it to `busy.ignoreProcesses`, or check the GPU and CPU load in `hub probe` |
| A node is missing under Machines | `ssh <alias> node .unreal-agent-hub/bin/hub.cjs probe` must work from the hub; compare the node's token with `hub config`; restart `hub serve` |
| The board port 8790 is taken | `hub serve` exits 0 when the board already runs; otherwise `hub serve --port N` and `port` in the config |
| Cyrillic or other names garbled in PowerShell | Update to 0.6.1 or newer: the module reads hub output as UTF-8 |

## FAQ

**Does it stop or kill anything?** No. It only makes new work wait. A live lock is removed only by
`hub break --force`, which you run yourself; the board removes only stale locks. One exception in the unreal profile:
a *hold* on the editor whose holder runs nothing while the editor has been down for 10 minutes is released, and the
editor is started again (`watch.release`, `releaseMin: 0` turns it off; [WATCH](docs/WATCH.md#4-stalls-down-under-a-lock-and-nobody-starting-it)).

**What if the hub is down or a hook fails?** Hooks fail open: the chat works as if there were no hub.

**Does waiting cost tokens?** No. The hook or script waits; the model is not involved until the call goes through.

**How does it know a person is at a machine?** An explicit mark (board, `hub here`, `hub_here`), or the profile's
processes in a desktop session (an open Unreal), or load above the profile's thresholds.

**Will a remote run take my machine while I am away from the keyboard?** Only if you said so. It waits and asks;
"Yes, take it" lets in that one run, and your presence mark comes back when it ends.

**Why not just a lock file in the repo?** Several worktrees and machines, stale files after crashes, a queue order
everyone agrees on, deadlocks, and people's presence - see [PROTOCOL](docs/PROTOCOL.md) and
[MIGRATION](docs/MIGRATION.md).

**Is the board exposed to the network?** No. It listens on 127.0.0.1 and refuses unknown `Host` headers; nodes reach
it through the ssh tunnel with a token.

**Blender?** A live Blender driven over its MCP is a resource like the editor (`mcp__blender__*` gated on `blender`);
headless Blender runs need no lock. Renders and bakes that share the GPU with Unreal: `profiles/examples/blender.json`.

## Compared with

| | Queue | Other machines | People's presence | Agent hooks | Editor restarts | Board |
|---|---|---|---|---|---|---|
| **Unreal Agent Hub** | priorities + aging, places, deadlock detection | yes (ssh tunnel, HTTP, folder) | yes, with handover requests | Claude Code, Codex, Cursor | calls wait, watchdog, MCP proxy | yes |
| claude-presence (MCP) | no (advisory locks) | no | no | Claude Code | no | no |
| Claude Coordination MCP | no (file locks, tasks) | no | no | Claude Code | no | no |
| Jenkins Lockable Resources | yes | yes (Jenkins agents) | no | no | no | Jenkins UI |
| HTCondor desktop policy | yes (cluster) | yes | yes (idle machines only) | no | no | no |
| `flock(1)` | wait only | no | no | no | no | no |

## Project status

**Version 0.12.0** (2026-11-27). In daily use since October 2026 on a production Unreal Engine project (UE 5.8, now
5.9) with many parallel chats and a second machine for test runs. Built and tested on Windows 11 with Node.js 24;
macOS and Linux paths exist but are less tested.

Tested (95 tests, `node:test`): the lock protocol including multi-process races, places, queue, deadlocks, handover,
hooks for the three agents with documented payloads, the file gate, watch and stalls, app-wide calls, the MCP proxy
(fake editors of UE 5.8 and a later plugin; checked by hand against a live UE 5.8 editor), usage, the board, MCP and
the PowerShell module.

Not yet: on-demand probes over direct HTTP, the write side of the folder transport, delivering notices into a chat
over Claude's messaging socket (they are queued), verification of the Codex plugin manifest on a live install.

```bash
npm test                           # node:test, no dependencies
npm run board:build                # rebuild the board page from web-src/ (React + Mantine)
node examples/demo.cjs --lang en   # a busy made-up day on http://127.0.0.1:8791
```

What changed in each version: [CHANGELOG](CHANGELOG.md).

## Documentation

| Topic | |
|---|---|
| The idea | [ARCHITECTURE](docs/ARCHITECTURE.md) · [PROTOCOL](docs/PROTOCOL.md) · [ROLES](docs/ROLES.md) |
| Setting it up | [CONFIG](docs/CONFIG.md) · [PROFILES](docs/PROFILES.md) · [FILES](docs/FILES.md) · [TRANSPORTS](docs/TRANSPORTS.md) · [MIGRATION](docs/MIGRATION.md) |
| Using it | [CLI](docs/CLI.md) · [POWERSHELL](docs/POWERSHELL.md) · [BOARD](docs/BOARD.md) · [HANDOVER](docs/HANDOVER.md) |
| The editor | [WATCH](docs/WATCH.md) · [MCP-PROXY](docs/MCP-PROXY.md) |
| Agents | [AGENTS](docs/AGENTS.md) · [MCP](docs/MCP.md) · [AGENTS.snippet.md](AGENTS.snippet.md) |
| Safety | [SECURITY](docs/SECURITY.md) |

## Contributing

Issues and pull requests are welcome; pull requests need the [Contributor License Agreement](CLA.md) (a checkbox in
the template). See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: privately, see
[docs/SECURITY.md](docs/SECURITY.md#reporting).

## License

[PolyForm Small Business License 1.0.0](LICENSE) - source-available, not OSI open source. Free for individuals,
non-commercial use and small companies (under 100 people and 1M USD revenue); everyone else needs a commercial
license: [COMMERCIAL.md](COMMERCIAL.md) says how to ask.

Unreal Agent Hub is an independent project. It is not affiliated with, endorsed or sponsored by Anthropic, OpenAI,
Anysphere (Cursor) or Epic Games. Claude Code, Codex, Cursor and Unreal Engine are named only as tools this
project works with; the names are trademarks of their owners.
