// Convert the coordinator's reviewed checks only. Never copy a report, prompt or raw log.
import {lstatSync,readFileSync} from 'node:fs';
import {basename,dirname,resolve} from 'node:path';
import {artifact,fileHash,local} from './local-evidence.mjs';
import {combine} from './regression.mjs';

const requireValue=(ok,message)=>{if(!ok)throw Error(message);};
const text=s=>typeof s==='string' && !!s.trim() && [...s].length<=2000;
const identifier=s=>text(s) && /^[\p{L}\p{N}_][\p{L}\p{N}_ .@-]{0,95}$/u.test(s)
  && !/[ .]$/.test(s) && !/^(?:con|nul|prn|aux|com\d|lpt\d)(?:\..*)?$/i.test(s);

export async function reviewChecks(dir,packet,run){
  const {project,build,runId}=packet;
  requireValue(packet.reviewed===true && text(project) && text(build) && text(runId) &&
    Array.isArray(packet.checks) && packet.checks.length,'Supply reviewed checks, project, build and runId');
  if(run!==undefined)requireValue(run?.schema===1 && run.id===runId && run.build===build && run.project===project &&
    Array.isArray(run.rows),'Run identity mismatch');
  const checks=[],seen=new Set();
  for(const x of packet.checks){
    const {id,status,expect,actual,frameId}=x;
    requireValue(identifier(id) && !seen.has(id) && (frameId===undefined||identifier(frameId)) &&
      ['pass','fail','flaky','blocked','untested','pending'].includes(status),'Invalid or duplicate check');
    seen.add(id);
    const proof=['pass','fail'].includes(status);
    if(run!==undefined){
      if(status==='pass')requireValue(run.artifacts?.ok!==false && !run.artifacts?.after?.length &&
        !run.drift?.length,'Changed build or artifacts');
      const rows=run.rows.filter(row=>row.id===id);
      const [row]=rows;
      requireValue(rows.length===1 && row.status===status && Array.isArray(row.attempts) &&
        combine(id,row.attempts).status===status &&
        (!proof||(row.selected!==false && row.attempts.some(a=>a.status===status && a.evidence===x.evidence))),
        'Check does not match regression attempts');
    }
    const item={source:'ui-qa',project,build,runId,caseId:id,frameId,title:x.title??id,
      status:status==='flaky'?'pending':status,detail:x.detail??status};
    requireValue(text(item.title)&&text(item.detail),'Invalid title or detail');
    if(proof){
      requireValue(text(expect)&&text(actual)&&[undefined,'ai','retest'].includes(x.source),
        'Require a verified business observation');
      const file=artifact(dir,x.evidence);
      requireValue(/\.(txt|log|md|csv|jsonl?|png|jpeg|jpg|webp)$/i.test(file)
        && lstatSync(file).size<=16*1024*1024,'Unsupported evidence');
      const sha256=await fileHash(file);
      requireValue(x.sha256===undefined || x.sha256===sha256,'Evidence changed');
      Object.assign(item,{expected:expect,actual,evidence:x.evidence.replaceAll('\\','/'),sha256});
    }
    checks.push(item);
  }
  return {checks};
}

if(import.meta.main){
  try{
    const [input,regression,...extra]=process.argv.slice(2);
    requireValue(input&&!extra.length,'Usage: node scripts/export-review.mjs checks.json [run.json]');
    const dir=local(dirname(resolve(input)),true);
    const read=path=>JSON.parse(readFileSync(artifact(dir,basename(path)),'utf8').replace(/^\uFEFF/,''));
    requireValue(!regression||dirname(resolve(regression))===dir,'Keep both files in the same directory');
    console.log(JSON.stringify(await reviewChecks(dir,read(input),regression?read(regression):undefined),null,2));
  }catch(e){
    console.error(e.code??(e instanceof SyntaxError?'Invalid JSON':e.message));
    process.exitCode=1;
  }
}
