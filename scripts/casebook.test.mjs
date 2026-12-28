import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {selectCase} from './casebook.mjs';

test('case creation, cross-project isolation, interrupted restore and tamper detection',t=>{
  const home=mkdtempSync(join(tmpdir(),'qa-case-'));
  t.after(()=>rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const project=join(home,'one'),other=join(home,'two'),file=join(home,'review.json');
  mkdirSync(project);mkdirSync(other);
  const run=(...args)=>execFileSync(process.execPath,[join(import.meta.dirname,'knowledge-cli.mjs'),...args],
    {env:{...process.env,HOME:home,USERPROFILE:home},windowsHide:true,encoding:'utf8',stdio:'pipe'});
  const cli=(...args)=>JSON.parse(run(...args));
  const root=cli('init').root;
  const c={pattern:null,title:'临时页面',context:'确定当前是测试副本',capture:'保留前后两张画面',steps:[{act:'打开详情'},{assert:'有关闭按钮'}]};
  const store=extra=>{
    writeFileSync(file,JSON.stringify({...c,reviewed:true,...extra}));
    return cli('save-case',project,file);
  };
  for(const bad of [{reviewed:false},{pattern:'K-FAKE'},{context:'https://example.invalid'},{capture:'unknown\ntext'}]){
    assert.throws(()=>store(bad));
  }
  const old=cli('backup');
  const saved=store({});
  assert.equal(saved.created,true);
  assert.equal(store({}).created,false);
  assert.deepEqual(cli('case',project,saved.id),c);
  assert.match(run('case',project,saved.id,'--yaml'),/打开详情/);
  assert.equal(cli('plan',other).savedCases.length,0);
  assert.throws(()=>cli('case',other,saved.id));
  const {session,knowledge}=cli('begin',project,'--build','v1');
  assert.equal(knowledge.savedCases[0].id,saved.id);
  const start=readFileSync(join(home,'.background-qa','qa-'+session+'.start'),'utf8');
  assert.ok(!start.includes(c.title));
  const snapshot=cli('backup');
  assert.equal(snapshot.receipt,saved.receipt);
  const partial=join(home,'partial');
  mkdirSync(partial);
  assert.throws(()=>cli('restore',snapshot.path,partial));
  const restored=join(home,'restored'), prior=join(home,'prior');
  cli('restore',snapshot.path,restored);
  cli('restore',old.path,prior);
  assert.equal(cli('check','--root',prior).savedCases,0);
  assert.equal(cli('backup','--root',restored).receipt,saved.receipt);
  assert.deepEqual(cli('case',project,saved.id,'--root',restored),c);
  const path=join(root,'evidence',saved.id+'.json');
  writeFileSync(path,readFileSync(path,'utf8').replace(c.context,'changed'));
  assert.throws(()=>cli('check'));
});

test('project-specific adaptation takes precedence over defect text and excludes tool issues',()=>{
  const p={id:'K-ONE',title:'状态',test:'原步骤',expect:'原结果',scope:'样本',origin:'product'};
  const db={guides:[],patterns:[p],profiles:{A:{adapt:{'K-ONE':{test:'新步骤',expect:'新结果',feature:'VIEW'}}}}};
  const select=()=>selectCase(db,'A',{items:[{id:p.id}]},p.id);
  assert.deepEqual(select().steps,[{act:'新步骤'},{assert:'新结果'}]);
  p.origin='driver';
  assert.throws(select);
});
