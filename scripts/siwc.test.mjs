import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ensureSubscription} from './siwc.mjs';
import {executeCase} from './midscene.mjs';

const siwc={MIDSCENE_MODEL_AUTH_MODE:'siwc'};
const minute=60000;

test('other model authentication modes leave subscription metadata alone',()=>{
  for(const mode of [undefined,'api-key']) {
    assert.equal(ensureSubscription({MIDSCENE_MODEL_AUTH_MODE:mode},assert.fail,assert.fail),'skipped');
  }
});

test('renew once from 50 minutes and require a newer, recent timestamp',()=>{
  const now=Date.now();
  assert.equal(ensureSubscription(siwc,()=>now-49*minute,assert.fail),'recent');
  let calls=0,stamp=now-50*minute;
  const renew=()=>{calls++;stamp=Date.now();};
  assert.equal(ensureSubscription(siwc,()=>stamp,renew),'renewed');
  assert.equal(ensureSubscription(siwc,()=>stamp,renew),'recent');
  assert.equal(calls,1);
  assert.throws(()=>ensureSubscription(siwc,()=>now-60*minute,()=>{}),/confirm/);
  assert.throws(()=>ensureSubscription(siwc,()=>now-60*minute,()=>{throw Error('timeout');}),/timeout/);
  assert.throws(()=>ensureSubscription(siwc,()=>now+10*minute,assert.fail),/clock/);
});

test('revocation during renewal blocks the pending step without retrying a click',async()=>{
  let live=true,clicks=0,preflights=0,questions=0;
  const agent={interface:{screenshotBase64:async()=>''},tap:async()=>{clicks++;},boolean:async()=>{questions++;return true;}};
  const input={title:'Check label',pattern:null,context:'Temporary sample',capture:'Read label',
    steps:[{tap:'Save'},{assert:'Saved'}]};
  await assert.rejects(executeCase(agent,input,()=>assert.ok(live,'revoked'),()=>{
    if(++preflights===2)live=false;
  }),/revoked/);
  assert.equal(clicks,1);
  assert.equal(questions,0);
});

test('quiet SDK restores output on failure and keeps diagnostics private',()=>{
  const code=[
    'import {quietSdk} from '+JSON.stringify(new URL('./midscene.mjs',import.meta.url).href)+';',
    'try { await quietSdk(async()=>{console.log("PRIVATE");console.error("PRIVATE");throw Error("PRIVATE")}) }',
    'catch {console.log("restored");console.error("clean")}'
  ].join('\n');
  const p=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',windowsHide:true});
  assert.equal(p.status,0);
  assert.equal(p.stdout.trim(),'restored');
  assert.equal(p.stderr.trim(),'clean');
});

test('renewal uses only the selected runtime and drops both CLI streams',t=>{
  const root=mkdtempSync(join(tmpdir(),'ui-qa-siwc-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const runtime=join(root,'runtime'), state=join(root,'.midscene','siwc.json');
  mkdirSync(join(root,'.midscene'));
  writeFileSync(state,'{}');
  const program='import {ensureSubscription} from '+JSON.stringify(new URL('./siwc.mjs',import.meta.url).href)+';console.log(ensureSubscription())';
  function run(expected){
    utimesSync(state,1,1);
    const r=spawnSync(process.execPath,['--input-type=module','-e',program],{
      encoding:'utf8',windowsHide:true,cwd:root,
      env:{...process.env,...siwc,HOME:root,USERPROFILE:root,QA_MIDSCENE_HOME:runtime,NODE_OPTIONS:''}
    });
    assert.equal(r.status,expected);
    assert.doesNotMatch(r.stdout+r.stderr,/PRIVATE/);
    if(!expected)assert.equal(r.stdout.trim(),'renewed');
  }
  run(1);
  for (const base of [runtime,join(runtime,'node_modules','@midscene','cli')]){
    const bin=join(base,'bin','midscene');
    mkdirSync(join(base,'bin'),{recursive:true});
    const stub='console.log("PRIVATE");console.error("PRIVATE");if(process.argv.slice(2).join(" ")!=="model siwc refresh")process.exit(4);';
    writeFileSync(bin,stub+'process.exit(3);');
    run(1);
    writeFileSync(bin,stub+'require("node:fs").writeFileSync(".midscene/siwc.json","{}");');
    run(0);
  }
});
