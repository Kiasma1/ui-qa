// Test the actual public CLI against a synthetic store and a disposable HOME.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,copyFileSync,existsSync,rmSync,renameSync} from 'node:fs';
import {join,basename,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';

const tmp=mkdtempSync(join(tmpdir(),'ui-kb-'));
const src=import.meta.dirname;
const stub=join(tmp,'ui-qa','scripts');
const cmd=join(stub,'product-knowledge.mjs');
mkdirSync(stub,{recursive:true});
copyFileSync(join(src,'product-knowledge.mjs'),cmd);
const env={...process.env,USERPROFILE:tmp,HOME:tmp,NODE_OPTIONS:''};
assert.equal(resolve(execFileSync(process.execPath,['-p','require("node:os").homedir()'],{env,encoding:'utf8',windowsHide:true}).trim()),resolve(tmp));
after(()=>{
  assert.equal(dirname(tmp),resolve(tmpdir()));
  assert.match(basename(tmp),/^ui-kb-[\w-]+$/);
  rmSync(tmp,{recursive:true,force:true,maxRetries:3});
});
const digest=s=>createHash('sha256').update(s).digest('hex');
const put=(p,d)=>writeFileSync(p,JSON.stringify(d));
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const db=join(tmp,'kb'),bg=join(tmp,'.background-qa'),productsHome=join(tmp,'.ui-qa'),cfg=join(bg,'knowledge.json');
mkdirSync(bg);
for(const script of ['local-evidence.mjs','casebook.mjs','knowledge.mjs','knowledge-backup.mjs','qa-session.mjs','knowledge-cli.mjs'])copyFileSync(join(src,script),join(stub,script));
for(const name of ['schemas','patterns','candidates','evidence','usage','fixtures','archive','index'])mkdirSync(join(db,name),{recursive:true});
const schema={schema:1,categories:Array.from({length:16},(_,i)=>'Group '+i),signals:{input:'input',file:'file',web:'web'}};
const seed={id:'K-SEED',category:'Group 1',tags:['input'],title:'Sample',test:'Type text',expect:'Observe',origin:'product',scope:'Test',
  sources:[digest('seed')],priority:'P1',level:'L1'};
put(join(db,'patterns','history.json'),[seed]);
put(join(db,'schemas','taxonomy.json'),schema);
put(join(db,'schemas','pattern.schema.json'),{required:Object.keys(seed),additionalProperties:false});
put(join(db,'schemas','profiles.json'),{});
put(join(db,'evidence','history.json'),{[digest('seed')]:{project:digest('other'),ref:digest('seed'),level:'L1',assets:[digest('proof')],cases:[],verifiedCases:[]}});
const configure=()=>put(cfg,{schema:1,root:db});
configure();
const build='synthetic-01';
const run=()=>mkdtempSync(join(productsHome,'runs','qa-'));
function call(code,args,body,program=cmd){
  assert.equal(existsSync(join(bg,'knowledge-backup.json')),false);
  const result=spawnSync(process.execPath,[program,...args],{env,cwd:tmp,windowsHide:true,timeout:15000,
    input:body===undefined?undefined:JSON.stringify(body),encoding:'utf8'});
  assert.equal(result.status,code,result.stdout+' '+result.stderr);
  return result.stdout?JSON.parse(result.stdout):result.stderr;
}
const kb=(...args)=>call(0,args,undefined,join(stub,'knowledge-cli.mjs'));
const web=(dir,url='https://example.invalid/editor')=>call(0,['begin',dir,'--web',url,'--build',build,'--tags','input']);
const seal=(p,data,code=0,review=true)=>call(code,['finish',p,'-',...(review?['--reviewed']:[])],data);
const review={target:'editor',trigger:'ime',outcome:'once',repeat:'repeat.json',control:'control.json',category:'Group 1',tags:['input']};
function observations(p,id='IME',r=review){
  const expect='private expected observation',observed='private issue @ sample';
  for(const [idx,path] of ['first.json','repeat.json','control.json'].entries()){
    const control=idx===2;
    const asset='readback-'+idx+'.txt',payload='private issue '+idx+(control?expect:observed);
    writeFileSync(join(p,asset),payload);
    put(join(p,path),{build,id,expect,observed:control?expect:observed,sessionRun:basename(p),sample:'sample'+idx,asset,sha256:digest(payload),
      result:control?'pass':'fail',origin:'product',captured:true});
  }
  return {build,checks:[{id,expect,priority:'P1',origin:'product',status:'fail',evidence:'first.json',review:r}]};
}

test('standalone agent can prepare evidence storage on a clean home without other runtime tools',()=>{
  assert.equal(existsSync(productsHome),false);
  call(1,['prepare',tmp]);
  assert.equal(existsSync(productsHome),false);
  const {dir}=call(0,['prepare']);
  assert.equal(dirname(dir),join(productsHome,'runs'));
  assert.ok(existsSync(join(productsHome,'products')));
  assert.ok(existsSync(dir));
  assert.notEqual(call(0,['prepare']).dir,dir);
  assert.equal(existsSync(join(productsHome,'versions')),false);
  renameSync(join(productsHome,'products'),join(productsHome,'previous'));
});

test('web identity ignores query and distinguishes paths; active reviewed candidate promotes then links',()=>{
  const a=run(),b=run(),c=run();
  const first=web(a,'https://example.invalid/editor?privateQuery#fragment');
  assert.equal(first.knowledge.items[0].id,'K-SEED');
  const data=observations(a);
  data.checks[0].review={...review,title:'private issue',test:'private test',scope:'private scope'};
  const result=seal(a,data);
  assert.equal(result.reviews[0].action,'promote');
  assert.equal(result.backup.status,'disabled');
  const added=result.reviews[0].pattern;
  const again=web(b);
  assert.equal(again.knowledge.items.find(x=>x.id===added).why.local,true);
  const next=web(c,'https://example.invalid/meeting');
  assert.equal(next.knowledge.items.find(x=>x.id===added).why.local,false);
  const linked=seal(c,observations(c,'NEW'));
  assert.equal(linked.reviews[0].action,'link');
  assert.equal(linked.reviews[0].pattern,added);
  assert.equal(kb('check').patterns,2);
  assert.equal(kb('check').pending,0);
  const repeat=seal(a,data);
  assert.equal(repeat.duplicate,true);
  assert.equal(repeat.decisions[0].pattern,added);
  assert.equal(repeat.pending,0);
  assert.equal(call(0,['audit',a]).ok,true);
  assert.equal(kb('plan',tmp,'--tags','input').items.some(x=>x.id===added),true);
  const snapshot=read(kb('backup').path);
  assert.doesNotMatch(JSON.stringify(snapshot),/private issue|private test|private scope|private expected|privateQuery|example.invalid|first\.json|sample0|repeat\.json|\.png|\.mp4/);
  assert.equal(kb('restore',kb('backup').path,join(tmp,'restore')).indexed,2);
  call(1,['restore',kb('backup').path,db],undefined,join(stub,'knowledge-cli.mjs'));
});

test('no promotion for tool faults, missing evidence, stale builds, unverifiable or duplicate trials',()=>{
  const p=run();web(p);
  const data=observations(p,'NOISE',{...review,repeat:'first.json'});
  assert.equal(seal(p,data).reviews.length,0);
  assert.equal(kb('check').pending,1);
  const q=run();web(q);
  const driver=observations(q,'DRIVER');
  driver.checks[0].origin='driver';
  assert.equal(seal(q,driver).reviews.length,0);
  const z=run();web(z);
  assert.equal(seal(z,observations(z,'NOT-REVIEWED'),0,false).stable,false);
  const m=run();web(m);
  const altered=observations(m,'DRIFT');
  writeFileSync(join(m,'readback-1.txt'),'changed');
  assert.equal(seal(m,altered).pending,1);
  assert.equal(kb('check').patterns,2);
  const g=run();web(g);
  const bad=observations(g,'DENIED');
  seal(g,{...bad,build:'wrong'},1);
  for(const path of ['../qa-other/first.json','first.json:data','missing.json',join(p,'first.json')]){
    seal(g,{...bad,checks:[{...bad.checks[0],evidence:path}]},1);
  }
  const fake={...bad,checks:[{...bad.checks[0],pattern:'K-UNAVAILABLE'}]};
  seal(g,fake,1);
  const unverified=observations(g,'PRIVATE',{...review,target:'private title'});
  assert.equal(seal(g,unverified).reviews.length,0);
  assert.equal(kb('check').pending,5);
  seal(g,{...unverified,checks:[{...unverified.checks[0],status:'pass'}]},1);
});

test('registered project and no-source app identities, detection of build drift and foreign sessions',()=>{
  const project=join(tmp,'app');
  mkdirSync(join(project,'qa'),{recursive:true});
  put(join(project,'qa','features.json'),{project:'Test input',features:[{id:'Input',title:'input'}]});
  const p=run();const reg=call(0,['begin',p,'--project',project,'--build',build]);
  assert.equal(reg.retrieval,'ok');
  const one=join(project,'Alpha.exe'),two=join(project,'Beta.exe');
  writeFileSync(one,'synthetic executable');
  writeFileSync(two,'synthetic executable');
  const a=run(),b=run();
  const started=[one,two].map((file,i)=>call(0,['begin',[a,b][i],'--app',file,'--tags','input']));
  const projects=started.map(v=>read(join(bg,'qa-'+v.session+'.start')).project);
  assert.notEqual(projects[0],projects[1]);
  const data=observations(a);
  data.build=started[0].exeHash;
  writeFileSync(one,'updated');
  assert.match(seal(a,data,1),/Program changed/);
  put(join(p,'knowledge-start.json'),{session:started[1].session});
  assert.match(call(1,['audit',p]),/Mismatched/);
  call(1,['begin',run(),'--web','file://example.invalid/','--build',build]);
  call(1,['begin',run(),'--web','https://test@example.invalid','--build',build]);
  assert.equal(call(2,['begin',run(),'--web','https://example.invalid']).reason,'unverified-build');
});
test('interruption preserves sanitized receipt; repeated retry stays idempotent and no false retrieval',()=>{
  const p=run();web(p);
  const checks=observations(p,'INTERRUPT');
  checks.checks[0].status='pass';
  checks.checks[0].pattern='K-SEED';
  put(cfg,{schema:1,root:join(tmp,'unavailable')});
  assert.match(seal(p,checks,1),/Receipt retained/);
  configure();
  const n=kb('check').runs;
  const a=call(0,['retry',p]);
  assert.equal(a.attempted,1);
  assert.equal(a.foreignAttempted,1);
  assert.equal(call(0,['retry',p]).duplicate,true);
  assert.equal(kb('check').runs,n+1);
  assert.equal(call(0,['audit',p]).key,a.key);
  put(cfg,{schema:1,root:join(tmp,'unavailable')});
  const gap=run();
  assert.equal(call(2,['begin',gap,'--web','https://example.invalid','--build',build]).retrieval,'unavailable');
  configure();
  const result=seal(gap,observations(gap,'GAP'),2);
  assert.equal(result.ok,false);
  assert.equal(result.stable,false);
  assert.equal(result.reviews.length,0);
  renameSync(cfg,cfg+'.disabled');
  assert.equal(call(2,['begin',run(),'--project',tmp,'--build',build]).retrieval,'unavailable');
  renameSync(cfg+'.disabled',cfg);
  const cli=join(stub,'knowledge-cli.mjs');
  renameSync(cli,cli+'-missing');
  assert.equal(call(2,['begin',run(),'--project',tmp,'--build',build]).reason,'missing-knowledge-cli');
  assert.equal(call(2,['audit',p]).reason,'missing-knowledge-cli');
  assert.equal(read(join(p,'knowledge-summary.json')).key,a.key);
  renameSync(cli+'-missing',cli);
});

test('abrupt exit after committing a receipt allows exactly one review on recovery',()=>{
  const dir=run();
  web(dir);
  const original=observations(dir,'EXIT',{...review,trigger:'undo',outcome:'restore'});
  put(join(dir,'checks.json'),original);
  const n=kb('check');
  const cli=join(stub,'knowledge-cli.mjs');
  const bytes=readFileSync(cli);
  // Cut power between the disposable CLI committing its result and the
  // evidence adapter receiving it. The actual installed script is untouched.
  try{
    writeFileSync(cli,Buffer.concat([Buffer.from('console.log=()=>process.exit(91);\n'),bytes]));
    assert.match(call(1,['finish',dir,'checks.json','--reviewed']),/Receipt retained/);
  }finally{
    writeFileSync(cli,bytes);
  }
  assert.equal(existsSync(join(dir,'knowledge-summary.json')),false);
  assert.equal(call(0,['audit',dir]).submitted,1);
  assert.equal(call(0,['retry',dir]).pending,1);
  const recovered=call(0,['finish',dir,'checks.json','--reviewed']);
  assert.equal(recovered.duplicate,true);
  assert.equal(recovered.reviews[0].action,'promote');
  assert.equal(call(0,['finish',dir,'checks.json','--reviewed']).reviews.length,0);
  const result=kb('check');
  assert.equal(result.patterns,n.patterns+1);
  assert.equal(result.runs,n.runs+1);
  assert.equal(result.pending,n.pending);
});

test('two agent receipts stay stable when promotion waits for both audits',()=>{
  const a=run(),b=run(),c=run();
  for(const dir of [a,b,c])web(dir);
  const first=observations(a,'AGENT-A',{...review,trigger:'drag',outcome:'focus'});
  const second=observations(b,'AGENT-B',{...review,trigger:'resize',outcome:'visible'});
  const before=kb('check');
  call(1,['finish',a,'-','--defer-review'],first);
  for(const [dir,data] of [[a,first],[b,second]]){
    const receipt=call(0,['finish',dir,'-','--reviewed','--defer-review'],data);
    assert.equal(receipt.deferred,true);
    assert.equal(receipt.reviews.length,0);
    assert.equal(receipt.stable,true);
    assert.equal(call(0,['audit',dir]).ok,true);
  }
  assert.equal(kb('check').patterns,before.patterns);
  for(const [dir,data] of [[a,first],[b,second]]){
    const reviewed=seal(dir,data);
    assert.equal(reviewed.duplicate,true);
    assert.equal(reviewed.reviews[0].action,'promote');
    assert.equal(call(0,['audit',dir]).stable,true);
  }
  assert.equal(kb('check').runs,before.runs+2);
  const stale=seal(c,observations(c,'OLD'),2);
  assert.equal(stale.retrieval,'stale');
  assert.equal(stale.reviews.length,0);
});
