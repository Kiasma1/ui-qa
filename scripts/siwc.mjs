// Midscene 1.21.2 can miss an expired subscription when the service returns
// HTTP 400 instead of 401 token_expired. Never replay a completed UI action.
import {spawnSync} from 'node:child_process';
import {existsSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';

const renewAfterMs = 50 * 60 * 1000;

function lastUpdate() {
  // Only inspect metadata. The official CLI owns the credential contents.
  const file = lstatSync(join(homedir(),'.midscene','siwc.json'));
  if (!file.isFile()) throw Error('Expected regular Midscene authorization file');
  return file.mtimeMs;
}

function renew(home) {
  if (!isAbsolute(home) || existsSync('.env')) throw Error('Check the trusted CLI and working directory');
  const cli = [join(home,'node_modules','@midscene','cli','bin','midscene'),
    join(home,'bin','midscene')].find(existsSync);
  if (!cli) throw Error('Install @midscene/cli in the trusted runtime');
  // The official refresh command can print an access token. Drop both streams.
  const result = spawnSync(process.execPath,[cli,'model','siwc','refresh'],{
    stdio:'ignore',windowsHide:true,timeout:45000
  });
  if (result.error || result.status!==0) throw Error('Midscene subscription refresh failed');
}

export function ensureSubscription(env=process.env, timestamp=lastUpdate, refresh=renew) {
  if (env.MIDSCENE_MODEL_AUTH_MODE!=='siwc') return 'skipped';
  const before=timestamp();
  if (!Number.isFinite(before) || before<=0 || before>Date.now()+60000) throw Error('Check authorization metadata and clock');
  if (Date.now()-before < renewAfterMs) return 'recent';
  refresh(env.QA_MIDSCENE_HOME);
  const after=timestamp();
  if (!(after>before && after<=Date.now()+60000 && Date.now()-after<renewAfterMs)) {
    throw Error('Could not confirm a fresh subscription');
  }
  return 'renewed';
}
