import contextlib
import errno
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import web


if __name__ == '__main__' and '--smoke' in sys.argv:
    sys.argv.remove('--smoke')
    os.environ['QA_WEB_SMOKE'] = '1'


class WebTests(unittest.TestCase):
    def test_profile_cleanup_retries_only_temporary_failures(self):
        busy = OSError(errno.ENOTEMPTY, 'late Chrome write')
        with patch.object(web.tempfile, 'TemporaryDirectory') as factory, patch.object(web.time, 'sleep'):
            root = factory.return_value
            root.name = 'fixture'
            root.cleanup.side_effect = [busy, None]
            with web.browser_directory() as path:
                self.assertEqual(path, Path('fixture'))
            self.assertEqual(root.cleanup.call_count, 2)
            root.cleanup.reset_mock()
            root.cleanup.side_effect = busy
            with self.assertRaises(OSError), web.browser_directory():
                pass
            self.assertEqual(root.cleanup.call_count, 6)
            root.cleanup.reset_mock()
            root.cleanup.side_effect = OSError(errno.EIO, 'persistent failure')
            with self.assertRaises(OSError), web.browser_directory():
                pass
            root.cleanup.assert_called_once()

    def test_no_guest_even_if_headless(self):
        env = os.environ.copy()
        env.pop('QA_DESKTOP_FILE', None)
        run = subprocess.run([sys.executable, '-B', str(SCRIPTS / 'web.py'), 'http://127.0.0.1/', '--headless'],
                             env=env, capture_output=True, text=True)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('desktop assignment', run.stderr)

    def test_private_env(self):
        with patch.dict(os.environ, BU_CDP_URL='unwanted', BU_CDP_WS='unwanted', BROWSER_USE_API_KEY='fake'):
            env = web.environment('testing')
        self.assertTrue({'BU_CDP_URL', 'BU_CDP_WS', 'BROWSER_USE_API_KEY'}.isdisjoint(env))
        self.assertNotEqual(env['BU_NAME'], web.environment('testing')['BU_NAME'])
        self.assertEqual(env['ANONYMIZED_TELEMETRY'], 'false')

    def test_data_is_not_code(self):
        value = """'"); raise SystemExit("untrusted") # 測試"""
        code = web.command('http://localhost/', ['type', value, value])
        received = []
        exec(code, dict(js=lambda s: [1, 2], type_text=received.append, click_at_xy=lambda *a: None, print=lambda s: None))
        self.assertEqual(received, [value])
        for invalid in ([], ['exec', 'print(42)'], ['click'], 'read', ['type', '#input', 5]):
            with self.assertRaises(ValueError):
                web.command('http://localhost/', invalid)

    def test_changed_assignment_stops_and_cleans(self):
        args = web.argparse.Namespace(url='http://localhost/', browser=sys.executable, step=[['state']],
                                     interactive=False, headless=True)
        replies = [Mock(returncode=0, stdout='browser-use 1.0.12 (test)'), Mock(returncode=0, stdout='QA_RESULT:{}'),
                   Mock(returncode=1, stderr='PermissionError: [WinError 5] locked test.port'), Mock(returncode=0)]
        with patch.object(web, 'require_guest', side_effect=['A', 'A', 'A', 'A', 'B']), \
             patch.object(web.shutil, 'which', return_value='browser-use'), \
             patch.object(web, 'endpoint', return_value='ws://127.0.0.1:1234/test'), \
             patch.object(web.subprocess, 'Popen') as browser, \
             patch.object(web.subprocess, 'run', side_effect=replies) as cli, \
             contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(RuntimeError, 'Guest'):
            browser.return_value.poll.return_value = None
            web.run(args)
        browser.return_value.terminate.assert_called_once()
        self.assertEqual(cli.call_count, 4)
        self.assertEqual(cli.call_args.args[0], ['browser-use', '--reload'])
        self.assertFalse(cli.call_args.kwargs['cwd'].exists())

    @unittest.skipUnless(os.getenv('QA_WEB_SMOKE') == '1', 'Opt-in local synthetic Chromium headless smoke test')
    def test_loopback(self):
        class Page(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.end_headers()
                self.wfile.write(b"""<title>QA</title><input id=x>
                    <button id=go onclick="document.querySelector('#out').innerText=document.querySelector('#x').value">
                    Run</button><p id=out></p>""")

        with ThreadingHTTPServer(('127.0.0.1', 0), Page) as srv, tempfile.TemporaryDirectory() as root:
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            args = web.argparse.Namespace(url=f'http://127.0.0.1:{srv.server_port}/', browser=None,
                headless=True, step=[['type', '#x', '中文'], ['click', '#go'], ['expect', '#out', '中文']], interactive=False)
            output = io.StringIO()
            try:
                with patch.object(web, 'require_guest', return_value=('synthetic',)), \
                     patch.object(tempfile, 'tempdir', root), contextlib.redirect_stdout(output):
                    web.run(args)
            finally:
                srv.shutdown()
            self.assertEqual(json.loads(output.getvalue().splitlines()[-1]), {'op': 'expect', 'observed': '中文'})
            self.assertEqual(list(Path(root).iterdir()), [])


if __name__ == '__main__':
    unittest.main()
