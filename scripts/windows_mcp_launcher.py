"""Start the pinned Windows-MCP stdio server inside the assigned Windows guest."""

import argparse
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import threading

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # Support python -I without importing from the test project.
from desktop import require_guest

TOOLS = "ControlStatus,Snapshot,Screenshot,Click,Type,Scroll,Move,Shortcut,Wait,WaitFor"


def server_environment():
    # Keep the dedicated guest's runtime and cache locations, not agent credentials.
    keys = ("PATH PATHEXT SYSTEMROOT WINDIR COMSPEC TEMP TMP USERPROFILE LOCALAPPDATA "
            "APPDATA PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) SYSTEMDRIVE PROCESSOR_ARCHITECTURE")
    env = {key: os.environ[key] for key in keys.split() if key in os.environ}
    env.update(ANONYMIZED_TELEMETRY="false", POSTHOG_API_KEY="", PYTHONUTF8="1")
    return env


def server_command():
    uvx = shutil.which("uvx")
    if not uvx:
        raise RuntimeError("Windows guest needs uvx and access to Python 3.14.")
    return [uvx, "--no-config", "--python", "3.14", "--from", "windows-mcp==0.9.1",
            "windows-mcp", "serve", "--transport", "stdio", "--control", "--tools", TOOLS]


def read_client(inbox):
    # A blocked client read must not prevent an idle lease from expiring.
    try:
        while data := os.read(0, 4096):
            inbox.put(data)
    finally:
        inbox.put(None)


def relay(server, lease):
    inbox = queue.Queue(maxsize=2)
    threading.Thread(target=read_client, args=(inbox,), daemon=True).start()
    while server.poll() is None:
        try:
            data = inbox.get(timeout=0.25)
        except queue.Empty:
            data = b""
        if require_guest("windows") != lease:
            raise RuntimeError("Windows guest assignment changed. Reconnect to the assigned guest.")
        if data is None:
            return
        if data:
            server.stdin.write(data)
            server.stdin.flush()


def main():
    argparse.ArgumentParser(
        description="Serve Windows-MCP 0.9.1 on stdio in the assigned Windows guest only.",
        epilog="MCP client command: python -I -B <absolute-path>/windows_mcp_launcher.py",
    ).parse_args()
    lease = require_guest("windows")
    os.chdir(HERE)
    with subprocess.Popen(server_command(), env=server_environment(), stdin=subprocess.PIPE) as server:
        try:
            relay(server, lease)
        finally:
            # Stop forwarding immediately. EOF allows hooks to be removed normally.
            server.stdin.close()
            try:
                server.wait(timeout=2)
            except subprocess.TimeoutExpired:
                # uvx can still be resolving dependencies when the lease ends.
                taskkill = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
                subprocess.run([taskkill, "/PID", str(server.pid), "/T", "/F"],
                               stdout=subprocess.DEVNULL, timeout=5, check=True)
        if server.returncode:
            raise RuntimeError("Windows-MCP failed. Check uvx, Python 3.14 and the guest session.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"qa: {error}", file=sys.stderr)
        sys.exit(1)
