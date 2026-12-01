// Copyright 2026 LagunaForge
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// The mutation check, checked. mutate-gate.mjs is pointed at scratch gates
// whose unlocked refusals are planted, so each result below is known in
// advance: a refusal no case trips is reported, a locked one is not, a
// recorded survivor passes, a stale record fails, a record of the wrong kind
// fails, and a run that cannot be trusted ends "could not judge", never
// "clean".
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const TOOL = join(here, 'mutate-gate.mjs');
const root = mkdtempSync(join(tmpdir(), 'seatrial-mutate-'));
let count = 0;
const ok = (name) => { count++; if (process.env.VERBOSE) console.log(`✔  ${name}`); };

// ---- a scratch gate: three checks, one of them shadowed by another ------------
const GATE = `import { readFileSync } from 'node:fs';
import { checkObservations } from './observation.mjs';
const failures = [];
const fail = (m) => failures.push(m);
const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
function checkName(x) {
  if (typeof x.name !== 'string') fail('name: missing');
}
function checkSize(x) {
  // fail('written in a comment') is not a refusal
  if (x.size > 10) fail('size: too large');
  if (x.size < 0) fail('size: negative');
}
function checkShadow(x) {
  if (x.size > 100) fail('shadow: far too large');
}
checkName(input);
checkSize(input);
checkShadow(input);
try { checkObservations(input); } catch (e) { fail(\`observations: \${e.message}\`); }
if (failures.length) { console.log('HARD FAILURE(S)\\n' + failures.join('\\n')); process.exit(1); }
process.exit(0);
`;
const OBSERVATION = `export function checkObservations(x) {
  if (x.obs === 'bad') throw Error('obs: bad');
  return null;
}
`;
const SUITE = (cases, extra = '') => `import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const cases = ${JSON.stringify(cases)};
let passed = 0, failed = 0;
const dir = mkdtempSync(join(tmpdir(), 'scratch-'));
${extra}
for (const c of cases) {
  writeFileSync(join(dir, 'in.json'), JSON.stringify(c.input));
  const res = spawnSync(process.execPath, [join(here, 'audit-check.mjs'), join(dir, 'in.json')], { encoding: 'utf8' });
  const good = (res.status === 0 ? 'pass' : 'fail') === c.expect && (!c.failureIncludes || res.stdout.includes(c.failureIncludes));
  if (good) { passed++; console.log('✔  ' + c.name); } else { failed++; console.log('✖  ' + c.name); }
}
console.log(passed + ' passed, ' + failed + ' failed, ' + cases.length + ' total');
process.exit(failed ? 1 : 0);
`;
const OBSERVATION_SUITE = `import assert from 'node:assert/strict';
import { checkObservations } from './observation.mjs';
assert.throws(() => checkObservations({ obs: 'bad' }), /obs: bad/);
assert.equal(checkObservations({ obs: 'good' }), null);
console.log('2 observation checks passed');
`;
const NAME = { name: 'no name FAILS', input: { size: 1 }, expect: 'fail' };
const LARGE = { name: 'size 11 FAILS', input: { name: 'a', size: 11 }, expect: 'fail' };
const NEGATIVE = { name: 'size -1 FAILS', input: { name: 'a', size: -1 }, expect: 'fail' };
const SHADOW_EXIT = { name: 'size 101 FAILS', input: { name: 'a', size: 101 }, expect: 'fail' };
const SHADOW_TEXT = { ...SHADOW_EXIT, failureIncludes: 'shadow: far too large' };
const BAD_OBS = { name: 'bad observation FAILS', input: { name: 'a', size: 1, obs: 'bad' }, expect: 'fail' };
const FINE = { name: 'a small named thing PASSES', input: { name: 'a', size: 1 }, expect: 'pass' };
const LOCKED = [NAME, LARGE, NEGATIVE, SHADOW_TEXT, BAD_OBS, FINE];
const NEGATIVE_SITE = { file: 'audit-check.mjs', in: 'checkSize', site: "fail('size: negative');" };

let serial = 0;
function scratch(cases, { extra = '', record = null, omit = null, gate = GATE, observation = OBSERVATION } = {}) {
  const dir = join(root, `gate-${++serial}`);
  mkdirSync(dir);
  const files = { 'audit-check.mjs': gate, 'observation.mjs': observation, 'run-tests.mjs': SUITE(cases, extra),
    'test-observation.mjs': OBSERVATION_SUITE, 'test-assurance.mjs': "console.log('0 assurance integration checks passed');\n" };
  for (const [name, text] of Object.entries(files)) if (name !== omit) writeFileSync(join(dir, name), text);
  if (record) writeFileSync(join(dir, 'mutation-survivors.json'), JSON.stringify({ format: 'seatrial-mutation-survivors/1', survivors: record }));
  return dir;
}
// The tool's temporary copies go under a directory this suite owns, so it can see what is left behind.
const tmp = join(root, 'tmp'); mkdirSync(tmp);
function sweep(dir, ...args) {
  const res = spawnSync(process.execPath, [TOOL, '--scripts', dir, '--json', ...args], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } });
  let out = null;
  try { out = JSON.parse(res.stdout); } catch { /* exit 2 paths may print no result */ }
  return { status: res.status, out, text: res.stdout + res.stderr };
}
const snapshot = (dir) => readdirSync(dir).sort().map((f) => `${f}\n${readFileSync(join(dir, f), 'utf8')}`).join('\n');

try {
  // ---- every refusal locked: clean ---------------------------------------------
  {
    const dir = scratch(LOCKED);
    const before = snapshot(dir);
    const r = sweep(dir);
    assert.equal(r.status, 0, r.text); assert.equal(r.out.survivors.length, 0); ok('a gate whose every refusal is locked is clean');
    assert.equal(r.out.mutants, 10); assert.equal(r.out.units.function.mutants, 4); assert.equal(r.out.units.site.mutants, 6);
    ok('mutants are counted per unit, and a refusal written in a comment is not one');
    assert.equal(r.out.killed, 10); assert.ok(r.out.results.every((m) => m.killed_by)); ok('each killed mutant names the suite and the check that noticed');
    assert.equal(snapshot(dir), before); ok('the checked directory is not written');
    assert.deepEqual(readdirSync(tmp), []); ok('the temporary copies are removed');
    const human = spawnSync(process.execPath, [TOOL, '--scripts', dir], { encoding: 'utf8' });
    assert.equal(human.status, 0, human.stdout + human.stderr);
    assert.match(human.stdout.trim().split('\n').pop(), /^10 mutants: 10 killed, 0 survived/); ok('the last line is a count');
  }

  // ---- a planted refusal that no case reaches ----------------------------------
  const unlocked = LOCKED.filter((c) => c !== NEGATIVE);
  {
    const r = sweep(scratch(unlocked));
    assert.equal(r.status, 1, r.text);
    assert.deepEqual(r.out.survivors.map(({ file, in: fn, site }) => ({ file, in: fn, site })), [NEGATIVE_SITE]);
    assert.equal(r.out.survivors[0].recorded, false); assert.equal(r.out.survivors[0].unit, 'site'); assert.equal(r.out.survivors[0].line, 12);
    assert.deepEqual(r.out.survivors[0].tripped_by, []);
    ok('a failure site that no case trips is reported as a new survivor, with its line');
    assert.equal(r.out.units.function.survived, 0); ok('removing whole functions does not find it: checkSize is killed by its other rule');
    const human = spawnSync(process.execPath, [TOOL, '--scripts', scratch(unlocked)], { encoding: 'utf8' });
    assert.equal(human.status, 1); assert.match(human.stdout, /SURVIVOR new .*audit-check\.mjs:12 .*checkSize .*size: negative/); ok('the report names the file, line, function and site');
    const every = sweep(scratch(unlocked), '--every-suite');
    assert.equal(every.status, 1, every.text);
    assert.deepEqual(every.out.survivors.map(({ file, in: fn, site }) => ({ file, in: fn, site })), [NEGATIVE_SITE]);
    assert.ok(every.out.suite_runs > r.out.suite_runs); ok('run against every suite, with no run skipped, the same survivor is named');
    const only = sweep(scratch(unlocked), '--filter', 'checkName');
    assert.equal(only.status, 0, only.text); assert.equal(only.out.mutants, 2); ok('--filter runs the named mutants and nothing else');
    const list = spawnSync(process.execPath, [TOOL, '--scripts', scratch(unlocked), '--list'], { encoding: 'utf8' });
    assert.equal(list.status, 0, list.stdout + list.stderr); assert.match(list.stdout, /audit-check\.mjs:12\tsite\tcheckSize\tfail\('size: negative'\);/); ok('--list prints each mutant as the record must name it');
  }

  // ---- a check shadowed by another: no exit code moves --------------------------
  {
    const r = sweep(scratch(LOCKED.map((c) => (c === SHADOW_TEXT ? SHADOW_EXIT : c))));
    assert.equal(r.status, 1, r.text);
    assert.deepEqual(r.out.survivors.map((s) => `${s.unit} ${s.in} ${s.site}`).sort(), ["function checkShadow (whole function)", "site checkShadow fail('shadow: far too large');"]);
    assert.ok(r.out.survivors.every((s) => s.tripped_by.join() === 'run-tests.mjs'));
    ok('a check another check shadows survives an exit-code case, as a function and as a site');
    const none = sweep(scratch(LOCKED.filter((c) => c !== SHADOW_TEXT)));
    assert.equal(none.status, 1, none.text); assert.equal(none.out.survivors.length, 2); assert.ok(none.out.survivors.every((s) => s.tripped_by.length === 0));
    ok('a function is tripped only when a refusal inside it is');
  }
  {
    const dir = scratch(LOCKED.filter((c) => c !== BAD_OBS));
    writeFileSync(join(dir, 'test-observation.mjs'), "console.log('0 observation checks passed');\n");
    const r = sweep(dir);
    assert.equal(r.status, 1, r.text);
    assert.deepEqual(r.out.survivors.map((s) => `${s.file} ${s.unit} ${s.in} ${s.site}`).sort(), [
      'audit-check.mjs site (top level) fail(`observations: ${e.message}`); }',
      'observation.mjs function checkObservations (whole function)',
      "observation.mjs site checkObservations throw Error('obs: bad');"]);
    ok('a thrown refusal in observation.mjs and the top-level line that reports it are mutants too');
  }

  // ---- the survivor record ---------------------------------------------------------
  const recorded = [{ ...NEGATIVE_SITE, kind: 'unlocked', reason: 'No case sends a negative size. Planted for this suite.' }];
  {
    const r = sweep(scratch(unlocked, { record: recorded }));
    assert.equal(r.status, 0, r.text); assert.equal(r.out.survivors.length, 1); assert.equal(r.out.survivors[0].recorded, true); assert.equal(r.out.survivors[0].kind, 'unlocked');
    ok('a survivor recorded with a kind and a reason passes');
    const stale = sweep(scratch(LOCKED, { record: recorded }));
    assert.equal(stale.status, 1, stale.text); assert.equal(stale.out.stale.length, 1); assert.match(stale.out.stale[0].killed_by, /size -1 FAILS/);
    ok('a recorded survivor that a case now kills fails: the record cannot rot');
    const gone = sweep(scratch(unlocked, { record: [...recorded, { ...NEGATIVE_SITE, site: "fail('size: removed rule');", kind: 'unlocked', reason: 'Names a line that is not there.' }] }));
    assert.equal(gone.status, 1, gone.text); assert.equal(gone.out.unmatched.length, 1); ok('a record that names no mutant fails');
    for (const [name, entry] of [['no reason', { ...NEGATIVE_SITE, kind: 'unlocked', reason: ' ' }], ['an unknown kind', { ...NEGATIVE_SITE, kind: 'fine', reason: 'Because.' }],
      ['a duplicate', null]]) {
      const bad = sweep(scratch(unlocked, { record: entry ? [entry] : [...recorded, ...recorded] }));
      assert.equal(bad.status, 2, `${name}: ${bad.text}`); ok(`a record with ${name} is refused`);
    }
    // The kind is checked against what the suites trip, so a record cannot call an untested rule shadowed.
    const wrong = sweep(scratch(unlocked, { record: [{ ...NEGATIVE_SITE, kind: 'shadowed', reason: 'Claims another check rejects a negative size.' }] }));
    assert.equal(wrong.status, 1, wrong.text); assert.equal(wrong.out.miskinded.length, 1); ok('a survivor no case trips cannot be recorded as shadowed');
    const exitOnly = LOCKED.map((c) => (c === SHADOW_TEXT ? SHADOW_EXIT : c));
    const shadow = (kind) => ['(whole function)', "fail('shadow: far too large');"].map((site) => ({ file: 'audit-check.mjs', in: 'checkShadow', site, kind, reason: 'checkSize rejects every size above 100 first.' }));
    assert.equal(sweep(scratch(exitOnly, { record: shadow('shadowed') })).status, 0); ok('a tripped survivor recorded as shadowed passes');
    const tripped = sweep(scratch(exitOnly, { record: shadow('unreachable') }));
    assert.equal(tripped.status, 1, tripped.text); assert.equal(tripped.out.miskinded.length, 2); ok('a survivor a case trips cannot be recorded as unreachable');
    // The last lines are the ones that fail the run, so a reader slower than the tool must still receive all of them.
    const many = Array.from({ length: 4000 }, (_, i) => ({ ...NEGATIVE_SITE, site: `fail('rule ${i} that is gone');`, kind: 'unlocked', reason: 'Names a line that is not there.' }));
    const slow = spawn(process.execPath, [TOOL, '--scripts', scratch(unlocked, { record: many }), '--list'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const piped = await new Promise((done) => {
      let text = '';
      slow.stdout.setEncoding('utf8');
      setTimeout(() => slow.stdout.on('data', (d) => { text += d; }), 500);
      slow.on('close', (code) => done({ code, text }));
    });
    assert.equal(piped.code, 1); assert.equal(piped.text.split('RECORD WITHOUT A MUTANT').length - 1, 4000); ok('a long report reaches a slow pipe whole, with its exit code');
    const elsewhere = join(root, 'elsewhere.json');
    writeFileSync(elsewhere, JSON.stringify({ format: 'seatrial-mutation-survivors/1', survivors: recorded }));
    assert.equal(sweep(scratch(unlocked), '--survivors', elsewhere).status, 0); ok('the record can be read from a named file');
  }

  // ---- could not judge is never clean ----------------------------------------------
  {
    const broken = sweep(scratch([...LOCKED, { name: 'a case the unchanged gate fails', input: { name: 'a', size: 1 }, expect: 'fail' }]));
    assert.equal(broken.status, 2, broken.text); assert.match(broken.text, /unchanged copy/); assert.equal(broken.out, null);
    ok('suites that fail on the unchanged copy end in exit 2 with no result');
    // A suite that passes a set number of times in one copy and fails from then on: every later run would look like a kill.
    const passes = (n) => `const tally = join(here, 'runs'); const runs = (existsSync(tally) ? Number(readFileSync(tally, 'utf8')) : 0) + 1; writeFileSync(tally, String(runs));
if (runs > ${n}) { console.log('✖  run ' + runs + ' in the same copy'); process.exit(1); }`;
    const once = sweep(scratch(LOCKED, { extra: passes(1) }), '--jobs', '1');
    assert.equal(once.status, 2, once.text); assert.match(once.text, /second run in an unchanged copy/); assert.equal(once.out, null);
    ok('a suite that passes once in a copy and then fails is not mistaken for a kill');
    const twice = sweep(scratch(LOCKED, { extra: passes(2) }), '--jobs', '1');
    assert.equal(twice.status, 2, twice.text); assert.match(twice.text, /unchanged copy after the sweep/); assert.equal(twice.out, null);
    ok('a suite that starts failing during the sweep is caught by the control run after it');
    // A mutant that cannot be loaded, or that never returns, is not a kill.
    const spread = sweep(scratch(LOCKED, { gate: GATE.replace("fail('size: negative')", "fail(...['size: negative'])") }));
    assert.equal(spread.status, 2, spread.text); assert.match(spread.text, /does not parse/); ok('a mutant that does not parse ends the run; a syntax error is not a kill');
    const spin = { name: 'a spinning observation FAILS', input: { name: 'a', size: 1, obs: 'spin' }, expect: 'fail' };
    const spinning = OBSERVATION.replace("  return null;", "  while (x.obs === 'spin') { throw Error('obs: spin'); }\n  return null;");
    const hung = sweep(scratch([...LOCKED, spin], { observation: spinning }), '--jobs', '1');
    assert.equal(hung.status, 2, hung.text); assert.match(hung.text, /ran more than \d+ times as long as the slowest control run/); ok('a mutant under which a suite never returns ends the run');
    const left = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' });
    if (!left.error && left.status === 0) { assert.ok(!left.stdout.includes(tmp), left.stdout.split('\n').filter((l) => l.includes(tmp)).join('\n')); ok('the gate a stopped suite was waiting on is stopped with it'); }
    const missing = sweep(scratch(LOCKED, { omit: 'observation.mjs' }));
    assert.equal(missing.status, 2, missing.text); ok('a directory without the gate files is refused');
    const none = scratch(LOCKED);
    writeFileSync(join(none, 'observation.mjs'), 'export const checkObservations = () => null;\n');
    writeFileSync(join(none, 'test-observation.mjs'), "console.log('0 observation checks passed');\n");
    const empty = sweep(none);
    assert.equal(empty.status, 2, empty.text); assert.match(empty.text, /no mutants/); ok('a gate file in which no refusal is found is refused, not passed');
    assert.equal(spawnSync(process.execPath, [TOOL, '--no-such-option'], { encoding: 'utf8' }).status, 2); ok('an unknown option is refused');
    assert.equal(sweep(scratch(LOCKED), '--jobs', '0').status, 2); assert.equal(sweep(scratch(LOCKED), '--filter', 'no such mutant').status, 2); ok('a job count below one and a filter that matches nothing are refused');
  }
  assert.deepEqual(readdirSync(tmp), []); ok('no run left a temporary copy behind');
  console.log(`${count} mutation-check self-checks passed`);
} finally { rmSync(root, { recursive: true, force: true }); }
