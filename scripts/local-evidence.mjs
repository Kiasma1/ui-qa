// Only accept nonempty regular files inside the approved local directory.
import {createHash} from 'node:crypto';
import {createReadStream,lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';

const check=(ok,why)=>{if(!ok)throw Error(why);};
const valid=x=>typeof x==='string' && !!x.trim();
export function local(file,folder=false){
  check(isAbsolute(file) && !/^[\\/]{2}/.test(file),'Absolute local path required');
  const path=resolve(file);
  const s=lstatSync(path);
  check(!s.isSymbolicLink() && (folder?s.isDirectory():s.isFile()),'Unexpected file type');
  const real=realpathSync.native(path);
  check(process.platform==='win32'?real.toLowerCase()===path.toLowerCase():real===path,'Redirected path refused');
  return real;
}
export function artifact(dir,relative){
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
export async function fileHash(path){
  const h=createHash('sha256');
  for await (const part of createReadStream(path)) h.update(part);
  return h.digest('hex');
}
