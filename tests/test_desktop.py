import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import desktop


class Binding(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "assignment.json"
        self.here = {"guest": "machine-a", "display": ":2", "system": "Linux"}
        self.enterContext(patch.object(desktop, "identity", return_value=self.here))
        self.enterContext(patch.dict(os.environ, QA_AGENT_ID="alpha", QA_RUN_ID="run1",
                                     QA_DESKTOP_FILE=str(self.path)))

    def write(self, **overrides):
        data = dict(self.here, host="host", agent="alpha", run="run1", state="active",
                    expires=int(time.time()) + 90)
        self.path.write_text(json.dumps(data | overrides), encoding="utf-8")

    def test_display_and_os(self):
        self.write()
        self.assertTrue(desktop.require_guest("web"))
        with self.assertRaises(RuntimeError):
            desktop.require_guest("windows")
        self.here.update(system="Windows", display="4")
        self.write()
        self.assertEqual(desktop.require_guest("windows"), desktop.require_guest("web"))

    def test_coordinator_record(self):
        with patch("socket.gethostname", return_value="coordinator"):
            for invalid in [("COORDINATOR", "Windows", "1", 60), ("vm", "Windows", "0", 60),
                            ("vm", "Linux", "other:0", 60), ("vm", "Linux", ":0", 0)]:
                with self.assertRaises(RuntimeError):
                    desktop.assignment("alpha", "run1", *invalid)
            binding = desktop.assignment("alpha", "run1", "machine-a", "Linux", ":2", 60)
        self.path.write_text(json.dumps(binding), encoding="utf-8")
        self.assertTrue(desktop.require_guest("web"))

    def test_revocation_stale_and_cross_agent(self):
        self.write()
        initial = desktop.require_guest("web")
        for change in (dict(run="run2"), dict(agent="beta"), dict(state="paused"), dict(expires=0),
                       dict(host="MACHINE-A"), dict(display=":3"), dict(guest="machine-b"),
                       dict(state="taken-over"), dict(expires=True), dict(system="Windows")):
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                self.write(**change)
                desktop.require_guest("web")
        self.write(expires=int(time.time()) + 300)
        self.assertEqual(initial, desktop.require_guest("web"))

    def test_missing_or_partial(self):
        for data in (None, "{", "[]", "{}", "x"*8193):
            if data is not None:
                self.path.write_text(data, encoding="utf-8")
            with self.assertRaises(RuntimeError):
                desktop.require_guest("web")

    def test_public_commands_unbound(self):
        env = {k:v for k,v in os.environ.items() if not k.startswith("QA_")}
        for command in (["desktop.py", "check", "web"], ["desktop.py", "binding", "web"],
                        ["desktop.py", "binding", "windows", "--pid", "1234"]):
            proc = subprocess.run([sys.executable, "-B", *command], cwd=SCRIPTS, env=env,
                                  capture_output=True, text=True, timeout=8)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("desktop assignment", proc.stderr)
            self.assertNotIn("Traceback", proc.stderr)


if __name__ == "__main__":
    unittest.main()
