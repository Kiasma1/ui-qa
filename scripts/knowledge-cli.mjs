import {join,resolve,relative,sep,dirname} from 'node:path';
import {parseArgs} from 'node:util';
import {existsSync,readFileSync,renameSync,realpathSync,mkdirSync,mkdtempSync} from 'node:fs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {caseRecord,selectCase,toYaml} from './casebook.mjs';
import {projectDigest,projection,lifecycle} from './qa-session.mjs';
import {folders,backup,syncKnowledge,catalog,configured,projectKey,digest,ingest,inspectStore,json,plain,review,assert,publish,rootConfig,patternFields} from './knowledge.mjs';
const help='knowledge-cli.mjs init (optional local store, no arguments) | check | save-case <project> <reviewed.json> | case <project> <Q-id or K-id> [--yaml] | begin <folder> --build <revision> [--tags ime,search] | finish <session> <checks.json or -> | pending | audit <session or run.json> | retry <session> | stats | queue | locate <run.json> | index | search <term> | plan <folder> [--tags ime,search] [--exclude network] [--mode quick|standard|full] [--changed name] [--drivers] | ingest <run.json> | review <decision.json> | verify <project> | backup | sync | sync-status | restore <snapshot.json> <NEW folder> [--root absolute-dir]';
function index(root,db,q){
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');
  const dir=plain(join(root,'index'),true);
  const path=join(dir,'patterns.sqlite');
  if(q===undefined){
    const temp=join(dir,randomUUID()+'.tmp');
    const cache=new DatabaseSync(temp);
    try{
      cache.exec("CREATE TABLE meta(version TEXT); CREATE VIRTUAL TABLE docs USING fts5(id UNINDEXED,content,tokenize='trigram'); BEGIN");
      cache.prepare('INSERT INTO meta VALUES (?)').run(db.version);
      const add=cache.prepare('INSERT INTO docs VALUES (?,?)');
      for(const p of db.patterns)add.run(p.id,[p.id,p.category,p.title,...p.tags,p.test,p.expect,p.scope].join(' '));
      cache.exec('COMMIT');
      assert(cache.prepare('PRAGMA integrity_check').get().integrity_check==='ok','SQLite integrity');
      assert(cache.prepare('SELECT count(*) n FROM docs').get().n===db.patterns.length,'Row count mismatch');
    } finally {cache.close();}
    renameSync(temp,path);
    return {indexed:db.patterns.length,version:db.version};
  }
  assert(q.trim() && q.length<=120,'A short query is required');
  const cache=new DatabaseSync(plain(path),{readOnly:true});
  try{
    assert(cache.prepare('SELECT version FROM meta').get().version===db.version,'Index stale. Run index.');
    const hits=[...q].length<3 ? cache.prepare('SELECT id FROM docs WHERE instr(lower(content),lower(?))>0 ORDER BY id').all(q):
      cache.prepare('SELECT id FROM docs WHERE docs MATCH ? ORDER BY rank').all('"'+q.replaceAll('"','""')+'"');
    return hits.map(h=>db.patterns.find(p=>p.id===h.id)).map(({id,title,test,expect,scope,level})=>({id,title,test,expect,scope,level}));
  } finally {cache.close();}
}

function verify(folder,db,root){
  const dir=realpathSync(plain(resolve(folder),true));
  const local=json(join(plain(join(dir,'qa'),true),'knowledge-links.json'));
  const project=digest(local.project);
  const ids=local.links.map(x=>x.pattern);
  const expected=db.patterns.filter(p=>p.sources.some(k=>db.evidence[k].project===project)).map(p=>p.id);
  assert(ids.length===new Set(ids).size&&expected.every(x=>ids.includes(x)),'Missing project link');
  for(const [key,rel] of Object.entries(local.files)){
    const path=realpathSync(plain(resolve(dir,rel)));
    assert(relative(dir,path).split(sep)[0]!=='..'&&path.startsWith(dir+sep),'Source outside project');
    let data=readFileSync(path);
    if(local.sections?.[key]){
      const section=local.sections[key];
      assert(/^[a-zA-Z][a-zA-Z0-9]{1,32}$/.test(section),'Invalid section');
      const block=data.toString('utf8').split('const '+section+' = [')[1]?.split('];')[0];
      assert(block,'Binding section missing');
      data=block.replaceAll('\r\n','\n');
    }
    assert(digest(data)===key,'Source drift: '+rel);
  }
  for(const link of local.links){
    const e=db.evidence[link.evidence];
    assert(db.patterns.some(p=>p.id===link.pattern&&p.sources.includes(link.evidence)) && e.project===project &&
      e.ref===digest(link.ref)&&e.assets.every(k=>Object.hasOwn(local.files,k))&&
      ['cases','verifiedCases'].every(a=>JSON.stringify(link[a])===JSON.stringify(e[a]))&&
      JSON.stringify(link.files)===JSON.stringify(e.assets),'Broken evidence link');
  }
  for(const x of local.pending){
    assert(/^C-[a-f0-9]{24}$/.test(x.id),'Invalid candidate link');
    const c=json(join(root,'candidates',x.id+'.json'));
    assert(c.project===project&&c.ref===digest(x.ref)&&c.assets.every(k=>Object.hasOwn(local.files,k)),'Missing candidate');
  }
  return {links:ids.length,pending:local.pending.length,files:Object.keys(local.files).length};
}
function restore(file,target){
  const {receipt,content}=json(file);
  assert(receipt===digest(JSON.stringify(content)),'Snapshot checksum');
  for(const [name] of content){
    const [dir,base,...rest]=name.split('/');
    assert(folders.includes(dir)&&!rest.length&&/^[a-zA-Z0-9-]+(?:\.schema)?\.json$/.test(base),'Unsafe archive entry');
  }
  assert(!existsSync(target),'Restore into a new directory only');
  mkdirSync(target);
  for(const dir of [...folders,'index','archive'])mkdirSync(join(target,dir));
  for(const [name,data] of content)assert(publish(join(target,name),data),'Duplicate entry');
  const db=catalog(target);
  inspectStore(target,db);
  return index(target,db);
}
function initialize(){
  const home=dirname(rootConfig);
  mkdirSync(home,{recursive:true,mode:0o700});
  plain(home,true);
  const current=configured();
  if(current)return {created:false,root:current,patterns:inspectStore(current).patterns};
  // Publish the binding last. Even a hard crash cannot point users to a partial
  // store. A retry creates a fresh directory and never rewrites previous data.
  const root=mkdtempSync(join(home,'store-'));
  for(const dir of [...folders,'index','archive'])mkdirSync(join(root,dir),{mode:0o700});
  const signals={
    input:'input|text|输入',ime:'ime|输入法',file:'file|save|文件|保存',search:'search|filter|搜索|筛选',
    table:'table|list|表格|列表',navigation:'navigation|导航',layout:'layout|布局',window:'window|focus|窗口|焦点',
    network:'network|offline|网络|离线',storage:'storage|持久化',undo:'undo|redo|撤销|重做',build:'build|构建',
    pack:'pack|package|打包',jobs:'jobs|task|任务',driver:'driver|驱动',web:'web|browser|网页|浏览器'
  };
  const put=(name,data)=>assert(publish(join(root,name),data),'Initialization conflict');
  put('schemas/taxonomy.json',{schema:1,categories:Object.keys(signals),signals});
  put('schemas/pattern.schema.json',{required:patternFields,additionalProperties:false});
  put('schemas/profiles.json',{});
  put('patterns/history.json',[]);
  put('evidence/history.json',{});
  const db=catalog(root);
  inspectStore(root,db);
  index(root,db);
  assert(publish(rootConfig,{schema:1,root}),'Knowledge configuration already exists');
  return {created:true,root,patterns:0};
}
function main(){
  const {positionals:[cmd,arg,dest],values:v}=parseArgs({allowPositionals:true,options:{
    yaml:{type:'boolean'},build:{type:'string'},root:{type:'string'},help:{type:'boolean'},tags:{type:'string'},exclude:{type:'string'},mode:{type:'string'},changed:{type:'string',multiple:true},drivers:{type:'boolean'}
  }});
  if(!cmd||v.help)return help;
  if(cmd==='init'){
    assert(process.argv.length===3,'init takes no arguments');
    return initialize();
  }
  if(cmd==='restore')return restore(arg,dest);
  const session=['begin','finish','retry','pending','audit'].includes(cmd);
  let root;
  try{root=v.root?plain(resolve(v.root),true):configured();}
  catch(e){if(!session)throw e;}
  if(session){
    const result=lifecycle(cmd,arg,dest,v,root);
    if(result.ok===false||result.retrieval==='unavailable'||result.sessions?.length)process.exitCode=2;
    return result;
  }
  assert(root,'No local knowledge store configured');
  const db=catalog(root);
  if(cmd==='sync'||cmd==='sync-status'){
    const status=syncKnowledge(root,cmd==='sync'?'verify':'status');
    if(!['synced','unchanged'].includes(status.status))process.exitCode=2;
    return status;
  }
  if(cmd==='plan')return projection(arg,db,v);
  if(cmd==='case'||cmd==='save-case'){
    assert(arg&&dest,'Provide the project folder and a case ID or reviewed file');
    const project=projectDigest(arg);
    if(cmd==='case'){
      const c=selectCase(db,project,projection(arg,db,{...v,mode:v.mode??'full'}),dest);
      return v.yaml?toYaml(c):c;
    }
    const {reviewed,...input}=json(dest);
    assert(reviewed===true,'Review the case and its privacy before saving');
    const record=caseRecord(project,input);
    inspectStore(root);
    if(record.pattern!==null){
      const plan=projection(arg,db,{...v,mode:'full'});
      assert(plan.items.some(h=>h.id===record.pattern),'Pattern not retrieved for this project');
    }
    const file=join(plain(join(root,'evidence'),true),record.id+'.json');
    backup(root);
    const created=publish(file,record);
    assert(JSON.stringify(json(file))===JSON.stringify(record),'Case conflict');
    inspectStore(root);
    const snapshot=backup(root);
    const result=syncKnowledge(root);
    if(result.status==='pending')process.exitCode=2;
    return {id:record.id,created,receipt:snapshot.receipt,backup:result};
  }
  if(cmd==='verify')return verify(arg,db,root);
  if(cmd==='index')return index(root,db);
  if(cmd==='search'){assert(arg,'Missing query');return index(root,db,arg);}
  if(cmd==='ingest')return ingest(root,json(arg),db);
  if(cmd==='locate'){
    const run=json(arg), key=digest(projectKey(run.project)+'|'+run.id);
    const event=json(join(root,'usage',key+'.json'));
    assert(digest(JSON.stringify(run))===event.receipt,'Receipt mismatch');
    const refs=[...run.rows,...(run.review?.findings??[])].map(x=>x.id).filter(x=>typeof x==='string');
    return event.candidates.map(x=>{
      assert(/^C-[a-f0-9]{24}$/.test(x.id),'Invalid candidate');
      const c=json(join(root,'candidates',x.id+'.json'));
      return {candidate:x.id,localId:refs.find(v=>digest(v)===c.ref),signal:x.signal,related:x.related};
    });
  }
  if(cmd==='review'){
    const input=json(arg);backup(root);
    const result=review(root,input);
    if(result.action==='promote')index(root,catalog(root));
    return {...result,backup:syncKnowledge(root)};
  }
  const {queue,stats,...summary}=inspectStore(root,db);
  if(cmd==='check')return summary;
  if(cmd==='queue')return queue;
  if(cmd==='stats')return {...summary,stats};
  if(cmd==='backup')return backup(root);
  throw Error(help);
}
try { const result=main(); console.log(typeof result==='string'?result:JSON.stringify(result,null,2)); }
catch(e) {console.error(e instanceof SyntaxError?'Invalid JSON. Check the input file.':e.message);process.exitCode=1;}
