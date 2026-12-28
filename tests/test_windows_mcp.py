"""Use an isolated fake MCP peer. Never start uvx, hooks or desktop automation."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "windows_mcp_launcher.py"
GUEST = """
from pathlib import Path
def require_guest(kind):
    assert kind == 'windows'
    lease = Path(__file__).with_name('lease').read_text()
    if lease == 'revoked':
        raise RuntimeError('revoked')
    return (lease,)
"""
CLIENT = """
import sys
sys.path.insert(0, sys.argv.pop())
import windows_mcp_launcher as launcher
command = launcher.server_command
def simulated():
    args = command()
    assert args == ['uvx', '--no-config', '--python', '3.14', '--from', 'windows-mcp==0.9.1',
                    'windows-mcp', 'serve', '--transport', 'stdio', '--control', '--tools',
                    'ControlStatus,Snapshot,Screenshot,Click,Type,Scroll,Move,Shortcut,Wait,WaitFor']
    return [sys.executable, '-I', '-B', 'peer.py']
mode = sys.argv.pop()
launcher.shutil.which = lambda name: 'uvx' if mode == 'mock' else None
launcher.server_command = simulated
launcher.main()
"""
PEER = """
import json, os, pathlib, sys
assert os.environ['ANONYMIZED_TELEMETRY'] == 'false'
assert not os.environ.get('POSTHOG_API_KEY')
pathlib.Path('started').touch()
for line in sys.stdin:
    request = json.loads(line)
    if 'id' in request:
        result = {'tools': [{'name': 'Snapshot'}]} if request['method'] == 'tools/list' else {'capabilities': {'tools': {}}}
        print(json.dumps({'jsonrpc':'2.0','id':request['id'],'result':result}), flush=True)
"""


class WindowsMcpTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.lease = self.root / "lease"
        self.lease.write_text("agent-a")
        shutil.copyfile(SCRIPT, self.root / SCRIPT.name)
        (self.root / "desktop.py").write_text(GUEST)
        (self.root / "peer.py").write_text(PEER)

    def command(self, mode="mock"):
        return [sys.executable, "-I", "-B", "-c", CLIENT, mode, str(self.root)]

    def test_reject_before_start(self):
        for lease, mode, expected in [("revoked", "mock", "revoked"), ("agent-a", "missing", "needs uvx")]:
            self.lease.write_text(lease)
            result = subprocess.run(self.command(mode), capture_output=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(expected, result.stderr.decode())
            self.assertFalse((self.root / "started").exists())

    def test_stdio(self):
        requests = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        ]
        data = "".join(json.dumps(item) + "\n" for item in requests)
        result = subprocess.run(self.command(), text=True, input=data, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        first, second = map(json.loads, result.stdout.splitlines())
        self.assertIn("tools", first["result"]["capabilities"])
        self.assertEqual(second["result"]["tools"], [{"name": "Snapshot"}])

    def test_disconnect_idle(self):
        for new_lease in ("agent-b", "revoked"):
            self.lease.write_text("agent-a")
            with subprocess.Popen(self.command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE) as client:
                client.stdin.write(b'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n')
                client.stdin.flush()
                self.assertIn(b"Snapshot", client.stdout.readline())
                self.lease.write_text(new_lease)
                self.assertNotEqual(client.wait(timeout=6), 0)
                self.assertEqual(client.stdout.read(), b"")


if __name__ == "__main__":
    unittest.main()
