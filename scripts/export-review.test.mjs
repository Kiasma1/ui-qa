import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,writeFileSync,linkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reviewChecks} from './export-review.mjs';

const row={id:'SAVE',expect:'two',actual:'one',status:'fail',evidence:'proof.txt',frameId:'s0'};
const packet={project:'Notes',build:'v2',runId:'r2',reviewed:true,checks:[row],private:'private log'};
const run={schema:1,id:'r2',project:'Notes',build:'v2',rows:[{id:'SAVE',status:'fail',
  attempts:[{status:'fail',evidence:'proof.txt',reason:'one'}]}]};
function sample(t){
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'proof.txt'),'private log');
  return dir;
}

test('review binds original bytes and run identity without copying the log or private keys',async t=>{
  const dir=sample(t);
  const {checks}=await reviewChecks(dir,packet,run);
  assert.equal(checks[0].sha256,createHash('sha256').update('private log').digest('hex'));
  assert.equal(checks[0].caseId,'SAVE');
  assert.equal(checks[0].runId,'r2');
  assert.equal(checks[0].frameId,'s0');
  assert.doesNotMatch(JSON.stringify(checks),/private/);
  await assert.rejects(reviewChecks(dir,packet,null));
  for(const patch of [{id:'r1'},{project:'Other'},{build:'v1'},{rows:[]},
    {rows:[{...run.rows[0],selected:false}]},
    {rows:[{...run.rows[0],attempts:[{...run.rows[0].attempts[0],status:'pass'}]}]}])
    await assert.rejects(reviewChecks(dir,packet,{...run,...patch}));
  for(const patch of [{reviewed:false},{checks:[row,row]},{checks:[{...row,status:'pass'}]}])
    await assert.rejects(reviewChecks(dir,{...packet,...patch},run));
});
test('no automatic promotion of model observations, sign-off or invalid evidence',async t=>{
  const dir=sample(t);
  const send=patch=>reviewChecks(dir,{...packet,checks:[{...row,...patch}]});
  for(const patch of [{status:'observed'},{status:'mismatch'},{source:'confirmed'},{actual:''},
    {id:'../a'},{evidence:'../proof.txt'},{evidence:'missing.txt'},{sha256:'changed'}])
    await assert.rejects(send(patch));
  for(const status of ['untested','blocked','pending','flaky'])
    assert.equal((await send({status})).checks[0].status,status==='flaky'?'pending':status);
  linkSync(join(dir,'proof.txt'),join(dir,'copy.txt'));
  await assert.rejects(send({}));
});
