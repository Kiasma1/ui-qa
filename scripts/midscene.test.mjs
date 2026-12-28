import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {validateCase,toYaml} from './casebook.mjs';
import {executeCase,openWeb,scopedURL} from './midscene.mjs';

const sample={pattern:null,title:'Local control',context:'Test surface',capture:'Read label after click',
  steps:[{tap:'large blue START button in the middle'},{assert:'A green button labeled DONE is visible.'}]};

test('data-only cases and YAML escaping',()=>{
  for(const part of [{title:'https://example.invalid'},{capture:'x\ny'},{context:'$'+'{HOME}'},
      {steps:[{act:'no check'}]},{steps:[{eval:'2'},sample.steps[1]]},{action:'code'},{steps:[{tap:'A',assert:'B'}]}]){
    assert.throws(()=>validateCase({...sample,...part}));
  }
  assert.match(toYaml({...sample,title:'A: "test" #1'}),/name: "A: \\"test\\" #1"/);
  for(const url of ['file:///sample','https://user@example.invalid','about:blank']) assert.throws(()=>scopedURL(url));
});

test('both launchers stop before opening a screen without guest authorization',()=>{
  const env={...process.env};
  delete env.QA_DESKTOP_FILE;
  for(const args of [['web','example.json','--url','http://127.0.0.1'],['windows','example.json','--pid','1234']]){
    const p=spawnSync(process.execPath,[join(import.meta.dirname,'midscene.mjs'),...args],
      {encoding:'utf8',env,windowsHide:true});
    assert.equal(p.status,2);
    assert.match(p.stderr,/desktop assignment/);
  }
});

test('revocation inside a model plan prevents the next action and screenshot',async()=>{
  let live=true,calls=0;
  const device={async screenshotBase64(){return 'frame';},async beforeInvokeAction(){calls++;}};
  const agent={interface:device,async act(prompt,{context}){
    assert.ok(context.includes(sample.context));
    await device.beforeInvokeAction();
    live=false;
    await device.beforeInvokeAction();
  }};
  const input={...sample,steps:[{act:'Select the button'},sample.steps[1]]};
  await assert.rejects(executeCase(agent,input,()=>assert.ok(live,'revoked')),/revoked/);
  assert.equal(calls,1);
  await assert.rejects(device.screenshotBase64(),/revoked/);
});

test('a mismatch, missing model result and observed match stay distinct',async()=>{
  for(const verdict of [false,undefined,true]){
    const agent={interface:{screenshotBase64(){}},async tap(){},async boolean(){return verdict;}};
    const result=executeCase(agent,sample,()=>{});
    if(verdict===undefined)await assert.rejects(result,/Missing visual verdict/);
    else assert.equal((await result).status,verdict?'observed':'mismatch');
  }
});

// Opt-in synthetic fixture, no guest impersonation or native input.
test('isolated Chromium, local model, positive and negative visual checks', {
  skip:process.env.QA_MIDSCENE_SMOKE!=='1',timeout:180000
},async t=>{
  const env=process.env;
  assert.match(env.MIDSCENE_MODEL_BASE_URL??'',/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  const dir=mkdtempSync(join(tmpdir(),'qa-synthetic-'));
  env.MIDSCENE_RUN_DIR=dir;
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const server=createServer((req,res)=>{
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
    res.end('<style>body{display:grid;place-items:center}button{width:500px;height:240px;font-size:68px;border:0;color:white;background:blue}</style><button onclick="this.style.background=\'green\';this.textContent=\'DONE\'">START</button>');
  }).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const url=new URL('http://127.0.0.1:'+server.address().port+'/');
  const load=createRequire(join(env.QA_MIDSCENE_HOME,'package.json'));
  const web=await openWeb(load,url,true,{cache:false,generateReport:true,autoPrintReportMsg:false},()=>{});
  try {
    assert.equal((await executeCase(web.agent,sample,web.check)).status,'observed');
    assert.equal(await web.agent.interface.underlyingPage.$eval('button',b=>b.textContent),'DONE');
    assert.equal(await web.agent.boolean('The button is BLUE with the exact word START.',{domIncluded:false}),false);
    assert.ok(existsSync(web.agent.reportFile));
    // Exercise ComputerAgent against a synthetic image only. No Windows device is connected.
    const frame=await web.agent.interface.screenshotBase64();
    const {ComputerAgent}=load('@midscene/computer');
    const computer=new ComputerAgent({
      interfaceType:'computer',actionSpace:()=>[],size:async()=>({width:1280,height:800}),
      screenshotBase64:async()=>frame
    },{cache:false,generateReport:false});
    try {
      const visual={...sample,steps:[sample.steps[1]]};
      assert.equal((await executeCase(computer,visual,()=>{})).status,'observed');
    } finally {await computer.destroy();}
  } finally {try{await web.agent.destroy();}finally{await web.close();}}
});
