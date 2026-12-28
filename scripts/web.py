"""Run bounded Browser Use CLI actions against a new browser in the agent guest."""
import argparse
from contextlib import contextmanager
import errno
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from desktop import require_guest


@contextmanager
def browser_directory():
    temp = tempfile.TemporaryDirectory(prefix='qa-web-')
    try:
        yield Path(temp.name)
    finally:
        # Chromium helpers can finish a profile write just after the parent exits.
        # Retry only our private directory, never the UI action itself.
        for delay in (.05, .1, .2, .4, .8, 0):
            try:
                temp.cleanup()
                break
            except OSError as exc:
                retryable = exc.errno == errno.ENOTEMPTY or getattr(exc, 'winerror', None) in (5, 32, 145)
                if not delay or not retryable:
                    raise
                time.sleep(delay)


def browser_path():
    for name in ('chromium', 'chromium-browser', 'google-chrome', 'chrome', 'msedge', 'microsoft-edge', 'microsoft-edge-stable'):
        if path := shutil.which(name):
            return path
    for var in ('PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'):
        if var in os.environ:
            for exe in ('Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'):
                path = Path(os.environ[var]) / exe
                if path.is_file():
                    return str(path)
    raise RuntimeError('No Chromium browser found. Use --browser with a trusted absolute path.')


def environment(root):
    # Never inherit credentials, an existing daemon, CDP overrides or cloud routing.
    keep = 'PATH PATHEXT SYSTEMROOT WINDIR COMSPEC LANG LC_ALL DISPLAY XAUTHORITY WAYLAND_DISPLAY XDG_RUNTIME_DIR'
    env = {k: os.environ[k] for k in keep.split() if k in os.environ}
    for key in 'HOME USERPROFILE LOCALAPPDATA APPDATA TEMP TMP TMPDIR BH_HOME BROWSER_USE_CONFIG_DIR'.split():
        env[key] = str(root)
    name = 'qa-' + secrets.token_hex(8)
    env.update(BU_NAME=name, BH_OWNER=name, BH_TAB_MARKER='0', PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1',
               ANONYMIZED_TELEMETRY='false', BROWSER_USE_NO_UPDATE_CHECK='1',
               BROWSER_USE_AUTO_LOGIN='false', BU_CAPTCHA_SOLVER='off')
    return env


def endpoint(browser, profile):
    for _ in range(150):
        if browser.poll() is not None:
            raise RuntimeError('Dedicated Chromium exited during startup.')
        try:
            port, path = (profile / 'DevToolsActivePort').read_text('ascii').splitlines()
            if 0 < int(port) < 65536 and re.fullmatch(r'/devtools/browser/[0-9a-fA-F-]{36}', path):
                return f'ws://127.0.0.1:{int(port)}{path}'
        except (OSError, ValueError):
            pass
        time.sleep(.1)
    raise RuntimeError('Missing private browser endpoint. Refusing automatic attachment.')


# Only fixed commands reach the CLI. Python and JS string literals are encoded separately.
def command(url, action):
    sizes = {'open': 0, 'state': 0, 'click': 1, 'type': 2, 'read': 1, 'expect': 2}
    if not (isinstance(action, list) and action and all(isinstance(s, str) for s in action)
            and sizes.get(action[0]) == len(action) - 1):
        raise ValueError('Expected a JSON action array. See --help.')
    op = action[0]
    code = [f'new_tab({url!r})', 'wait_for_load()'] if op == 'open' else []
    same = 'location.origin === new URL(' + json.dumps(url) + ').origin'
    check = f'if not js({same!r}): raise RuntimeError("Outside test origin")'
    code.append(check)
    if len(action) > 1:
        sel = json.dumps(action[1])
        target = f'const nodes=document.querySelectorAll({sel}); if(nodes.length!==1) throw Error("Need one match"); const e=nodes[0];'
    if op in ('click', 'type'):
        hit = target + '''
          e.scrollIntoView({block:"center",behavior:"instant"});
          const b=e.getBoundingClientRect(), x=b.x+b.width/2, y=b.y+b.height/2;
          if(e.matches(":disabled") || !e.contains(document.elementFromPoint(x,y))) throw Error("Blocked target");
          return [x,y]'''
        code += [f'xy=js({hit!r})', check, 'click_at_xy(*xy)']
        if op == 'type':
            focused = target + 'return e===document.activeElement && !e.readOnly'
            code += [check, f'if not js({focused!r}): raise RuntimeError("Focus lost")', f'type_text({action[2]!r})']
        code.append(check)
    if op in ('read', 'expect'):
        expr = target + 'return String(e.value ?? e.innerText ?? e.textContent)'
    else:
        expr = '''({title:document.title,path:location.pathname,text:document.body.innerText.slice(0,2000),
          controls:[...document.querySelectorAll("input,textarea,button,a,select,[role]")].slice(0,50)
          .map(e=>[e.localName,e.id,e.name,e.getAttribute("aria-label"),e.innerText.slice(0,80)])})'''
    code += ['import json', f'print("QA_RESULT:"+json.dumps(js({expr!r})))']
    return '\n'.join(code)


def run(args):
    guest = require_guest('web')
    parts = urlsplit(args.url)
    if parts.scheme not in ('http', 'https') or not parts.hostname or parts.username is not None or '\\' in args.url:
        raise ValueError('Use an authorized HTTP(S) URL without login information.')
    cli = shutil.which('browser-use')
    exe = args.browser or browser_path()
    if not cli or not Path(exe).is_absolute() or not Path(exe).is_file():
        raise RuntimeError('Need browser-use and a trusted absolute browser executable.')
    with browser_directory() as root:
        profile = root / 'profile'
        env = environment(root)

        def invoke(*flags, code=''):
            result = subprocess.run([cli, *flags], input=code, capture_output=True, cwd=root,
                                    env=env, timeout=45, encoding='utf-8', errors='replace')
            if result.returncode:
                raise RuntimeError('browser-use failed: ' + result.stderr.strip()[-600:])
            return result.stdout

        if not invoke('--version').startswith('browser-use 1.0.12 '):
            raise RuntimeError('Expected browser-use 1.0.12.')
        flags = ['--headless=new'] if args.headless else []
        # Chrome needs the Windows known folders to validate a non-default data directory.
        chrome_env = env.copy()
        if os.name == 'nt':
            for key in ('APPDATA', 'LOCALAPPDATA', 'USERPROFILE'):
                chrome_env[key] = os.environ[key]
        elif 'XAUTHORITY' not in env:
            chrome_env['XAUTHORITY'] = str(Path.home() / '.Xauthority')
        if require_guest('web') != guest:
            raise RuntimeError('Guest changed before launch.')
        browser = subprocess.Popen([exe, *flags, f'--user-data-dir={profile}', '--remote-debugging-port=0',
            '--disable-background-networking', '--disable-sync', '--disable-extensions', '--disable-component-update',
            '--no-first-run', '--no-default-browser-check', 'about:blank'], cwd=root, env=chrome_env,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            env['BU_CDP_WS'] = endpoint(browser, profile)

            def step(action):
                if require_guest('web') != guest or browser.poll() is not None:
                    raise RuntimeError('Guest or browser changed.')
                output = invoke(code=command(args.url, action))
                if require_guest('web') != guest:
                    raise RuntimeError('Guest changed during action.')
                line = next((s for s in output.splitlines() if s.startswith('QA_RESULT:')), None)
                if line is None:
                    raise RuntimeError('No browser observation received.')
                observed = json.loads(line.removeprefix('QA_RESULT:'))
                print(json.dumps({'op': action[0], 'observed': observed}, ensure_ascii=False), flush=True)
                if action[0] == 'expect' and observed != action[2]:
                    raise RuntimeError('Expected text differs from observed text.')

            step(['open'])
            for action in args.step:
                step(action)
            if args.interactive:
                for line in sys.stdin:
                    step(json.loads(line))
        finally:
            try:
                if 'BU_CDP_WS' in env:
                    try:
                        invoke('--reload')
                    except RuntimeError as exc:
                        # Windows can briefly lock the endpoint while the daemon unlinks it.
                        if not re.search(r'\[WinError (5|32)\].*\.(port|pid)', str(exc)):
                            raise
                        time.sleep(.25)
                        invoke('--reload')
            finally:
                if browser.poll() is None:
                    browser.terminate()
                try:
                    browser.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    browser.kill()
                    browser.wait(timeout=10)


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=(
        """Example: web.py http://127.0.0.1:8000/ --step '["click","#go"]' --step '["expect","#out","ok"]'"""))
    parser.add_argument('url', help='Authorized test URL')
    parser.add_argument('--browser', help='Trusted Chromium executable (absolute path)')
    parser.add_argument('--headless', action='store_true', help='Use headless Chromium in the same verified guest')
    parser.add_argument('--step', action='append', type=json.loads, default=[], help=(
        'Repeat JSON arrays: ["state"], ["click",css], ["type",css,text], ["read",css], ["expect",css,text]'))
    parser.add_argument('--interactive', action='store_true', help='Read more actions, one JSON array per line until EOF')
    try:
        run(parser.parse_args())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        parser.exit(1, f'web: {error}\n')


if __name__ == '__main__':
    main()
