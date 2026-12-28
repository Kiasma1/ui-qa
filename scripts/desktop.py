"""Compare the agent's assignment with the current guest. Never create a desktop or claim one."""
import argparse
import json
import os
from pathlib import Path
import platform
import re
import socket
import sys
import time


def identity():
    system = platform.system()
    if system == "Windows":
        import ctypes
        session = ctypes.c_ulong()
        if not ctypes.windll.kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(session)) or not session.value:
            raise RuntimeError("No interactive Windows session")
        display = str(session.value)
    elif system == "Linux":
        display = os.getenv("DISPLAY", "")
        if not re.fullmatch(r":[0-9]+(?:\.[0-9]+)?", display):
            raise RuntimeError("Local guest X display required")
    else:
        raise RuntimeError("Expected a Linux or Windows guest")
    return {"guest": socket.gethostname(), "system": system, "display": display}


def assignment(agent, run, guest, system, display, seconds):
    """Serialize a verified allocation on the coordinator. The scheduler owns authorization."""
    host = socket.gethostname()
    if not all(s.strip() for s in (agent, run, guest, display)) or host.casefold() == guest.strip().casefold():
        raise RuntimeError("A separate assigned guest and agent/run identifiers are required")
    pattern = r"[1-9][0-9]*" if system == "Windows" else r":[0-9]+(?:\.[0-9]+)?"
    if not re.fullmatch(pattern, display) or seconds <= 0:
        raise RuntimeError("Expected a guest session or display and a positive lifetime")
    return dict(agent=agent, run=run, host=host, guest=guest, system=system, display=display,
                state="active", expires=int(time.time()) + seconds)


def require_guest(tool):
    """Fail closed on missing, expired, mismatched or revoked launcher assignments."""
    try:
        path = Path(os.environ["QA_DESKTOP_FILE"])
        agent, run = os.environ["QA_AGENT_ID"], os.environ["QA_RUN_ID"]
        if not path.is_absolute() or str(path).startswith(("\\\\", "//")) or path.is_symlink():
            raise ValueError
        if not path.is_file() or path.stat().st_size > 8192:
            raise ValueError
        record = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(record, dict):
            raise ValueError
        here = identity()
        if any(record[k] != v for k, v in here.items()):
            raise RuntimeError("Guest machine or display changed")
        if not agent.strip() or not run.strip() or record["agent"] != agent or record["run"] != run:
            raise RuntimeError("This desktop belongs to another agent or run")
        host = record["host"]
        if not isinstance(host, str) or not host.strip() or host.strip().casefold() == here["guest"].casefold():
            raise RuntimeError("Refusing a shared host desktop")
        if record["state"] != "active" or type(record["expires"]) is not int or record["expires"] <= time.time():
            raise RuntimeError("Desktop paused, expired or revoked")
        if tool not in ("web", "windows") or tool == "windows" and here["system"] != "Windows":
            raise RuntimeError("Midscene needs its own Windows guest")
        return agent, run, host, here["guest"], here["system"], here["display"]
    except (KeyError, OSError, ValueError, TypeError) as exc:
        raise RuntimeError("Missing or invalid agent desktop assignment. Stop UI testing.") from exc


def main():
    parser = argparse.ArgumentParser(description="Check an existing agent desktop binding. Example: desktop.py check web")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("identity", help="Guest host, OS and display only. Does not grant access.")
    bind = sub.add_parser("record", help="Coordinator only: serialize an existing assignment to stdout",
                          epilog="Example: desktop.py record agent-a run-4 vm-01 Linux :99 600")
    for field in ("agent", "run", "guest"):
        bind.add_argument(field)
    bind.add_argument("system", choices=("Linux", "Windows"))
    bind.add_argument("display")
    bind.add_argument("seconds", type=int)
    sub.add_parser("check", help="Check before interacting").add_argument("tool", choices=("web", "windows"))
    binding = sub.add_parser("binding", help="Compare session and foreground before each Midscene action")
    binding.add_argument("tool", choices=("web", "windows"))
    binding.add_argument("--pid", type=int)
    args = parser.parse_args()
    try:
        if args.command == "identity":
            print(json.dumps(identity()))
        elif args.command == "record":
            print(json.dumps(assignment(args.agent, args.run, args.guest, args.system, args.display, args.seconds)))
        elif args.command == "binding":
            lease = require_guest(args.tool)
            if args.tool == "windows":
                import ctypes
                pid = ctypes.c_ulong()
                user = ctypes.windll.user32
                user.GetForegroundWindow.restype = ctypes.c_void_p
                hwnd = user.GetForegroundWindow()
                if hwnd:
                    user.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid))
                if not pid.value or pid.value != args.pid:
                    raise RuntimeError("Assigned application lost focus. Stop input.")
            print(json.dumps(lease))
        else:
            require_guest(args.tool)
            print(json.dumps({"ready": True, "tool": args.tool}))
    except RuntimeError as exc:
        print(exc, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
