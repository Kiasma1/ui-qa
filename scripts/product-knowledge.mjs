// Only the bundled QA CLI writes the shared knowledge store.
// The product under test never supplies commands, imports or a store path.
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync,
  renameSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, isAbsolute, join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';

const usage = [
  'node scripts/product-knowledge.mjs prepare   (allocate an evidence directory for an agent without opening a window)',
  'node scripts/product-knowledge.mjs begin RUN (--project DIR | --web URL | --app EXE) [--build REV] [--tags input,file] [--alias PRODUCT]',
  'node scripts/product-knowledge.mjs finish RUN checks.json|- [--reviewed [--defer-review]]',
  'node scripts/product-knowledge.mjs audit RUN | retry RUN',
  'RUN is a fresh direct subdirectory of ~/.ui-qa/runs. Use a relative evidence name.',
  'Example: node scripts/product-knowledge.mjs begin RUN --web https://example.invalid/editor --build demo-1',
  'Exit 0 = completed, 1 = error, 2 = knowledge/backup unavailable. See references/product-knowledge.md.'
].join('\n');
const base=join(homedir(),'.ui-qa');
const scripts=import.meta.dirname;
const bridge=join(scripts,'knowledge-cli.mjs');
const hash=x=>createHash('sha256').update(x).digest('hex');
const valid=x=>typeof x==='string' && !!x.trim();
const check=(ok,why)=>{if(!ok)throw Error(why);};
const readJSON=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
function local(file,folder=false){
  check(isAbsolute(file) && !/^[\\/]{2}/.test(file),'Absolute local path required');
  const path=resolve(file);
  const s=lstatSync(path);
  check(!s.isSymbolicLink() && (folder?s.isDirectory():s.isFile()),'Unexpected file type');
  const real=realpathSync.native(path);
  check(process.platform==='win32'?real.toLowerCase()===path.toLowerCase():real===path,'Redirected path refused');
  return real;
}
function ensureDir(dir){
  try{mkdirSync(dir,{mode:0o700})}catch(error){if(error.code!=='EEXIST')throw error}
  return local(dir,true);
}
function artifact(dir,relative){
  check(valid(relative) && !isAbsolute(relative) && !relative.includes(':'),'Use a relative evidence file');
  const parts=relative.split(/[\\/]/);
  check(parts.every(x=>x && !/[ .]$/.test(x) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x)), 'Unsafe evidence name');
  let path=dir;
  for(const part of parts.slice(0,-1))path=local(join(path,part),true);
  path=local(join(path,parts.at(-1)));
  const stat=lstatSync(path);
  check(stat.nlink===1 && stat.size>0,'Require an unlinked, nonempty evidence file');
  return path;
}
async function fileHash(path){
  const h=createHash('sha256');
  for await (const part of createReadStream(path)) h.update(part);
  return h.digest('hex');
}
const writeNew=(p,data)=>writeFileSync(p,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
function summary(dir,value){
  const tmp=join(dir,randomUUID()+'.tmp');
  writeNew(tmp,value);
  renameSync(tmp,join(dir,'knowledge-summary.json'));
  return value;
}
function invoke(args,payload){
  const result=spawnSync(process.execPath,[bridge,...args],{cwd:scripts,encoding:'utf8',windowsHide:true,
    input:payload?JSON.stringify(payload):undefined,timeout:180000,maxBuffer:8*1024*1024});
  if(![0,2].includes(result.status))throw Error('knowledge-cli '+args[0]+' failed. Verify the original session before retry.');
  return JSON.parse(result.stdout);
}

// All publishable prose comes from neutral vocabulary; raw feedback, filenames and
// screen text only contribute to digests. No report field is treated as a command.
const targets={editor:'编辑区',field:'输入框',file:'测试文稿',table:'表格单元格',menu:'菜单',dialog:'对话框',
  web:'测试页面',list:'列表项',button:'按钮',window:'测试窗口',selection:'选区',image:'测试图片'};
const triggers={ime:'提交拼音候选',cancel:'取消操作',save:'另存并重开',drag:'拖动后松开鼠标',
  undo:'撤销后重做',switch:'切换焦点再返回',repeat:'连续执行两次',resize:'调整窗口大小',zoom:'切换显示缩放',
  reopen:'关闭后重新打开',refresh:'刷新页面',retry:'失败后重试',click:'点击一次',scroll:'滚动后返回原位置'};
const expected={unchanged:'原有内容保持不变',once:'修改只生效一次',layout:'显示位置与命中区域一致',
  focus:'焦点回到预期控件',visible:'控件清晰可见且可用',persist:'内容与保存前一致',caret:'候选窗跟随当前光标',
  clean:'无残影、空白帧或内容遮挡',restore:'恢复到上一步状态',complete:'内容无重复、遗漏或残留'};
function lessonFor(x,tax){
  const {target,trigger,outcome,category,tags}=x.review??{};
  if(![target,trigger,outcome,category].every(valid)||
    !Object.hasOwn(targets,target)||!Object.hasOwn(triggers,trigger)||!Object.hasOwn(expected,outcome)||
    !tax.categories.includes(category)||!Array.isArray(tags)||!tags.length||tags.length>5||
    tags.some(t=>typeof t!=='string'||!Object.hasOwn(tax.signals,t)))return;
  const feature=targets[target],operation=triggers[trigger];
  return {category,tags:[...new Set(tags)],priority:x.priority||'P2',origin:'product',
    title:feature+' · '+operation+'后检查结果',
    test:'在'+feature+'中用合成样本'+operation+'，复查实际结果。',expect:expected[outcome]+'。',
    scope:'支持'+feature+'和该操作的应用，限可丢弃的测试数据。'};
}
function verified(dir,x,build){
  // One initial failure, another trial under a separate sample, and a passing
  // control. Evidence is read again after ingestion, before promoting a candidate.
  const {repeat,control}=x.review;
  const files=[x.evidence,repeat,control].map(f=>artifact(dir,f));
  check(files.every(f=>lstatSync(f).size<=65536),'Oversized trial');
  const trials=files.map(readJSON);
  check(trials.every((t,i)=>t.build===build && t.id===x.id && t.expect===x.expect && t.sessionRun===basename(dir) &&
    valid(t.sample) && valid(t.observed) && t.result===(i===2?'pass':'fail') && t.origin==='product' &&
    t.captured===true && t.observed!==(i===2?trials[0].observed:x.expect)),'Missing independent evidence');
  const assets=trials.map(t=>artifact(dir,t.asset));
  check(new Set([...files,...assets]).size===6,'Each trial needs a separate local artifact');
  for(const [i,file] of assets.entries()){
    check(lstatSync(file).size<=32*1024*1024 && trials[i].sha256===hash(readFileSync(file)),'Evidence changed');
  }
  check(new Set(trials.map(t=>t.sample)).size===3 && trials[0].observed===trials[1].observed &&
    trials[2].observed===x.expect, 'Unstable reproduction');
  return hash(JSON.stringify([trials,x.review]));
}
async function prepare(dir,data){
  check(Array.isArray(data.checks)&&data.checks.length,'Require one or more checks');
  const checks=[],proofs=new Map();
  for(const x of data.checks){
    check(valid(x.id)&&valid(x.expect)&&valid(x.status),'Bad check');
    const digest=await fileHash(artifact(dir,x.evidence));
    let evidence=digest;
    if(x.status==='fail'&&x.review && x.origin==='product'){
      try{
        evidence=verified(dir,x,data.build);
        proofs.set(x.id,evidence);
      }catch{/* keep the underlying failure without recommending it */}
    }
    checks.push({id:x.id,expect:x.expect,priority:x.priority,pattern:x.pattern,status:x.status,evidence});
  }
  return {checks,proofs};
}
async function automatic(dir,data,proofs,receipt,db,root,session){
  if(!receipt.ok || !receipt.stable || !proofs.size)return [];
  const results=[];
  const usage=db.json(join(root,'usage',receipt.key+'.json'));
  check(usage.key===receipt.key && usage.stable,'Unverified usage');
  for(const x of data.checks){
    if(!proofs.has(x.id))continue;
    const state=db.catalog(root);
    const matches=db.inspectStore(root,state).queue.filter(q=>q.receipts.includes(receipt.key)&&q.project===usage.project&&
      q.ref===hash(hash(x.id))&&q.oracle===hash(x.expect)&&usage.candidates.some(c=>c.id===q.id&&['triage','review-recurrence'].includes(c.signal)));
    if(matches.length!==1)continue;
    const candidate=matches[0].id;
    const lesson=lessonFor(x,state.tax);
    if(!lesson)continue;
    const duplicate=state.patterns.find(p=>p.test===lesson.test&&p.expect===lesson.expect);
    if(x.pattern && duplicate && duplicate.id!==x.pattern)continue;
    if(x.pattern && !duplicate && x.review.sameCause!==true)continue;
    const target=duplicate?.id??x.pattern;
    const decision={candidate,reviewed:true,...(target?{action:'link',target}:{action:'promote',...lesson})};
    if(verified(dir,x,data.build)!==proofs.get(x.id))continue;
    // Keep publication requests outside the application's working/evidence area.
    const path=join(base,'products','review-'+session+'-'+candidate+'.json');
    if(!db.publish(path,decision)){
      check(JSON.stringify(db.json(artifact(dirname(path),basename(path))))===JSON.stringify(decision),'Different decision exists');
    }
    const review=invoke(['review',path]);
    const durable=db.catalog(root).reviews.get(candidate);
    check(durable?.action===decision.action && (target?durable.target===target:durable.pattern.test===lesson.test),'Review not confirmed');
    results.push({candidate,action:decision.action,pattern:target??review.pattern.id,backup:review.backup});
  }
  return results;
}
async function begin(dir,opts,db,bind){
  const types=['project','web','app'].filter(k=>valid(opts[k]));
  check(types.length===1,'Choose exactly one project, web app or EXE');
  const type=types[0];
  let folder,app,exeHash;
  if(type==='project'){
    folder=local(opts.project,true);
  }else{
    let identity;
    if(type==='web'){
      const url=new URL(opts.web);
      check(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password,'Only credential-free HTTP(S) app roots');
      identity=url.origin+'|'+(opts.alias||url.pathname.replace(/\/+$/,''));
    }else{
      app=local(opts.app);
      check(/\.exe$/i.test(app),'Provide an EXE');
      exeHash=await fileHash(app);
      identity=opts.alias||app.toLowerCase();
    }
    folder=join(dirname(bind),hash(type+'|'+identity));
    folder=ensureDir(folder);
  }
  const build=opts.build||exeHash;
  if(!valid(build))return summary(dir,{ok:false,retrieval:'unavailable',reason:'unverified-build'});
  const revision=exeHash||hash(build);
  const args=['begin',folder,'--build',revision,'--mode','full'];
  if(opts.tags)args.push('--tags',opts.tags);
  const started=invoke(args);
  if(!started.session)return summary(dir,{ok:false,retrieval:started.retrieval,reason:started.reason});
  const sessionStart=join(homedir(),'.background-qa','qa-'+started.session+'.start');
  const current=db.json(sessionStart);
  // Store ownership outside the test artifact directory; never adopt a session
  // ID supplied by a report, product-controlled page, or guessed from time order.
  const record={run:hash(dir),session:started.session,build:hash(build),app,exeHash,revision,
    start:hash(JSON.stringify(current))};
  writeNew(bind,record);
  writeNew(join(dir,'knowledge-start.json'),{session:started.session,retrieval:started.retrieval,version:started.knowledge.version,
    patterns:started.knowledge.items?.map(x=>x.id)??[]});
  let taxonomy;
  if(started.retrieval==='ok'){
    const {tax}=db.catalog(db.configured());
    taxonomy={categories:tax.categories,tags:Object.keys(tax.signals)};
  }
  return {...started,caseProject:folder,exeHash,taxonomy};
}
async function main(){
  const {values:v,positionals:[cmd,folder,input,...rest]}=parseArgs({allowPositionals:true,options:{
    help:{type:'boolean'},reviewed:{type:'boolean'},'defer-review':{type:'boolean'},project:{type:'string'},web:{type:'string'},app:{type:'string'},
    tags:{type:'string'},build:{type:'string'},alias:{type:'string'}}});
  if(!cmd||v.help){console.log(usage);return;}
  const defer=v['defer-review']===true;
  check(!defer||(cmd==='finish'&&v.reviewed),'Use --defer-review with finish --reviewed');
  if(cmd==='prepare'){
    check(!folder && !Object.keys(v).length,'prepare takes no arguments');
    const home=ensureDir(base);
    ensureDir(join(home,'products'));
    const runs=ensureDir(join(home,'runs'));
    const dir=join(runs,'agent-'+randomUUID());
    mkdirSync(dir,{mode:0o700});
    return {dir:local(dir,true)};
  }
  check(!rest.length && ['begin','finish','retry','audit'].includes(cmd) && !!input===(cmd==='finish'),'Bad arguments, see --help');
  const dir=local(folder,true);
  check(dirname(dir)===local(join(base,'runs'),true) && /^[\w-]{1,128}$/.test(basename(dir)),'Use a fresh local run folder');
  const products=join(base,'products');
  const bind=join(cmd==='begin'?ensureDir(products):local(products,true),'session-'+hash(dir)+'.json');
  const startFile=join(dir,'knowledge-start.json');
  if(cmd==='begin')
    check(!existsSync(bind)&&!existsSync(startFile)&&!existsSync(join(dir,'knowledge-summary.json')),'Use a new run for retrieval');
  if(!existsSync(bridge)){
    const unavailable={ok:false,retrieval:'unavailable',reason:'missing-knowledge-cli'};
    return cmd==='begin'?summary(dir,unavailable):unavailable;
  }
  for(const name of ['knowledge-cli.mjs','knowledge.mjs','qa-session.mjs','knowledge-backup.mjs','casebook.mjs'])local(join(scripts,name));
  const db=await import(pathToFileURL(join(scripts,'knowledge.mjs')).href);
  if(cmd==='begin')return begin(dir,v,db,bind);
  const record=db.json(bind);
  const id=record.session;
  check(record.run===hash(dir) && readJSON(artifact(dir,'knowledge-start.json')).session===id &&
    /^[a-f0-9-]{36}$/.test(id) && record.start===hash(JSON.stringify(db.json(join(homedir(),'.background-qa','qa-'+id+'.start')))),
  'Mismatched run or knowledge session');
  if(cmd==='audit')return invoke(['audit',id]);
  let sealed,audit,reviews=[],replay;
  try{
    if(cmd==='finish'){
      const data=input==='-'?JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')):readJSON(artifact(dir,input));
      check(valid(data.build)&&hash(data.build)===record.build,'Build changed');
      if(record.app)check(await fileHash(local(record.app))===record.exeHash,'Program changed');
      const {checks,proofs}=await prepare(dir,data);
      sealed=invoke(['finish',id,'-'],{build:record.revision,reviewed:v.reviewed===true,checks});
      audit=invoke(['audit',id]);
      if(v.reviewed && !defer && audit.ok && audit.stable && proofs.size){
        replay=true;
        reviews=await automatic(dir,data,proofs,audit,db,db.configured(),id);
      }
    }else{
      sealed=invoke(['retry',id]);
      audit=invoke(['audit',id]);
    }
    check(sealed.key===audit.key && audit.collection==='recorded','Incomplete receipt');
    const backup=reviews.at(-1)?.backup??sealed.backup;
    let pending=null,decisions=[];
    if(audit.submitted){
      const root=db.configured();
      const state=db.catalog(root);
      const event=db.json(join(root,'usage',audit.key+'.json'));
      decisions=event.candidates.flatMap(({id})=>{
        const r=state.reviews.get(id);
        return r?[{candidate:id,action:r.action,pattern:r.target??r.pattern?.id}]:[];
      });
      pending=audit.submitted-decisions.length;
    }
    return summary(dir,{...audit,backup,reviews,decisions,pending:pending??0,deferred:defer,added:sealed.added,duplicate:sealed.duplicate,
      complete:audit.ok && ['disabled','unchanged','synced'].includes(backup?.status)});
  }catch(error){
    const localReceipt=join(homedir(),'.background-qa','qa-'+id+'.receipt');
    if(existsSync(localReceipt)){
      console.error(replay?'Receipt retained. Verify queue then repeat original finish.':'Receipt retained. Use audit or retry for this run.');
    }
    throw error;
  }
}
try{
  const output=await main();
  if(output){
    console.log(JSON.stringify(output,null,2));
    if(output.ok===false || output.complete===false || output.retrieval==='unavailable')process.exitCode=2;
  }
}catch(error){
  console.error(error.code??(error instanceof SyntaxError?'Invalid JSON':error.message));
  process.exitCode=1;
}
