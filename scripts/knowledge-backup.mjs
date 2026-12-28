// The caller supplies a validated immutable snapshot. Project paths and commands
// never choose the destination, executable or files included in a commit.
import {credentialFields,verifyRecord} from './casebook.mjs';
import child from 'node:child_process';
import {homedir} from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import fs,{writeFileSync} from 'node:fs';
import {join,isAbsolute,parse} from 'node:path';

const query='query($owner:String!,$name:String!){repository(owner:$owner,name:$name){id nameWithOwner isPrivate visibility isArchived viewerPermission ref(qualifiedName:"refs/heads/main"){id target{... on Commit{oid tree{entries{name type oid object{... on Tree{entries{name oid type}}}}}}}} object(expression:"main:LATEST"){... on Blob{text}}}}';
const mutation='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}';
const sha=/^[0-9a-f]{64}$/;
const commit=/^[0-9a-f]{40}$/;
const archival=/^archive\/[0-9a-f]{64}\.json$/;
const allowed=/^(?:schemas\/(?:taxonomy|pattern\.schema|profiles)|patterns\/(?:history|C-[a-f0-9]{24})|candidates\/C-[a-f0-9]{24}|usage\/[a-f0-9]{64}|evidence\/(?:history|Q-[a-f0-9]{24})|fixtures\/scenarios)\.json$/;
const format=data=>JSON.stringify(data,null,2)+'\n';
const blob=body=>createHash('sha1').update('blob '+Buffer.byteLength(body)+'\0').update(body).digest('hex');
const requireSafe=(ok,code='unsafe-data')=>{if(!ok)throw Error(code);};

function fields(record,names){
  const keys=names.split(' ');
  requireSafe(record && !Array.isArray(record) && typeof record==='object' && Object.keys(record).every(k=>keys.includes(k)));
}
const unsafePayload=new RegExp(String.raw`(?:https?:\/\/|[a-z]:[\\/]|\\\\\\\\|\/(?:users|home|tmp)\/|[\w.+-]+@[\w.-]+\.|bearer\s+\S|(?:${credentialFields.join('|')})[" ]*\s*[:=]\s*["a-z0-9]|github_pat_|gh[pours]_[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY)`,'i');
function validate(name,data){
  requireSafe(allowed.test(name));
  const body=JSON.stringify(data).replace('https://json-schema.org/draft/2020-12/schema','');
  requireSafe(!unsafePayload.test(body));
  if(name.startsWith('usage/')){
    fields(data,'schema key project build stable stale hits attempted foreignAttempted candidates receipt');
    requireSafe(data.schema===1 && typeof data.stable==='boolean' && [true,false,undefined].includes(data.stale));
    for(const c of data.candidates){
      fields(c,'id signal related');
      requireSafe(['unverified','flaky','review-recurrence','triage','independent'].includes(c.signal) &&
        Array.isArray(c.related) && c.related.every(id=>/^K-[A-Z0-9-]{3,60}$/.test(id)));
    }
  } else if(name.startsWith('candidates/')){
    fields(data,data.assets?'id project level signal priority ref assets title':'id project ref oracle level priority');
    if(data.assets)requireSafe(['visual-review','environment-review'].includes(data.signal));
  } else if(name.startsWith('patterns/C-')){
    fields(data,'candidate action target key pattern evidence');
    if(data.pattern)fields(data.pattern,'id category tags origin priority level title test expect scope sources');
    if(data.evidence)fields(data.evidence,'project ref cases verifiedCases assets level');
  } else if(name==='patterns/history.json'){
    for(const pattern of data)fields(pattern,'id category tags origin priority level title test expect scope sources');
  } else if(name.startsWith('evidence/Q-')){
    try {verifyRecord(name.slice('evidence/'.length),data);} catch {throw Error('unsafe-data');}
  } else if(name==='evidence/history.json'){
    for(const entry of Object.values(data))fields(entry,'project ref cases verifiedCases assets level');
  } else if(name==='schemas/profiles.json'){
    for(const profile of Object.values(data)){
      fields(profile,'tags exclude adapt');
      for(const record of Object.values(profile.adapt??{})){
        fields(record,'feature test expect binding');
        if(record.binding)fields(record.binding,'caseId testName');
      }
    }
  } else if(name==='fixtures/scenarios.json'){
    fields(data,'schema samples');
    for(const sample of data.samples)fields(sample,'tags expected input counts disk order shown');
  } else if(name==='schemas/taxonomy.json')fields(data,'schema categories signals');
  else if(name==='schemas/pattern.schema.json')fields(data,'$schema type required additionalProperties properties');
}

// Restart from the remote read, never by replaying a write on its own.
const temporary=()=>Object.assign(Error('github-unavailable'),{transient:true});
function responseBody(result){
  if(result.status!==0){
    const msg=String(result.stderr??'');
    const http=msg.match(/\bHTTP(?:\/[\d.]+)?\s+(\d{3})\b/i)?.[1];
    const code=result.error?.code;
    const interrupted=/\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|EOF|timed? out|timeout|connection (?:reset|refused|aborted)|network is unreachable|no such host|context deadline exceeded|forcibly closed by the remote host|connection attempt failed|temporary failure in name resolution|error connecting to api\.github\.com)\b/i;
    const retryable=http ? ['408','500','502','503','504'].includes(http)
      : interrupted.test(code??'') || interrupted.test(msg);
    if(retryable && !/authentication|bad credentials|not logged in|permission denied|certificate|rate limit/i.test(msg))throw temporary();
    throw Error('github-unavailable');
  }
  let body;
  try { body=JSON.parse(result.stdout); }
  catch {
    if(!result.stdout?.trim()||!/[}\]]$/.test(result.stdout.trim()))throw temporary();
    throw Error('github-unavailable');
  }
  if(body?.errors?.length && body.errors.every(e=>['INTERNAL','SERVICE_UNAVAILABLE','TIMEOUT'].includes(e.type)))throw temporary();
  return body;
}
export function retryGitHub(operation){
  for(let retries=0;;retries++){
    try{
      const result=operation(retries);
      return retries?{...result,retries}:result;
    }catch(error){
      if(!error.transient||retries===3)throw Object.assign(error,{retries});
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000*2**retries);
    }
  }
}

function graphql(query,variables){
  const base=process.env.ProgramFiles||join(parse(homedir()).root,'Program Files');
  requireSafe(isAbsolute(base)&&!/^[\\/]{2}/.test(base),'github-unavailable');
  const r=child.spawnSync(join(base,'GitHub CLI','gh.exe'),
    ['api','--hostname','github.com','graphql','--input','-'],{
      cwd:homedir(),encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:16*1024*1024,
      env:{...process.env,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_DEBUG:''},
      input:JSON.stringify({query,variables})
    });
  // Never echo CLI diagnostics, credentials or the request into a project report.
  const response=responseBody(r);
  requireSafe(!response.errors && response.data,'github-unavailable');
  return response.data;
}
function remote(config,call){
  const [owner,name]=config.repository.split('/');
  const {repository:r}=call(query,{owner,name});
  requireSafe(r && r.id===config.repositoryId && r.nameWithOwner===config.repository &&
    r.isPrivate===true && r.visibility==='PRIVATE' && r.isArchived===false &&
    ['WRITE','MAINTAIN','ADMIN'].includes(r.viewerPermission),'repository-blocked');
  const head=r.ref?.target, latest=r.object?.text?.trim();
  requireSafe(r.ref?.id && commit.test(head?.oid) && sha.test(latest),'remote-conflict');
  const files=new Map();
  for(const item of head.tree.entries){
    if(item.type==='blob')files.set(item.name,item.oid);
    if(item.type==='tree')for(const f of item.object.entries){
      requireSafe(f.type==='blob','remote-conflict');
      files.set(item.name+'/'+f.name,f.oid);
    }
  }
  requireSafe(files.get('LATEST')===blob(latest+'\n'),'remote-conflict');
  return {head:head.oid,ref:r.ref.id,latest,files};
}
function dataFiles(snapshot){
  const files=new Map();
  for(const [name,data] of snapshot.content){
    validate(name,data);
    files.set(name,format(data));
  }
  files.set('archive/'+snapshot.receipt+'.json',format(snapshot));
  files.set('LATEST',snapshot.receipt+'\n');
  return files;
}
function matches(remote,files){
  return [...files].every(([name,body])=>remote.files.get(name)===blob(body));
}

// Compare against the exact previous snapshot before writing. Never replace a
// divergent remote event, delete a remote file or force a branch update.
export function reconcile(config,snapshot,previous,call=graphql){
  const files=dataFiles(snapshot);
  let state=remote(config,call);
  if(state.latest===snapshot.receipt){
    requireSafe(matches(state,files),'remote-conflict');
    return {status:'unchanged',commit:state.head};
  }
  const prior=previous(state.latest);
  requireSafe(prior?.receipt===state.latest,'remote-conflict');
  const before=dataFiles(prior);
  requireSafe(matches(state,before),'remote-conflict');
  for(const [path,oid] of state.files){
    if(archival.test(path)||!path.includes('/'))continue;
    requireSafe(before.has(path) && files.has(path),'remote-conflict');
    if(/^(usage|candidates)\/|^patterns\/C-|^evidence\/Q-/.test(path))requireSafe(blob(files.get(path))===oid,'remote-conflict');
  }
  const additions=[];
  for(const [path,body] of files)if(state.files.get(path)!==blob(body)){
    requireSafe(!archival.test(path)||!state.files.has(path),'remote-conflict');
    additions.push({path,contents:Buffer.from(body).toString('base64')});
  }
  const input={branch:{id:state.ref},expectedHeadOid:state.head,
    message:{headline:'Back up QA knowledge '+snapshot.receipt.slice(0,12)},fileChanges:{additions}};
  const id=call(mutation,{input}).createCommitOnBranch?.commit?.oid;
  requireSafe(commit.test(id),'github-unavailable');
  state=remote(config,call);
  requireSafe(state.head===id && matches(state,files),'verify-failed');
  return {status:'synced',commit:id,files:additions.length};
}

export function saveState(path,data){
  const tmp=join(homedir(),'.background-qa',randomUUID()+'.tmp');
  writeFileSync(tmp,format(data),{flag:'wx',mode:0o600});
  // Windows readers can briefly deny replacement. Retry only the atomic rename,
  // leaving the last complete settings file in place on a persistent error.
  for(let attempt=0;;attempt++){
    try {fs.renameSync(tmp,path);return;}
    catch(error){
      if(attempt===5||!['EPERM','EBUSY','EACCES'].includes(error.code)){
        try{fs.unlinkSync(tmp);}catch{/* retain the original error */}
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25*2**attempt);
    }
  }
}
