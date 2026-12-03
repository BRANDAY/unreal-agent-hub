"""Draw the README's C4 diagrams (levels 1-3) of Unreal Agent Hub.

    python docs/images/make_diagrams.py

Writes the SVG sources next to this file and, if Microsoft Edge is installed, a PNG of each
(rendered at twice the size). Edit the texts and coordinates below and run it again.
The facts come from the code: bin/hub.cjs, lib/, lib/server/, ps/, web/ (checked 2026-12-03, version 0.12.0).
"""
from __future__ import annotations

import html
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONT = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif"

# C4 colours (the usual ones from the C4 model's examples)
PERSON = "#08427b"
SYSTEM = "#1168bd"
CONTAINER = "#438dd5"
COMPONENT = "#85bbf0"
EXTERNAL = "#8a8a8a"
STORE = "#438dd5"
LINE = "#5f6b7a"


def esc(s: str) -> str:
    return html.escape(s, quote=True)


def wrap(text: str, width: float, size: float, factor: float = 0.53) -> list[str]:
    """Greedy word wrap by an estimate of the average glyph width."""
    max_chars = max(4, int(width / (size * factor)))
    out, cur = [], ""
    for word in text.split():
        if cur and len(cur) + 1 + len(word) > max_chars:
            out.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}".strip()
    if cur:
        out.append(cur)
    return out


class Svg:
    def __init__(self, w: int, h: int, bg: str = "#ffffff", border: bool = True):
        self.w, self.h = w, h
        self.parts: list[str] = []
        self.defs = f"""<defs>
  <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
    <path d="M0 0L10 5L0 10Z" fill="{LINE}"/></marker>
  <marker id="arrT" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
    <path d="M0 0L10 5L0 10Z" fill="#5eead4"/></marker>
  <marker id="arrA" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
    <path d="M0 0L10 5L0 10Z" fill="#fbbf24"/></marker>
  <filter id="sh" x="-10%" y="-10%" width="120%" height="130%">
    <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0b1220" flood-opacity="0.18"/></filter>
</defs>"""
        if border:
            self.add(f'<rect x="0.5" y="0.5" width="{w-1}" height="{h-1}" rx="18" fill="{bg}" stroke="#d6dde6"/>')
        else:
            self.add(f'<rect width="{w}" height="{h}" fill="{bg}"/>')

    def add(self, s: str) -> None:
        self.parts.append(s)

    def text(self, x, y, s, size=15, fill="#1f2937", weight=400, anchor="start", opacity=1.0, italic=False):
        style = ' font-style="italic"' if italic else ""
        self.add(f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" font-weight="{weight}" '
                 f'text-anchor="{anchor}" opacity="{opacity}"{style}>{esc(s)}</text>')

    def block(self, cx, cy, name, kind, desc, w, fg="#ffffff", name_size=17, desc_size=14):
        """Name, [kind], description, centred on (cx, cy)."""
        lines = [(name, name_size, 700, 1.0)]
        lines += [(k, 13, 400, 0.85) for k in wrap(kind, w, 13)]
        d = wrap(desc, w, desc_size) if desc else []
        heights = [name_size * 1.3] + [13 * 1.35] * (len(lines) - 1) + ([6] if d else []) + [desc_size * 1.35] * len(d)
        y = cy - sum(heights) / 2 + name_size
        for i, (s, size, wt, op) in enumerate(lines):
            self.text(cx, y, s, size, fg, wt, "middle", op)
            y += 13 * 1.35 if i < len(lines) - 1 else 0
            if i == 0:
                y += 0  # spacing handled by next line height
        y += 6 + desc_size * 1.35 if d else 0
        for s in d:
            self.text(cx, y, s, desc_size, fg, 400, "middle", 0.95)
            y += desc_size * 1.35

    def box(self, x, y, w, h, name, kind, desc, fill, fg="#ffffff", dashed=False, rx=12):
        dash = ' stroke-dasharray="7 5"' if dashed else ""
        stroke = "#5f6b7a" if dashed else fill
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" '
                 f'stroke-width="1.5"{dash} filter="url(#sh)"/>')
        self.block(x + w / 2, y + h / 2, name, kind, desc, w - 28, fg)

    def person(self, cx, top, w, h, name, kind, desc, fill=PERSON):
        r = 27
        self.add(f'<circle cx="{cx}" cy="{top + r}" r="{r}" fill="{fill}" filter="url(#sh)"/>')
        self.add(f'<rect x="{cx - w / 2}" y="{top + 2 * r - 4}" width="{w}" height="{h}" rx="26" fill="{fill}" filter="url(#sh)"/>')
        self.block(cx, top + 2 * r - 4 + h / 2, name, kind, desc, w - 32)

    def store(self, x, y, w, h, name, kind, desc, fill=STORE, fg="#ffffff"):
        e = 12
        self.add(f'<path d="M{x} {y + e}V{y + h - e}A{w / 2} {e} 0 0 0 {x + w} {y + h - e}V{y + e}" fill="{fill}" filter="url(#sh)"/>')
        self.add(f'<ellipse cx="{x + w / 2}" cy="{y + e}" rx="{w / 2}" ry="{e}" fill="{fill}"/>')
        self.add(f'<ellipse cx="{x + w / 2}" cy="{y + e}" rx="{w / 2}" ry="{e}" fill="none" stroke="#ffffff" stroke-opacity="0.55"/>')
        self.block(x + w / 2, y + h / 2 + 6, name, kind, desc, w - 28, fg)

    def boundary(self, x, y, w, h, name, kind):
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="#f5f8fc" stroke="#7a8796" '
                 f'stroke-width="1.5" stroke-dasharray="9 6"/>')
        self.text(x + 18, y + h - 34, name, 16, "#334155", 700)
        self.text(x + 18, y + h - 15, kind, 13, "#475569")

    def arrow(self, pts, label="", tech="", lx=None, ly=None, anchor="middle", dashed=False, width=230, marker="arr",
              color=LINE, label_color="#334155", bg=False):
        d = "M" + "L".join(f"{px} {py}" for px, py in pts)
        dash = ' stroke-dasharray="6 5"' if dashed else ""
        self.add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.6"{dash} marker-end="url(#{marker})"/>')
        if label:
            if lx is None:
                (ax, ay), (bx, by) = pts[len(pts) // 2 - 1], pts[len(pts) // 2]
                lx, ly = (ax + bx) / 2, (ay + by) / 2 - 8
            y = ly
            lines = wrap(label, width, 13.5)
            if bg:
                n = len(lines) + (len(wrap(f"[{tech}]", width, 12.5)) if tech else 0)
                longest = max([len(x) for x in lines] + ([len(tech) + 2] if tech else [])) * 13.5 * 0.55
                bx = lx - longest / 2 if anchor == "middle" else (lx if anchor == "start" else lx - longest)
                self.add(f'<rect x="{bx - 6}" y="{ly - 14}" width="{longest + 12}" height="{n * 17 + 4}" rx="4" fill="#ffffff"/>')
            for s in lines:
                self.text(lx, y, s, 13.5, label_color, 600, anchor)
                y += 17
            if tech:
                for s in wrap(f"[{tech}]", width, 12.5):
                    self.text(lx, y, s, 12.5, "#64748b", 400, anchor)
                    y += 16

    def legend(self, x, y, items):
        for fill, label, shape in items:
            if shape == "person":
                self.add(f'<circle cx="{x + 9}" cy="{y - 5}" r="8" fill="{fill}"/>')
            elif shape == "dashed":
                self.add(f'<rect x="{x}" y="{y - 13}" width="18" height="16" rx="4" fill="none" stroke="#5f6b7a" stroke-dasharray="4 3"/>')
            else:
                self.add(f'<rect x="{x}" y="{y - 13}" width="18" height="16" rx="4" fill="{fill}"/>')
            self.text(x + 26, y, label, 13, "#475569")
            x += 34 + len(label) * 6.9

    def save(self, name: str) -> Path:
        body = "\n".join(self.parts)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" '
               f'height="{self.h}" font-family="{FONT}">\n{self.defs}\n{body}\n</svg>\n')
        p = HERE / f"{name}.svg"
        p.write_text(svg, encoding="utf-8", newline="\n")
        return p




# ---------------------------------------------------------------- C4 level 1: system context

def context() -> Path:
    s = Svg(1200, 740)
    s.text(36, 48, "Level 1 · System context", 22, "#0f172a", 700)
    s.text(36, 74, "Who uses Unreal Agent Hub and what it talks to.", 15, "#475569")
    s.person(170, 100, 250, 116, "Developer", "[Person]",
             "Gives the chats their tasks, watches the board, answers \"may I take your machine?\".")
    s.box(45, 340, 250, 150, "AI agent chats", "[Software System: Claude Code, OpenAI Codex, Cursor]",
          "Many chats at once, one task each.", EXTERNAL)
    s.box(45, 560, 250, 130, "Build scripts", "[Software System: batch, PowerShell]",
          "C++ build, cook, package, smoke tests.", EXTERNAL)
    s.box(465, 300, 290, 220, "Unreal Agent Hub", "[Software System: Node.js >= 18, no runtime dependencies]",
          "Makes heavy work take turns on shared resources; shows who holds what and who waits.", SYSTEM)
    s.box(905, 110, 260, 150, "Unreal Editor", "[Software System: UE 5.8 / 5.9, its MCP server]",
          "One editor per project, driven by the chats.", EXTERNAL)
    s.box(905, 320, 260, 150, "Other machines", "[Software System: nodes - a test laptop, a runner]",
          "The same package in role node; no service.", EXTERNAL)
    s.box(905, 540, 260, 140, "Claude records", "[files: Claude Code journals, the desktop app's sessions]",
          "Chat titles, subagents, cloud sessions, token usage.", EXTERNAL)
    s.arrow([(295, 190), (610, 190), (610, 300)], "Watches the board, answers handover requests",
            "browser, http://127.0.0.1:8790", lx=455, ly=130, width=330)
    s.arrow([(170, 270), (170, 340)], "Gives tasks", lx=184, ly=310, anchor="start", width=120)
    s.arrow([(295, 405), (465, 405)], "Every tool call asks first; holds, releases", "hooks, MCP",
            lx=380, ly=430, width=150, bg=True)
    s.arrow([(295, 625), (520, 625), (520, 520)], "Run heavy steps in turn", "hub lock, Enter-HubLock",
            lx=405, ly=650, width=200, bg=True)
    s.arrow([(720, 300), (720, 185), (905, 185)], "MCP calls through its proxy; starts it again", "HTTP /mcp, watch.start",
            lx=812, ly=212, width=160, bg=True)
    s.arrow([(755, 400), (905, 400)], "Tunnels, probes, handover", "ssh -N -R, ssh probe",
            lx=830, ly=425, width=140, bg=True)
    s.arrow([(720, 520), (720, 610), (905, 610)], "Reads titles, subagents, usage", "files",
            lx=812, ly=635, width=170, bg=True)
    s.legend(700, 722, [(PERSON, "Person", "person"), (SYSTEM, "System in scope", "rect"),
                        (EXTERNAL, "Other system", "rect")])
    return s.save("c4-context")


# ---------------------------------------------------------------- C4 level 2: containers

def containers() -> Path:
    s = Svg(1460, 1200)
    s.text(36, 48, "Level 2 · Containers", 22, "#0f172a", 700)
    s.text(36, 74, "What runs on the hub machine, and where the state lives. A node runs the same package in role node.",
           15, "#475569")
    s.boundary(280, 290, 780, 850, "Unreal Agent Hub - the hub machine", "[Software System: Node.js >= 18]")
    s.person(865, 95, 280, 110, "Developer", "[Person]", "Watches the board, answers handover requests.")
    s.box(30, 330, 210, 380, "AI agent chats", "[Software System: Claude Code, Codex, Cursor]",
          "Each chat runs the hook on its events and starts its own MCP server and MCP proxy.", EXTERNAL)
    s.box(30, 800, 210, 200, "Build scripts", "[Software System: batch, PowerShell]",
          "Build, cook, package, smoke runs.", EXTERNAL)
    s.box(330, 330, 290, 150, "Hook command", "[Container: hub hook - Node.js, a process per event]",
          "Records the chat; makes a heavy call wait for its resource, or denies it.", CONTAINER)
    s.box(330, 530, 290, 150, "Hub MCP server", "[Container: hub mcp - Node.js, stdio, one per chat]",
          "hub_status, hub_hold, hub_release, hub_here, hub_grant, hub_decline.", CONTAINER)
    s.box(330, 780, 290, 130, "CLI", "[Container: hub - bin/hub.cjs]",
          "lock, hold, status, stamp, whose, watch, node, doctor ...", CONTAINER)
    s.box(330, 980, 290, 110, "PowerShell module", "[Container: ps/AgentHub.psm1]",
          "Enter-HubLock, Invoke-HubLocked; wraps the CLI.", CONTAINER)
    s.box(720, 330, 290, 190, "Board", "[Container: hub serve - Node.js HTTP + SSE on 127.0.0.1:8790; page: React 19, Mantine 9]",
          "The live page; node holds and tunnels; the editor watchdog; chats and usage.", CONTAINER)
    s.store(720, 590, 290, 130, "State store", "[Container: JSON files, ~/.unreal-agent-hub/state]",
            "Locks, waiters, asks, presence, events.jsonl, log.txt.")
    s.box(720, 800, 290, 180, "MCP proxy", "[Container: hub mcp-proxy --stdio - Node.js, one per chat]",
          "Keeps unreal-mcp connected through editor restarts; calls wait for the editor.", CONTAINER)
    s.box(1180, 330, 250, 160, "Other machines", "[Software System: nodes]",
          "Hooks post to the board through the tunnel; hub probe answers.", EXTERNAL)
    s.box(1180, 540, 250, 150, "Claude records", "[files]", "Journals and desktop sessions.", EXTERNAL)
    s.box(1180, 800, 250, 180, "Unreal Editor", "[Software System: its MCP server]",
          "Streamable HTTP on 127.0.0.1:8000/mcp.", EXTERNAL)
    s.arrow([(865, 255), (865, 330)], "Watches, answers", "browser, SSE", lx=880, ly=280, anchor="start", width=200,
            bg=True)
    s.arrow([(240, 405), (330, 405)], "every event", "stdin JSON", lx=285, ly=432, width=90, bg=True)
    s.arrow([(240, 605), (330, 605)], "hub_* tools", "MCP, stdio", lx=285, ly=632, width=90, bg=True)
    s.arrow([(135, 710), (135, 750), (865, 750), (865, 800)])
    s.text(470, 740, "unreal-mcp calls  [MCP, stdio]", 13.5, "#334155", 600, "middle")
    s.arrow([(240, 845), (330, 845)], "hub lock", "CLI", lx=285, ly=872, width=90, bg=True)
    s.arrow([(240, 960), (290, 960), (290, 1035), (330, 1035)])
    s.arrow([(475, 980), (475, 910)], "runs", lx=487, ly=950, anchor="start", width=80)
    # the three writers of the state store share one line
    s.arrow([(620, 405), (670, 405), (670, 615), (720, 615)])
    s.arrow([(620, 655), (720, 655)])
    s.add('<rect x="626" y="500" width="88" height="56" rx="4" fill="#f5f8fc"/>')
    for y, t, c, wt in ((516, "take, wait,", "#334155", 600), (533, "free", "#334155", 600), (550, "[atomic files]", "#64748b", 400)):
        s.text(670, y, t, 13.5 if wt == 600 else 12.5, c, wt, "middle")
    s.arrow([(620, 845), (670, 845), (670, 700), (720, 700)])
    s.arrow([(865, 520), (865, 590)], "reads, writes", lx=877, ly=560, anchor="start", width=120)
    s.arrow([(1010, 400), (1180, 400)], "tunnel, probes", "ssh -N -R, ssh probe", lx=1095, ly=425, width=150, bg=True)
    s.arrow([(1010, 470), (1095, 470), (1095, 615), (1180, 615)], "reads", "files", lx=1125, ly=640, width=60, bg=True)
    s.arrow([(1010, 505), (1150, 505), (1150, 860), (1180, 860)], "starts it again", "watch.start", lx=1150, ly=760,
            width=120, bg=True)
    s.arrow([(1010, 900), (1180, 900)], "forwards, waits", "HTTP /mcp", lx=1095, ly=925, width=150, bg=True)
    s.legend(30, 1180, [(PERSON, "Person", "person"), (EXTERNAL, "Other system", "rect"), (CONTAINER, "Container", "rect")])
    return s.save("c4-containers")


# ---------------------------------------------------------------- C4 level 3: components

def components() -> Path:
    s = Svg(1680, 970)
    s.text(36, 48, "Level 3 · Components", 22, "#0f172a", 700)
    s.text(36, 74, "The modules of lib/: the path of a heavy call (hook, MCP server and CLI share it) and the board.",
           15, "#475569")
    w, h = 200, 118
    xs = [280, 510, 740, 970, 1200]
    kw = dict(fg="#0b2545")
    # --- the lock path
    s.boundary(250, 100, 1180, 410, "Lock path", "[Container: hook command, hub MCP server and CLI - lib/]")
    r1, r2 = 150, 330
    s.box(30, r1, 190, h, "AI agent chat", "[Software System]", "A tool call: Bash, Edit, mcp__ ...", EXTERNAL)
    s.box(xs[0], r1, w, h, "Agent adapters", "[agents/]", "Claude, Codex, Cursor payloads to one event.", COMPONENT, **kw)
    s.box(xs[1], r1, w, h, "Hook", "[hook.cjs]", "Records the chat; waits or denies.", COMPONENT, **kw)
    s.box(xs[2], r1, w, h, "Config, profiles", "[config.cjs, profiles/]", "Machine config, project overlay, profile.",
          COMPONENT, **kw)
    s.box(xs[3], r1, w, h, "Gates", "[calls.cjs, file-gate.cjs, watch.cjs]", "Which resource the call needs.",
          COMPONENT, **kw)
    s.box(xs[4], r1, w, h, "Lock client", "[lock-client.cjs]", "Take, wait (polls every 2 s), release.",
          COMPONENT, **kw)
    s.box(xs[2], r2, w, h, "Queue, deadlocks", "[queue.cjs, deadlock.cjs]", "Priorities and aging; wait-for cycles.",
          COMPONENT, **kw)
    s.box(xs[3], r2, w, h, "Handover, presence", "[handover.cjs, presence.cjs, roles.cjs, detect/]",
          "Is a person at that machine? Ask.", COMPONENT, **kw)
    s.box(xs[4], r2, w, h, "Store", "[store.cjs]", "Atomic create, rename-aside break, TTL.", COMPONENT, **kw)
    s.store(1450, 320, 210, 140, "State files", "[~/.unreal-agent-hub/state]", "Locks, waiters, asks, events.")
    yA = r1 + h / 2
    s.arrow([(220, yA), (xs[0], yA)])
    for a, b in zip(xs[:-1], xs[1:]):
        s.arrow([(a + w, yA), (b, yA)])
    c = [x + w / 2 for x in xs]
    s.add(f'<path d="M{c[4]} {r1 + h}V300H{c[2]}" fill="none" stroke="{LINE}" stroke-width="1.6"/>')
    s.arrow([(c[4], 300), (c[4], r2)])
    s.arrow([(c[3], 300), (c[3], r2)])
    s.arrow([(c[2], 300), (c[2], r2)])
    s.arrow([(xs[4] + w, r2 + 59), (1450, r2 + 59)])
    s.text(xs[0], 362, "a heavy call:", 13.5, "#334155", 600)
    s.text(xs[0], 384, "adapters > hook > config > gates > lock client", 13.5, "#334155", 400)
    s.text(xs[0], 406, "> queue, handover, store > state files", 13.5, "#334155", 400)
    s.text(xs[0], 436, "hub lock (CLI) and hub_hold (MCP) enter at the lock client", 13.5, "#475569", 400)
    # --- the board
    s.boundary(250, 590, 1180, 330, "Board", "[Container: hub serve - lib/server/, web/]")
    r3 = 640
    s.box(xs[0], r3, w, h, "Page", "[web/ - React 19, Mantine 9]", "Resources, machines, timeline, chats.", COMPONENT, **kw)
    s.box(xs[1], r3, w, h, "HTTP + SSE", "[server/board.cjs]", "The page's data every 2 s; actions; node events.",
          COMPONENT, **kw)
    s.box(xs[2], r3, w, h, "Nodes, transports", "[server/nodes.cjs, transport/]", "Tunnels, probes, node holds.",
          COMPONENT, **kw)
    s.box(xs[3], r3, w, h, "Watchdog", "[watch.cjs]", "Every 30 s; stall alarms.", COMPONENT, **kw)
    s.box(xs[4], r3, w, h, "Chats, usage", "[chats.cjs, usage.cjs, adapters/]", "States, subagents, token cost.",
          COMPONENT, **kw)
    s.arrow([(xs[1], r3 + 59), (xs[0] + w, r3 + 59)])
    s.add(f'<path d="M{c[1]} {r3 + h}V790H{c[4]}" fill="none" stroke="{LINE}" stroke-width="1.6"/>')
    for i in (2, 3, 4):
        s.arrow([(c[i], 790), (c[i], r3 + h)])
    for i, note in ((2, "ssh to the other machines"), (3, "starts the Unreal Editor"), (4, "reads the Claude records")):
        s.text(c[i], 820, note, 12.5, "#64748b", 400, "middle")
    s.arrow([(c[1], r3), (c[1], 550), (1555, 550), (1555, 460)])
    s.text(1000, 572, "reads the state, takes node holds  [files]", 13.5, "#334155", 600, "middle")
    s.legend(36, 952, [(COMPONENT, "Component (module files)", "rect"), (EXTERNAL, "Other system", "rect")])
    return s.save("c4-components")


def render(svg: Path) -> None:
    edge = shutil.which("msedge") or next((p for p in [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"] if Path(p).exists()), None)
    if not edge:
        print(f"{svg.name}: no Edge found, PNG not made")
        return
    vb = svg.read_text(encoding="utf-8").split('viewBox="')[1].split('"')[0].split()
    w, h = int(float(vb[2])), int(float(vb[3]))
    png = svg.with_suffix(".png")
    before = png.stat().st_mtime if png.exists() else 0
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:  # own profile: never attach to an Edge that is already open
        try:
            subprocess.run([edge, "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
                            f"--user-data-dir={profile}", f"--window-size={w},{h}", f"--screenshot={png}",
                            svg.as_uri()], check=False, capture_output=True, timeout=90)
        except subprocess.TimeoutExpired:
            print(f"{png.name}: Edge did not finish in 90 s")
    for _ in range(60):  # Edge may return before the file is written
        if png.exists() and png.stat().st_mtime > before:
            break
        time.sleep(0.5)
    ok = png.exists() and png.stat().st_mtime > before
    print(f"{png.name}: {'ok' if ok else 'failed'}")


if __name__ == "__main__":
    for make in (context, containers, components):
        render(make())
