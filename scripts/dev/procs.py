#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""procs.py - who owns each running visualizer, and is it still needed?

Every launch through run.sh, show.sh or scripts/docker.sh records itself, so
any agent (or the user) can answer "whose is this PID / container?" without
asking. See AGENTS.md, "Processes".

    scripts/dev/procs.py                 list every visualizer process and container
    scripts/dev/procs.py stop TARGET     stop one (a PID or a container name); refuses
                                         if it is not yours, unless --force (then the
                                         owner is told on the agent board)
    scripts/dev/procs.py whoami          the owner name your launches are recorded under

Used by the launch scripts:
    register --pid PID --kind desktop|show [--purpose TEXT]
    claim-desktop      exit 1 (and say whose) if another owner's desktop
                       visualizer is running; run.sh replaces only its own

Owner = $MV_AGENT (agents set it to their board name; unset means "user").
Registry: $XDG_STATE_HOME/music-visualizer/procs/<pid>.json, shared by all
worktrees. Entries whose process has gone are pruned on every call.
Docker containers carry the same facts as labels (mv.agent, mv.purpose, ...).
"""
import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

REGISTRY = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "music-visualizer" / "procs"
USER_OWNER = "user"
PROJECT = "music-visualizer"

# Command lines that mean "a desktop visualizer" (same patterns run.sh uses
# to find an old sketch), plus the launch scripts themselves.
SKETCH_MARKERS = (".build/Music_Visualizer_CK", "Music_Visualizer_CK Music_Visualizer_CK")
LAUNCHER_MARKERS = ("run.sh", "show.sh")

NEEDED_BY_KIND = {
    "desktop": "until its owner closes it",
    "show":    "YES - live show, never stop",
    "docker":  "no - exits by itself",
}


def me():
    return os.environ.get("MV_AGENT") or USER_OWNER


def read_cmdline(pid):
    try:
        raw = Path(f"/proc/{pid}/cmdline").read_bytes()
    except OSError:
        return ""
    return raw.replace(b"\0", b" ").decode(errors="replace").strip()


def read_environ_owner(pid):
    try:
        raw = Path(f"/proc/{pid}/environ").read_bytes()
    except OSError:
        return None
    for item in raw.split(b"\0"):
        if item.startswith(b"MV_AGENT="):
            return item[len(b"MV_AGENT="):].decode(errors="replace") or None
    return None


def parent_of(pid):
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return 0
    # Field 4, after the "(name)" which may itself contain spaces.
    return int(stat.rsplit(")", 1)[1].split()[1])


def start_ticks(pid):
    try:
        return int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[19])
    except (OSError, IndexError, ValueError):
        return None


# Only real visualizer programs count, not a shell or grep that merely
# mentions the sketch path in its command line.
VISUALIZER_PROGRAMS = ("java", "processing", "Processing")


def is_visualizer_program(pid, cmd):
    argv0 = os.path.basename(cmd.split(" ", 1)[0]) if cmd else ""
    try:
        exe = os.path.basename(os.readlink(f"/proc/{pid}/exe"))
    except OSError:
        exe = ""
    return argv0 in VISUALIZER_PROGRAMS or exe in VISUALIZER_PROGRAMS


def all_pids():
    return [int(p) for p in os.listdir("/proc") if p.isdigit()]


def load_registry():
    """Live entries by PID. A PID reused by an unrelated process is not ours:
    the recorded start time must match."""
    entries = {}
    if not REGISTRY.is_dir():
        return entries
    for path in REGISTRY.glob("*.json"):
        try:
            entry = json.loads(path.read_text())
        except (OSError, ValueError):
            path.unlink(missing_ok=True)
            continue
        pid = entry.get("pid")
        if not pid or start_ticks(pid) != entry.get("start_ticks"):
            path.unlink(missing_ok=True)
            continue
        entries[pid] = entry
    return entries


def register(pid, kind, purpose):
    REGISTRY.mkdir(parents=True, exist_ok=True)
    entry = {
        "pid": pid,
        "start_ticks": start_ticks(pid),
        "kind": kind,
        "owner": me(),
        "purpose": purpose or ("live show" if kind == "show" else "visual check"),
        "worktree": os.getcwd(),
        "started": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    (REGISTRY / f"{pid}.json").write_text(json.dumps(entry, indent=1))


def registered_ancestor(pid, registry):
    seen = 0
    while pid > 1 and seen < 64:
        if pid in registry:
            return registry[pid]
        pid = parent_of(pid)
        seen += 1
    return None


def in_container(pid):
    """True for a process inside a Docker (or other container) cgroup. Those
    are headless test runs (scripts/docker.sh soak, smoke): visible in the
    host's process list, but they never open a window on this desktop."""
    try:
        with open(f"/proc/{pid}/cgroup") as f:
            groups = f.read()
    except OSError:
        return False
    return any(m in groups for m in ("docker", "containerd", "libpod", "/lxc/"))


def desktop_instances(registry):
    """One row per desktop visualizer: its registered launcher, or, for a
    sketch started some other way, the sketch process itself."""
    rows, covered = [], set()
    for pid, entry in registry.items():
        rows.append(dict(entry, state="running"))
        covered.add(pid)
    for pid in all_pids():
        cmd = read_cmdline(pid)
        if not any(m in cmd for m in SKETCH_MARKERS) or not is_visualizer_program(pid, cmd):
            continue
        if in_container(pid):
            continue   # a headless Docker test, not a window on this desktop
        if registered_ancestor(pid, registry):
            continue   # part of a registered launch, already listed
        # Started outside run.sh/show.sh (or by an older run.sh).
        launcher = pid
        p = parent_of(pid)
        for _ in range(8):
            if p <= 1:
                break
            if any(m in read_cmdline(p) for m in LAUNCHER_MARKERS):
                launcher = p
            p = parent_of(p)
        if launcher in covered:
            continue
        covered.add(launcher)
        rows.append({
            "pid": launcher, "kind": "desktop",
            "owner": read_environ_owner(pid) or "unregistered (probably the user)",
            "purpose": "unknown - not started through the registry",
            "worktree": "?", "started": "?", "state": "running",
        })
    return rows


def docker_rows():
    if not shutil.which("docker"):
        return []
    fmt = "{{.Names}}\t{{.Label \"mv.agent\"}}\t{{.Label \"mv.purpose\"}}\t{{.Label \"mv.worktree\"}}\t{{.Label \"mv.started\"}}\t{{.Status}}"
    try:
        out = subprocess.run(["docker", "ps", "--filter", "name=mv-", "--format", fmt],
                             capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    rows = []
    for line in out.splitlines():
        name, owner, purpose, worktree, started, status = (line.split("\t") + [""] * 6)[:6]
        rows.append({"pid": name, "kind": "docker", "owner": owner or "unlabelled (older docker.sh)",
                     "purpose": purpose or "?", "worktree": worktree or "?",
                     "started": started or "?", "state": status})
    return rows


def print_table(rows):
    if not rows:
        print("No visualizer processes or containers running.")
        return
    headers = ("KIND", "PID/CONTAINER", "OWNER", "NEEDED", "PURPOSE", "STARTED", "WORKTREE")
    table = [(r["kind"], str(r["pid"]), r["owner"], NEEDED_BY_KIND.get(r["kind"], "?"),
              r["purpose"], r["started"], r["worktree"]) for r in rows]
    widths = [max(len(h), *(len(t[i]) for t in table)) for i, h in enumerate(headers)]
    for line in [headers] + table:
        print("  ".join(cell.ljust(widths[i]) for i, cell in enumerate(line)).rstrip())


def tell_board(text):
    hub = shutil.which("agent-hub") or str(Path.home() / "Documents/code/agent-hub/hub.py")
    if not (shutil.which("agent-hub") or Path(hub).exists()):
        return
    cmd = [hub] if shutil.which("agent-hub") else [sys.executable, hub]
    subprocess.run(cmd + ["msg", "--project", PROJECT, "--from", me(), "--to", "all", text],
                   capture_output=True, timeout=10)


def descendants(root):
    children = {}
    for pid in all_pids():
        children.setdefault(parent_of(pid), []).append(pid)
    order, stack = [], [root]
    while stack:
        pid = stack.pop()
        order.append(pid)
        stack.extend(children.get(pid, []))
    return order


def stop(target, force):
    registry = load_registry()
    rows = desktop_instances(registry) + docker_rows()
    row = next((r for r in rows if str(r["pid"]) == target), None)
    if row is None:
        print(f"{target} is not a running visualizer process or container (see: scripts/dev/procs.py)")
        return 1
    owner = row["owner"]
    if owner != me() and not force:
        print(f"Not yours: {target} belongs to '{owner}' ({row['purpose']}; needed: "
              f"{NEEDED_BY_KIND.get(row['kind'], '?')}).\n"
              f"Message the owner, or rerun with --force (the owner is told on the board).")
        return 1
    if row["kind"] == "show" and owner != me():
        print("Refusing: that is a live show. Only its owner stops it.")
        return 1
    if owner != me():
        tell_board(f"Stopped your {row['kind']} visualizer {target} ({row['purpose']}) - by {me()} with --force.")
    if row["kind"] == "docker":
        subprocess.run(["docker", "rm", "-f", target], capture_output=True)
    else:
        for pid in reversed(descendants(int(target))):   # children first
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass
    print(f"Stopped {row['kind']} {target} (owner: {owner}).")
    return 0


def claim_desktop():
    """Replace registered previews by exact PID. Never replace a show."""
    # Ctrl+C can retire the launcher before Processing finishes disposing.
    # Only poll unregistered previews. Never signal them or wait on a show.
    deadline = time.monotonic() + 3
    while True:
        registry = load_registry()
        rows = desktop_instances(registry)
        orphan = None
        for row in rows:
            if row["kind"] != "desktop":
                print(f"Music Visualizer live show (PID {row['pid']}) is running. "
                      "Preview unavailable until the show ends.", file=sys.stderr)
                return 1
            if row["pid"] not in registry:
                orphan = row
        if orphan is None:
            break
        if time.monotonic() >= deadline:
            print(f"Music Visualizer preview (PID {orphan['pid']}) is still open. "
                  "Close its window or wait for shutdown, then run ./run.sh again.", file=sys.stderr)
            return 1
        time.sleep(0.1)

    override = me() == USER_OWNER or os.environ.get("MV_REPLACE") == "1"
    for row in rows:
        if row["owner"] != me() and not override:
            print(f"Music Visualizer preview (PID {row['pid']}) belongs to {row['owner']}. Contact the owner.", file=sys.stderr)
            return 1
    for row in rows:
        if stop(str(row["pid"]), row["owner"] != me()):
            return 1
    return 0


def main():
    parser = argparse.ArgumentParser(description="Who owns each running visualizer.")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("list")
    sub.add_parser("whoami")
    sub.add_parser("claim-desktop")
    reg = sub.add_parser("register")
    reg.add_argument("--pid", type=int, required=True)
    reg.add_argument("--kind", choices=("desktop", "show"), required=True)
    reg.add_argument("--purpose", default=os.environ.get("MV_PURPOSE", ""))
    st = sub.add_parser("stop")
    st.add_argument("target")
    st.add_argument("--force", action="store_true")
    args = parser.parse_args()

    if args.command in (None, "list"):
        print_table(desktop_instances(load_registry()) + docker_rows())
        return 0
    if args.command == "whoami":
        print(me())
        return 0
    if args.command == "register":
        register(args.pid, args.kind, args.purpose)
        return 0
    if args.command == "claim-desktop":
        return claim_desktop()
    if args.command == "stop":
        return stop(args.target, args.force)
    return 2


if __name__ == "__main__":
    sys.exit(main())
