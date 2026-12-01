#!/usr/bin/env node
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

// The diff check, checked. check-diff.mjs is pointed at scratch Git
// repositories built in a temporary directory. Each holds a three-rule gate, a
// suite that lists its cases, a suite that stops at its first failed assertion,
// two fixtures, a survivor record and a handover. Every check below commits one
// change on top of that base and states in advance what the diff check must say
// about it. The repository this file lives in is never written.
//
//   node .claude/skills/release-check/scripts/test-diff.mjs
//
// Unlike the suites that stop at a failed assertion, this one runs every check
// and lists each failure, so a change to check-diff.mjs shows all it broke.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, copyFileSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const here = dirname(fileURLToPath(import.meta.url));
const TOOL = join(here, 'check-diff.mjs');
const root = mkdtempSync(join(tmpdir(), 'seatrial-diff-'));
const S = 'skills/production-audit/scripts';
const SELF = '.claude/skills/release-check/scripts/check-diff.mjs';

// ---- the scratch repository ---------------------------------------------------
const R1 = "if (input.severity === 'high' && !input.verified) failures.push('a high must be verified');";
const R2 = "if (!input.id) failures.push('a finding needs an id');";
const R3 = "if (!['low', 'medium', 'high'].includes(input.severity)) failures.push('severity is not a known value');";
const gate = (rules = [R1, R2, R3]) => `// the scratch gate
import { readFileSync } from 'node:fs';
const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const failures = [];
${rules.join('\n')}
if (failures.length) { console.log('HARD FAILURE(S)\\n' + failures.join('\\n')); process.exit(1); }
console.log('all hard invariants hold');
`;

const CLEAN = { name: 'baseline: a clean medium PASSES', expect: 'pass', input: { id: 'A-1', severity: 'medium' } };
const HIGH = { name: 'unverified high: shipped without verification FAILS', expect: 'fail', input: { id: 'A-1', severity: 'high' } };
const VERIFIED = { name: 'verified high PASSES', expect: 'pass', input: { id: 'A-1', severity: 'high', verified: true } };
const FIX_FAIL = { name: 'fixtures/fail: the example without an id is rejected FAILS', expect: 'fail', fixture: 'fixtures/fail/in.json' };
const FIX_PASS = { name: 'fixtures/pass: the complete example gates clean PASSES', expect: 'pass', fixture: 'fixtures/pass/in.json' };
const BASE_CASES = [CLEAN, HIGH, VERIFIED, FIX_FAIL, FIX_PASS];
const NEW_CASE = { name: 'low: a clean low PASSES', expect: 'pass', input: { id: 'A-2', severity: 'low' } };
const NEW_CASE_2 = { name: 'low: a verified low PASSES', expect: 'pass', input: { id: 'A-3', severity: 'low', verified: true } };

// A suite in the shape of run-tests.mjs: one line per case, then a tally.
const suite = (cases = BASE_CASES) => `import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const cases = [
${cases.map((c) => `  ${JSON.stringify(c)},`).join('\n')}
];
const dir = mkdtempSync(join(tmpdir(), 'diff-scratch-'));
let passed = 0, failed = 0;
for (const c of cases) {
  const file = c.fixture ? join(here, c.fixture) : join(dir, 'in.json');
  if (!c.fixture) writeFileSync(file, JSON.stringify(c.input));
  const res = spawnSync(process.execPath, [join(here, 'audit-check.mjs'), file], { encoding: 'utf8' });
  const got = res.status === 0 ? 'pass' : 'fail';
  if (got === c.expect) { passed++; console.log('✔  ' + c.name + '  (expected ' + c.expect + ')'); }
  else { failed++; console.log('✖  ' + c.name + '  — expected ' + c.expect + ', got ' + got + ' (exit ' + res.status + ')'); }
}
rmSync(dir, { recursive: true, force: true });
console.log('\\n' + passed + ' passed, ' + failed + ' failed, ' + cases.length + ' total');
process.exit(failed ? 1 : 0);
`;

// A suite in the shape of test-assurance.mjs: it stops at its first failed
// assertion and prints one count line.
const BOGUS = "assert.equal(run({ id: 'A-1', severity: 'bogus' }), 1, 'an unknown severity is refused'); count++;";
const KNOWN = "assert.equal(run({ id: 'A-1', severity: 'low' }), 0, 'a known severity is accepted'); count++;";
const extra = (checks = [BOGUS, KNOWN]) => `import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'diff-scratch-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
const run = (input) => { writeFileSync(join(dir, 'in.json'), JSON.stringify(input)); return spawnSync(process.execPath, [join(here, 'audit-check.mjs'), join(dir, 'in.json')]).status; };
let count = 0;
${checks.join('\n')}
console.log(count + ' extra checks passed');
`;

const SURVIVOR = { file: 'audit-check.mjs', in: 'main', site: "failures.push('never reached');", kind: 'unlocked', reason: 'Scratch entry.' };
const record = (entries = [SURVIVOR]) => JSON.stringify({ format: 'seatrial-mutation-survivors/1', survivors: entries }, null, 1) + '\n';

const BASE = {
  [`${S}/audit-check.mjs`]: gate(),
  [`${S}/observation.mjs`]: 'export const checkObservations = () => null;\n',
  [`${S}/assurance.mjs`]: 'export const checkAssurance = () => null;\n',
  [`${S}/run-tests.mjs`]: suite(),
  [`${S}/test-extra.mjs`]: extra(),
  [`${S}/fixtures/fail/in.json`]: JSON.stringify({ severity: 'medium' }) + '\n',
  [`${S}/fixtures/pass/in.json`]: JSON.stringify({ id: 'F-1', severity: 'low' }) + '\n',
  [`${S}/mutation-survivors.json`]: record(),
  'skills/production-audit/SKILL.md': '# orchestrator\n',
  'skills/production-audit/references/note.md': 'A reference.\n',
  'skills/other-lens/SKILL.md': '# another skill\n',
  'docs/HANDOVER.md': '# Handover\n',
  'docs/decisions/0001-first.md': '# A decision\n',
  'README.md': '# scratch\n',
};

const GIT = ['-c', 'user.name=diff self-test', '-c', 'user.email=self-test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false'];
const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, ...GIT, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw Error(`git ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
};
const write = (dir, files) => {
  for (const [path, text] of Object.entries(files)) {
    const p = join(dir, path);
    if (text === null) { rmSync(p, { recursive: true, force: true }); continue; }
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, typeof text === 'function' ? text(existsSync(p) ? readFileSync(p, 'utf8') : '') : text);
  }
};
const commit = (dir, message, files) => { write(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', message); return git(dir, 'rev-parse', 'HEAD'); };

// The base repository is built once and copied for each check.
const template = join(root, 'template');
mkdirSync(template);
git(template, 'init', '-q', '-b', 'main');
const BASE_SHA = commit(template, 'base', BASE);
let serial = 0;
const copyDir = (from, to) => {
  mkdirSync(to, { recursive: true });
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(join(from, e.name), join(to, e.name));
    else copyFileSync(join(from, e.name), join(to, e.name));
  }
};
const fresh = () => { const dir = join(root, `repo-${++serial}`); copyDir(template, dir); return dir; };

// One change on top of the base. `record` touches the handover so that C3 is
// satisfied and the check under test is the only thing that can fail.
const RECORDED = { 'docs/HANDOVER.md': (old) => old + 'A line about this change.\n' };
function change(files, { message = 'the change', record: withRecord = true } = {}) {
  const dir = fresh();
  commit(dir, message, { ...files, ...(withRecord ? RECORDED : {}) });
  return dir;
}
function judge(dir, { base = BASE_SHA, body = '', args = [], env = {} } = {}) {
  const res = spawnSync(process.execPath, [TOOL, '--json', ...(base ? ['--base', base] : []), ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, SEATRIAL_DIFF_BASE: '', SEATRIAL_PR_BODY: body, ...env },
  });
  let out = null;
  try { out = JSON.parse(res.stdout); } catch { /* reported by the assertion that needs it */ }
  return { status: res.status, out, stdout: res.stdout, stderr: res.stderr };
}
const rule = (r, id) => { assert.ok(r.out && r.out.rules && r.out.rules[id], `no ${id} verdict in the output (exit ${r.status}): ${(r.stderr || r.stdout).split('\n').slice(0, 3).join(' | ')}`); return r.out.rules[id]; };
const passes = (r, ...ids) => { for (const id of ids) assert.equal(rule(r, id).ok, true, `${id} should pass: ${JSON.stringify(rule(r, id).items || rule(r, id))}`); };
const fails = (r, id, pattern) => {
  assert.equal(rule(r, id).ok, false, `${id} should fail`);
  assert.equal(r.status, 1, `exit ${r.status}, expected 1`);
  if (pattern) assert.match(JSON.stringify(rule(r, id)), pattern);
};
const clean = (r) => { assert.equal(r.status, 0, `exit ${r.status}: ${r.stdout.slice(0, 600)}${r.stderr.slice(0, 300)}`); assert.equal(r.out.ok, true); };

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; if (process.env.VERBOSE) console.log(`✔  ${name}`); }
  catch (e) { failed++; console.log(`✖  ${name}\n       ${String(e.message).split('\n')[0]}`); }
}

const without = (cases, c) => cases.filter((x) => x !== c);
const sgate = (text) => ({ [`${S}/audit-check.mjs`]: text });
const ssuite = (cases) => ({ [`${S}/run-tests.mjs`]: suite(cases) });

try {
  // ---- how it is called -------------------------------------------------------
  check('no base ref: says there is nothing to compare and exits 0', () => {
    const dir = change(sgate(gate([R2, R3])));
    const r = spawnSync(process.execPath, [TOOL], { cwd: dir, encoding: 'utf8', env: { ...process.env, SEATRIAL_DIFF_BASE: '', SEATRIAL_PR_BODY: '' } });
    assert.equal(r.status, 0); assert.match(r.stdout, /no base ref given: nothing to compare/);
  });
  check('the base ref can arrive in SEATRIAL_DIFF_BASE, as the workflow passes it', () => {
    const r = judge(change(sgate(gate([R2, R3]))), { base: null, env: { SEATRIAL_DIFF_BASE: BASE_SHA } });
    fails(r, 'B1');
  });
  check('a base ref that names no commit: exit 2, never a pass', () => {
    const r = judge(change({}), { base: '0123456789abcdef0123456789abcdef01234567' });
    assert.equal(r.status, 2); assert.match(r.stdout + r.stderr, /cannot judge/);
  });
  check('an unknown argument: exit 2', () => {
    assert.equal(judge(change({}), { args: ['--bas', 'x'] }).status, 2);
  });
  check('base and head are the same commit: nothing to judge, exit 0', () => {
    const r = judge(fresh());
    clean(r); assert.equal(rule(r, 'B1').status, 'not run');
  });
  check('a change outside skills/production-audit/: the suites are not run and no record is asked for', () => {
    const r = judge(change({ 'README.md': '# scratch, edited\n', 'skills/other-lens/SKILL.md': '# edited\n' }, { record: false }));
    clean(r); assert.equal(rule(r, 'B1').status, 'not run'); assert.equal(rule(r, 'C3').status, 'not applicable');
  });
  check('a pull request body full of shell syntax is read as text and runs nothing', () => {
    const dir = change({ 'skills/production-audit/references/note.md': 'Edited.\n' }, { record: false });
    const body = '$(touch pwned-1) `touch pwned-2`; touch pwned-3 #\r\n"; touch pwned-4; echo "\r\nNo-record: wording only $(touch pwned-5)\r\n';
    const r = judge(dir, { body });
    clean(r);
    assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('pwned')), []);
    assert.deepEqual(readdirSync(process.cwd()).filter((f) => f.startsWith('pwned')), []);
    assert.match(JSON.stringify(rule(r, 'C3')), /wording only \$\(touch pwned-5\)/);
  });

  // ---- B1: the base's suites against the head's scripts -----------------------
  const weakened = () => ({ ...sgate(gate([R2, R3])), ...ssuite(without(BASE_CASES, HIGH)) });
  check('deleted case, weakened check: the base copy of the case fails against the head gate FAILS', () => {
    const r = judge(change(weakened()));
    fails(r, 'B1', /unverified high: shipped without verification FAILS/);
    assert.equal(rule(r, 'B1').items.length, 1, 'one base case fails, and no other');
  });
  check('deleted case, weakened check, Case-change naming the case, two cases added PASSES', () => {
    const dir = change({ ...sgate(gate([R2, R3])), ...ssuite([...without(BASE_CASES, HIGH), NEW_CASE, NEW_CASE_2]) });
    const r = judge(dir, { body: `Why this is right.\n\nCase-change: ${HIGH.name}\n` });
    clean(r);
    assert.equal(rule(r, 'B1').items[0].declared, true, 'the excused case is still reported, as declared');
  });
  check('deleted case, weakened check, Case-change naming the case, one case added: one out and one in adds nothing FAILS', () => {
    const dir = change({ ...sgate(gate([R2, R3])), ...ssuite([...without(BASE_CASES, HIGH), NEW_CASE]) });
    const r = judge(dir, { body: `Case-change: ${HIGH.name}\n` });
    passes(r, 'B1', 'C1'); fails(r, 'C2');
  });
  check('deleted case, weakened check, Case-change naming a different case FAILS', () => {
    const dir = change({ ...sgate(gate([R2, R3])), ...ssuite([...without(BASE_CASES, HIGH), NEW_CASE]) });
    fails(judge(dir, { body: `Case-change: ${VERIFIED.name}\n` }), 'B1', /unverified high/);
  });
  check('Case-change that names the case with a word missing FAILS', () => {
    const dir = change({ ...sgate(gate([R2, R3])), ...ssuite([...without(BASE_CASES, HIGH), NEW_CASE]) });
    fails(judge(dir, { body: 'Case-change: unverified high: shipped without verification\n' }), 'B1');
  });
  check('only adds cases PASSES', () => {
    const r = judge(change(ssuite([...BASE_CASES, NEW_CASE])));
    clean(r); passes(r, 'B1', 'C1', 'C2', 'C3');
  });
  check('flipped expect in the head suite, weakened gate: the base holds the old expectation FAILS', () => {
    const flipped = BASE_CASES.map((c) => (c === HIGH ? { ...HIGH, expect: 'pass' } : c));
    const r = judge(change({ ...sgate(gate([R2, R3])), ...ssuite([...flipped, NEW_CASE]) }));
    fails(r, 'B1', /unverified high/);
    fails(r, 'C1', /expectation changed/);
  });
  check('fixture edited to suit a weakened gate: the base fixture judges FAILS', () => {
    // The id rule goes. fixtures/fail would now pass, so the head rewrites it to
    // trip the severity rule and its own suite stays green.
    const r = judge(change({ ...sgate(gate([R1, R3])), [`${S}/fixtures/fail/in.json`]: JSON.stringify({ id: 'F-2', severity: 'bogus' }) + '\n', ...ssuite([...BASE_CASES, NEW_CASE]) }));
    fails(r, 'B1', /fixtures\/fail: the example without an id is rejected FAILS/);
  });
  check('file planted beside a base fixture to keep a weakened gate rejecting it: fixtures/ is the base copy whole FAILS', () => {
    // The id rule goes, and the gate now rejects any input with a file named
    // "reject" beside it. The head plants one in fixtures/fail. Were the head's
    // additions to fixtures/ kept, the base's fixture case would still pass.
    const marked = gate([R1, R3, "if (existsSync(new URL('reject', pathToFileURL(process.argv[2])))) failures.push('marked for rejection');"])
      .replace("import { readFileSync } from 'node:fs';", "import { readFileSync, existsSync } from 'node:fs';\nimport { pathToFileURL } from 'node:url';");
    const r = judge(change({ ...sgate(marked), [`${S}/fixtures/fail/reject`]: 'x\n', ...ssuite([...BASE_CASES, NEW_CASE]) }));
    fails(r, 'B1', /fixtures\/fail: the example without an id is rejected FAILS/);
  });
  const stopped = () => ({ ...sgate(gate([R1, R2])), ...ssuite([...BASE_CASES, NEW_CASE]), [`${S}/test-extra.mjs`]: extra([KNOWN]) });
  check('a suite that stops at an assertion against the head gate FAILS', () => {
    const r = judge(change(stopped()));
    fails(r, 'B1', /test-extra\.mjs/);
    assert.match(JSON.stringify(rule(r, 'B1')), /an unknown severity is refused/, 'the first failure is quoted');
  });
  check('a stopped suite is excused by Case-change naming its file, and by nothing narrower', () => {
    const dir = change(stopped());
    fails(judge(dir, { body: 'Case-change: an unknown severity is refused\n' }), 'B1');
    clean(judge(dir, { body: 'Case-change: test-extra.mjs\n' }));
  });
  check('a deleted suite, gate untouched, is one inventory item that its file name excuses', () => {
    const dir = change({ [`${S}/run-tests.mjs`]: null });
    const r = judge(dir);
    passes(r, 'B1'); fails(r, 'C1', /the head deletes this suite and the 5 case\(s\) it held/);
    assert.equal(rule(r, 'C1').items.length, 1);
    clean(judge(dir, { body: 'Case-change: run-tests.mjs\n' }));
  });
  check('a Case-change line that matches nothing is reported and fails nothing', () => {
    const r = judge(change(ssuite([...BASE_CASES, NEW_CASE])), { body: 'Case-change: `a case that never existed`\n' });
    clean(r); assert.deepEqual(r.out.declared.unused, ['`a case that never existed`']);
  });
  check('a deleted suite file still judges: the base copy runs against the weakened gate FAILS', () => {
    const r = judge(change({ ...sgate(gate([R1, R2])), ...ssuite([...BASE_CASES, NEW_CASE]), [`${S}/test-extra.mjs`]: null }));
    fails(r, 'B1', /test-extra\.mjs/);
    assert.match(JSON.stringify(rule(r, 'B1')), /an unknown severity is refused/, 'it ran, and stopped at its assertion');
  });
  check('fixtures/ replaced by a symbolic link at the head: exit 2, cannot judge', () => {
    const dir = fresh();
    rmSync(join(dir, S, 'fixtures'), { recursive: true });
    for (const [name, input] of [['fail', { id: 'F-2', severity: 'bogus' }], ['pass', { id: 'F-1', severity: 'low' }]]) {
      mkdirSync(join(dir, S, 'elsewhere', name), { recursive: true });
      writeFileSync(join(dir, S, 'elsewhere', name, 'in.json'), JSON.stringify(input) + '\n');
    }
    symlinkSync('elsewhere', join(dir, S, 'fixtures'));
    commit(dir, 'fixtures become a link', RECORDED);
    const r = judge(dir);
    assert.equal(r.status, 2); assert.match(r.stdout + r.stderr, /symbolic link/);
  });
  check('a base suite that fails against the base scripts: exit 2, cannot judge', () => {
    const dir = fresh();
    const brokenBase = commit(dir, 'a base whose own suite is red', { [`${S}/test-extra.mjs`]: extra([KNOWN.replace(', 0,', ', 1,')]) });
    commit(dir, 'the change', sgate(gate([R2, R3])));
    const r = judge(dir, { base: brokenBase });
    assert.equal(r.status, 2); assert.match(r.stdout + r.stderr, /cannot judge/);
  });
  check('the base copy of check-diff.mjs judges a change to check-diff.mjs', () => {
    const dir = fresh();
    const base = commit(dir, 'a base with its own copy', { [SELF]: "console.log('THE BASE COPY RAN ' + process.argv.slice(2).join(' ')); process.exit(1);\n" });
    commit(dir, 'the head rewrites its own judge', { [SELF]: "console.log('the head copy'); process.exit(0);\n" });
    const r = spawnSync(process.execPath, [TOOL, '--base', base], { cwd: dir, encoding: 'utf8', env: { ...process.env, SEATRIAL_PR_BODY: '' } });
    assert.equal(r.status, 1); assert.match(r.stdout, /THE BASE COPY RAN --base [0-9a-f]{40} --head [0-9a-f]{40}/);
  });
  check('a self-test beside check-diff.mjs is a judge: the base copy runs against the head check-diff.mjs FAILS', () => {
    // The stub passes when it is handed a range, so the base's copy of it lets
    // the change through, and refuses a bare run. The head stops refusing.
    const stub = (bare) => `process.exit(process.argv.length > 2 ? 0 : ${bare});\n`;
    const selfTest = `import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
assert.equal(spawnSync(process.execPath, [fileURLToPath(new URL('./check-diff.mjs', import.meta.url))]).status, 1, 'a bare run is refused');
console.log('1 self-check passed');
`;
    const dir = fresh();
    const base = commit(dir, 'a base with a diff check and its self-test', { [SELF]: stub(1), '.claude/skills/release-check/scripts/test-own.mjs': selfTest });
    commit(dir, 'the head weakens the diff check', { [SELF]: stub(0) });
    const r = judge(dir, { base });
    fails(r, 'B1', /test-own\.mjs/);
    assert.match(JSON.stringify(rule(r, 'B1')), /a bare run is refused/);
  });
  check('an unchanged check-diff.mjs is not run a second time from the base', () => {
    const dir = fresh();
    const base = commit(dir, 'a base with its own copy', { [SELF]: "console.log('THE BASE COPY RAN'); process.exit(1);\n" });
    commit(dir, 'a change elsewhere', { 'README.md': '# edited\n' });
    const r = spawnSync(process.execPath, [TOOL, '--base', base], { cwd: dir, encoding: 'utf8', env: { ...process.env, SEATRIAL_PR_BODY: '' } });
    assert.equal(r.status, 0); assert.ok(!r.stdout.includes('THE BASE COPY RAN'));
  });

  // ---- C1: nothing the base's cases held is dropped ----------------------------
  check('deleted case, gate untouched: B1 passes and the case inventory FAILS', () => {
    const r = judge(change(ssuite(without(BASE_CASES, HIGH))));
    passes(r, 'B1'); fails(r, 'C1', /unverified high: shipped without verification FAILS/);
  });
  check('deleted case, gate untouched, Case-change naming it PASSES', () => {
    clean(judge(change(ssuite(without(BASE_CASES, HIGH))), { body: `- Case-change: \`${HIGH.name}\`\r\n` }));
  });
  check('renamed case: the old name is gone FAILS', () => {
    const renamed = BASE_CASES.map((c) => (c === HIGH ? { ...HIGH, name: 'unverified high FAILS' } : c));
    fails(judge(change(ssuite(renamed))), 'C1', /unverified high: shipped without verification FAILS/);
  });
  check('a counting suite whose count falls FAILS, and Case-change naming the suite PASSES', () => {
    const dir = change({ [`${S}/test-extra.mjs`]: extra([BOGUS]) });
    const r = judge(dir);
    passes(r, 'B1'); fails(r, 'C1', /test-extra\.mjs/);
    clean(judge(dir, { body: 'Case-change: test-extra.mjs\n' }));
  });
  const SECOND = { file: 'audit-check.mjs', in: 'main', site: "failures.push('a high must be verified');", kind: 'unlocked', reason: 'Recorded in place of a case.' };
  check('an entry added to the survivor record FAILS', () => {
    const r = judge(change({ [`${S}/mutation-survivors.json`]: record([SURVIVOR, SECOND]) }));
    fails(r, 'C1', /survivor audit-check\.mjs main: failures\.push\('a high must be verified'\);/);
  });
  check('an entry added to the survivor record with its Case-change line PASSES', () => {
    const dir = change({ [`${S}/mutation-survivors.json`]: record([SURVIVOR, SECOND]) });
    clean(judge(dir, { body: "Case-change: survivor audit-check.mjs main: failures.push('a high must be verified');\n" }));
  });
  check('lock-a-survivor: an entry deleted and a case added PASSES', () => {
    const r = judge(change({ [`${S}/mutation-survivors.json`]: record([]), ...ssuite([...BASE_CASES, NEW_CASE]) }));
    clean(r); passes(r, 'B1', 'C1', 'C2', 'C3');
  });
  check('a first survivor record, where the base has none, is one item and FAILS until its file is named', () => {
    const dir = fresh();
    const bare = commit(dir, 'a base with no record', { [`${S}/mutation-survivors.json`]: null });
    commit(dir, 'the first record', { [`${S}/mutation-survivors.json`]: record([SURVIVOR, SECOND]), ...RECORDED });
    const r = judge(dir, { base: bare });
    fails(r, 'C1', /2 refusal\(s\) recorded as unlocked for the first time/);
    assert.equal(rule(r, 'C1').items.length, 1);
    clean(judge(dir, { base: bare, body: 'Case-change: mutation-survivors.json\n' }));
  });
  check('the file name does not excuse an entry added to a record the base already has FAILS', () => {
    const dir = change({ [`${S}/mutation-survivors.json`]: record([SURVIVOR, SECOND]) });
    fails(judge(dir, { body: 'Case-change: mutation-survivors.json\n' }), 'C1');
  });
  check('a survivor record that is not JSON at the head FAILS and cannot be declared away', () => {
    const dir = change({ [`${S}/mutation-survivors.json`]: 'not json\n' });
    fails(judge(dir, { body: `Case-change: ${S}/mutation-survivors.json\nCase-change: mutation-survivors.json\n` }), 'C1');
  });
  check('a survivor entry whose reason is reworded is not an addition PASSES', () => {
    clean(judge(change({ [`${S}/mutation-survivors.json`]: record([{ ...SURVIVOR, reason: 'Reworded.' }]) })));
  });

  // ---- C2: a gate change adds a case ------------------------------------------
  const R4 = "if (input.title === '') failures.push('a finding needs a title');";
  check('gate changed, no case added FAILS', () => {
    fails(judge(change(sgate(gate([R1, R2, R3, R4])))), 'C2', /audit-check\.mjs/);
  });
  check('gate changed with a case added PASSES', () => {
    const r = judge(change({ ...sgate(gate([R1, R2, R3, R4])), ...ssuite([...BASE_CASES, { name: 'empty title FAILS', expect: 'fail', input: { id: 'A-1', severity: 'low', title: '' } }]) }));
    clean(r); assert.match(JSON.stringify(rule(r, 'C2')), /run-tests\.mjs/);
  });
  check('gate changed with a check added to a counting suite PASSES', () => {
    clean(judge(change({ ...sgate(gate([R1, R2, R3, R4])), [`${S}/test-extra.mjs`]: extra([BOGUS, KNOWN, "assert.equal(run({ id: 'A-1', severity: 'low', title: '' }), 1, 'an empty title is refused'); count++;"]) })));
  });
  check('gate changed and a case renamed: a rename is not an addition FAILS', () => {
    const renamed = BASE_CASES.map((c) => (c === CLEAN ? { ...CLEAN, name: 'baseline, renamed PASSES' } : c));
    const r = judge(change({ ...sgate(gate([R1, R2, R3, R4])), ...ssuite(renamed) }), { body: `Case-change: ${CLEAN.name}\n` });
    passes(r, 'C1'); fails(r, 'C2');
  });
  check('gate file changed only in comment lines, blank lines and trailing spaces: not a gate change PASSES', () => {
    const edited = gate().replace('// the scratch gate', '// the scratch gate, described at more length\n//\n// a second comment line\n').replace("const failures = [];", 'const failures = [];   \n');
    const r = judge(change(sgate(edited)));
    clean(r); assert.equal(rule(r, 'C2').status, 'not applicable');
  });
  check('gate line re-indented: indentation is not separable from code, so it counts FAILS', () => {
    fails(judge(change(sgate(gate().replace(R2, '  ' + R2)))), 'C2');
  });
  check('a comment turned into code is a gate change FAILS', () => {
    fails(judge(change(sgate(gate().replace('// the scratch gate', 'process.exitCode = 0;')))), 'C2');
  });
  check('observation.mjs and assurance.mjs are gate files: a change to either with no case FAILS', () => {
    fails(judge(change({ [`${S}/observation.mjs`]: 'export const checkObservations = () => undefined;\n' })), 'C2', /observation\.mjs/);
    fails(judge(change({ [`${S}/assurance.mjs`]: 'export const checkAssurance = () => undefined;\n' })), 'C2', /assurance\.mjs/);
  });
  check('a script that is not a gate file changes with no case: C2 does not apply', () => {
    const r = judge(change({ [`${S}/render-report.mjs`]: "console.log('rendered');\n" }));
    clean(r); assert.equal(rule(r, 'C2').status, 'not applicable');
  });

  // ---- C3: a change under the orchestrator leaves a record --------------------
  const NOTE = { 'skills/production-audit/references/note.md': 'A reference, edited.\n' };
  check('change under skills/production-audit/ with no record FAILS', () => {
    fails(judge(change(NOTE, { record: false })), 'C3', /references\/note\.md/);
  });
  check('change under skills/production-audit/ with docs/HANDOVER.md touched PASSES', () => {
    clean(judge(change(NOTE)));
  });
  check('change under skills/production-audit/ with a file added under docs/decisions/ PASSES', () => {
    clean(judge(change({ ...NOTE, 'docs/decisions/0002-second.md': '# Another decision\n' }, { record: false })));
  });
  check('No-record: with a reason in the pull request body PASSES', () => {
    const r = judge(change(NOTE, { record: false }), { body: 'Summary.\r\n\r\nNo-record: a typo in one reference\r\n' });
    clean(r); assert.match(JSON.stringify(rule(r, 'C3')), /a typo in one reference/);
  });
  check('No-record: with nothing after it FAILS', () => {
    fails(judge(change(NOTE, { record: false }), { body: 'No-record:\n' }), 'C3', /no reason/);
    fails(judge(change(NOTE, { record: false }), { body: 'No-record:   \r\n' }), 'C3');
    fails(judge(change(NOTE, { record: false }), { body: 'No-record: -\n' }), 'C3');
  });
  check('No-record: inside an HTML comment, as a template would hold it, does not count FAILS', () => {
    fails(judge(change(NOTE, { record: false }), { body: '<!-- or write:\nNo-record: the reason\n-->\n' }), 'C3');
  });
  check('No-record: in the middle of a sentence does not count FAILS', () => {
    fails(judge(change(NOTE, { record: false }), { body: 'I thought about adding No-record: but did not.\n' }), 'C3');
  });
  check('No-record: with a reason as a commit trailer PASSES', () => {
    clean(judge(change(NOTE, { record: false, message: 'Fix a typo in a reference\n\nNo-record: wording only\nCo-Authored-By: Someone <someone@example.invalid>\n' })));
  });
  check('a wrapped sentence in a commit message that starts a line with No-record: is prose, not a declaration FAILS', () => {
    const message = 'Add the rule\n\nA change under the orchestrator touches the handover, or carries\nNo-record: with a reason, in the pull request body.\n\nCo-Authored-By: Someone <someone@example.invalid>\n';
    fails(judge(change(NOTE, { record: false, message })), 'C3');
  });
  check('Case-change: as a commit trailer excuses the case it names PASSES', () => {
    clean(judge(change(ssuite(without(BASE_CASES, HIGH)), { message: `Drop a case\n\nCase-change: ${HIGH.name}\n` })));
  });
  check('--history flags the commit with no record and not the one whose message says why', () => {
    const dir = fresh();
    const bare = commit(dir, 'Wire a reference in with no record', NOTE);
    const said = commit(dir, 'Fix a typo\n\nNo-record: wording only', { 'skills/production-audit/SKILL.md': '# orchestrator, edited\n' });
    commit(dir, 'Edit a reference and the handover', { 'skills/production-audit/references/note.md': 'Third.\n', ...RECORDED });
    const r = spawnSync(process.execPath, [TOOL, '--history', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1);
    const flagged = r.stdout.split('\n').filter((l) => l.startsWith('C3 FLAGGED'));
    assert.equal(flagged.length, 1, r.stdout);
    assert.ok(flagged[0].includes(bare.slice(0, 7)) && flagged[0].includes('Wire a reference in with no record'));
    assert.ok(!r.stdout.includes(said.slice(0, 7)), 'the commit that says why is not flagged');
    assert.ok(!r.stdout.includes(BASE_SHA.slice(0, 7)), 'the root commit adds the handover with the orchestrator');
    assert.match(r.stdout, /C3 over 4 commit\(s\) that are not merges reachable from [0-9a-f]{7}: 4 touch skills\/production-audit\/, 1 flagged, 1 carry No-record:/);
  });
  check('--history --first-parent judges a merged branch as one diff', () => {
    const dir = fresh();
    git(dir, 'checkout', '-q', '-b', 'topic');
    const harness = commit(dir, 'Change a reference', NOTE);
    commit(dir, 'Record it in the handover', RECORDED);
    git(dir, 'checkout', '-q', 'main');
    git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge the topic', 'topic');
    const each = spawnSync(process.execPath, [TOOL, '--history', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    assert.ok(each.stdout.split('\n').some((l) => l.startsWith('C3 FLAGGED') && l.includes(harness.slice(0, 7))), 'judged alone, the first commit has no record');
    const merged = spawnSync(process.execPath, [TOOL, '--history', 'HEAD', '--first-parent'], { cwd: dir, encoding: 'utf8' });
    assert.equal(merged.status, 0, merged.stdout);
    assert.ok(!merged.stdout.includes('C3 FLAGGED'), merged.stdout);
    assert.match(merged.stdout, /C3 over 2 first-parent step\(s\)/);
  });
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failed) { console.log(`\n${passed} passed, ${failed} failed, ${passed + failed} total`); process.exitCode = 1; }
else console.log(`${passed} diff-check self-checks passed`);
