// Reviewed data only. A case cannot specify code, model settings, paths, or an endpoint.
import {createHash} from 'node:crypto';

function check(condition) {
  if (!condition) throw Error('Invalid QA case. Check fields, review, privacy, steps and final assertion.');
}

const fields = 'title context steps capture pattern'.split(' ');
export const credentialFields=['password','cookie','token','secret','authorization','api[_-]?key','密码','令牌'];
const assignment = new RegExp('(?:'+credentialFields.join('|')+')\\s*[:=：]','i');
const unsafe = /[\p{Cc}\p{Cf}\u2028\u2029<>]|https?:|[a-z]:[\\/]|\\\\|\/(?:users|home|tmp)\/|\$\{|[\w.+-]+@[\w.-]+\.|bearer\s|github_pat_|gh[pours]_[\w-]{20,}|sk-[\w-]{12,}|-----BEGIN /iu;
const safe = value => typeof value === 'string' && !!value.trim() && value.length <= 350 && !unsafe.test(value) && !assignment.test(value);
const hasOnly = (object, keys) => object && typeof object === 'object' && !Array.isArray(object)
  && Object.keys(object).every(key => keys.includes(key));

export function validateCase(input) {
  check(hasOnly(input, fields) && [input.title,input.context,input.capture].every(safe));
  check(input.pattern === null || (typeof input.pattern === 'string' && /^K-[A-Z0-9-]{3,60}$/.test(input.pattern)));
  check(Array.isArray(input.steps) && input.steps.length > 0 && input.steps.length <= 32);
  for (const step of input.steps) {
    check(hasOnly(step,['act','tap','waitFor','assert']) && Object.keys(step).length === 1 && safe(Object.values(step)[0]));
  }
  check(Object.hasOwn(input.steps.at(-1),'assert'));
  return Object.fromEntries(fields.map(field => [field,input[field]]));
}

export function caseRecord(project, input) {
  check(typeof project === 'string' && /^[0-9a-f]{64}$/.test(project));
  const data = {schema:1,project,...validateCase(input)};
  const id = 'Q-' + createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0,24);
  return {id,...data};
}

export function verifyRecord(name, record) {
  const {schema,project,id,...data} = record;
  check(schema === 1 && id === caseRecord(project,data).id && name === id + '.json');
  return record;
}

export function selectCase(db, project, plan, id) {
  const saved = db.guides.find(g => g.id === id && g.project === project);
  if (saved && (!saved.pattern || plan.items.some(h => h.id === saved.pattern))) {
    const {schema,project:owner,id:key,...data} = saved;
    return validateCase(data);
  }
  const match = plan.items.find(h => h.id === id);
  const p = db.patterns.find(p => p.id === id);
  if (!match || !p || p.origin !== 'product') throw Error('Select a reviewed UI case from this project plan');
  const adapted = db.profiles[project]?.adapt?.[id];
  return validateCase({
    pattern:id, title:p.title, context:adapted ? '本项目适用功能 ' + adapted.feature : p.scope,
    steps:[{act:adapted?.test ?? match.test ?? p.test},{assert:adapted?.expect ?? match.expect ?? p.expect}],
    capture:'记录实际步骤、关键画面和结果回读，关联已审核场景 ' + id + '。'
  });
}

// JSON strings safely quote YAML scalars, including colon, quotes and hash.
export function toYaml(input) {
  const c = validateCase(input);
  const lines = ['cases:', '  - name: ' + JSON.stringify(c.title), '    steps:'];
  for (const step of c.steps) {
    const [[op,text]] = Object.entries(step);
    const prompt = op === 'act' ? c.context + '\n' + text : text;
    lines.push('      - ' + op + ': ' + JSON.stringify(prompt));
  }
  return lines.join('\n');
}
