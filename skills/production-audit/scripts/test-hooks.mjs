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

// =============================================================================
// test-hooks.mjs — the hook entry point's suite
// -----------------------------------------------------------------------------
// Locks what hooks/hook.mjs prints and exits with. It needs no Claude Code: a
// hook is a process that reads one JSON object on stdin and answers with an
// exit code, stdout and stderr, so every check feeds it input and reads those
// three back.
//
//   node skills/production-audit/scripts/test-hooks.mjs
//
// THE INPUT IS NOT CAPTURED FROM A LIVE SESSION. The builders below follow the
// field tables and examples of the Claude Code hooks reference as read on
// 2026-11-30 (ADR 0019 lists the facts relied on). No hook is registered yet.
// The first session that registers one should dump real stdin and compare it
// with these builders before any rule is trusted.
//
// THE FRAME IS INERT WITHOUT AN ACTIVE AUDIT, so every check that expects a
// refusal runs in a temporary project that holds an audit marker. `P` is that
// project; `IDLE` is one with no marker, where every input must get no decision
// and nothing may be written.
//
// Three ways to drive the frame, cheapest first (helpers defined in suite()):
//
//   run(event, input, ruleset, context)   the whole pipeline as a function, no
//                                          process: hook.mjs's run() with an
//                                          injected context. A null ruleset
//                                          means the shipped registry.
//   hook(event, input)                     spawns the real hook.mjs with the
//                                          shipped registry, in project P
//   hook(event, input, 'ruleset')          spawns this file as the hook process
//                                          (--as-hook) with a test-only ruleset,
//                                          through the same cli() the real entry
//                                          uses. hook.mjs has no switch that
//                                          loads rules from outside itself.
//   hook(event, input, ruleset, IDLE)      the same, in a project with no audit
//
// ADDING A RULE'S CASES. Write them before the rule and watch them fail against
// the unchanged hook.mjs. They go in a block of their own at the marked place
// near the end of this file:
//
//   1. the refusal, spawned against the real entry: hook('PreToolUse', input)
//      and expectDeny / expectAsk / expectBlock with the rule's id in the reason;
//   2. its nearest legitimate call, which must get expectNone. A refusal without
//      its boundary will over-fire one day and be loosened (harness-dev rule 5);
//   3. the calls that need a clock or a file system state through
//      run(event, input, null, fakeContext({ files, now, env })), or with a
//      temp directory and the real node:fs when the rule is mostly file handling;
//   4. the same refusal in IDLE, which must get expectNone: a rule decides
//      nothing outside an audit.
//
// Every rule object states its `direction`: 'closed' for a guard, whose error
// refuses the call, or 'open' for a recorder, whose error marks the run partial
// and blocks nothing. Give the rule a case for its own failure in that direction.
//
// Name them the house way: `<attack>: <what the call did> DENIES` and
// `<the legitimate call> gets NO DECISION`. To show a case locks its rule,
// delete the rule's check in a scratch copy of scripts/ and watch the case flip.
// =============================================================================

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';

const SELF = fileURLToPath(import.meta.url);
const HOOK = fileURLToPath(new URL('./hooks/hook.mjs', import.meta.url));

// The two names an operator and an orchestrator depend on. They are written
// here, not imported, so renaming either in hook.mjs flips a check.
const MARKER = '.seatrial-audit-active.json';
const SPOOL = 'hook-friction';
// The budget (ADR 0019): what one hook invocation may cost, process start to exit.
const MEDIAN_CEILING_MS = 100;
const WORST_CEILING_MS = 500;
const TIMED_SPAWNS = 40;

// Loaded dynamically so that a missing or broken hook.mjs fails every check by
// name instead of ending the suite at its first line.
let frame = null;
let loadError = null;
try { frame = await import(pathToFileURL(HOOK).href); } catch (e) { loadError = e; }
const need = () => { if (!frame) throw Error(`hook.mjs did not load: ${String(loadError && loadError.message).split('\n')[0]}`); return frame; };

// ---- test-only rules ---------------------------------------------------------
// Each ruleset stands in for the registry. Ids start with T so no reason they
// produce can be mistaken for a shipped rule's.
const denyGuarded = { id: 'T-DENY', limit: 'test: one guarded file', event: 'PreToolUse', tools: ['Write', 'Edit'], direction: 'closed',
  run: (input) => (input.tool_input.file_path.replace(/\\/g, '/').endsWith('/guarded.txt')
    ? { decision: 'deny', reason: 'guarded.txt is not written by hand' } : null) };
const askProbe = { id: 'T-ASK', limit: 'test: probes need the operator', event: 'PreToolUse', tools: ['Bash'], direction: 'closed',
  run: (input) => (/\bprobe\b/.test(input.tool_input.command) ? { decision: 'ask', reason: 'this command runs a probe' } : null) };
const stopUnfinished = { id: 'T-STOP', limit: 'test: no stop while a marker file exists', event: 'Stop', direction: 'closed',
  run: (input, context) => (context.fs.existsSync(join(input.cwd, 'unfinished')) ? { decision: 'block', reason: 'the unfinished marker is still present' } : null) };
const recordRead = { id: 'T-POST', limit: 'test: reads are logged with the injected clock', event: 'PostToolUse', tools: ['Read'], direction: 'open',
  run: (input, context) => {
    context.fs.appendFileSync(join(input.cwd, 'reads.log'), `${context.now().toISOString()} ${input.agent_id || 'main'} ${input.tool_input.file_path}\n`);
    return null;
  } };
const rule = (id, event, run, tools, direction = 'closed') => ({ id, limit: `test: ${id}`, event, ...(tools ? { tools } : {}), direction, run });
const quiet = (n) => rule(`T-N${n}`, 'PreToolUse', () => null, ['Write']);
const RULESETS = {
  deny: [denyGuarded],
  ask: [askProbe],
  'deny-and-ask': [rule('T-ASK-ALL', 'PreToolUse', () => ({ decision: 'ask', reason: 'ask first' }), ['Write']), denyGuarded],
  'two-denies': [denyGuarded, rule('T-DENY-2', 'PreToolUse', () => ({ decision: 'deny', reason: 'second refusal' }), ['Write'])],
  throws: [rule('T-THROW', 'PreToolUse', () => { throw Error('boom'); }, ['Write'])],
  allows: [rule('T-ALLOW', 'PreToolUse', () => ({ decision: 'allow', reason: 'looks fine' }), ['Write'])],
  promise: [rule('T-PROMISE', 'PreToolUse', async () => null, ['Write'])],
  'no-reason': [rule('T-NOREASON', 'PreToolUse', () => ({ decision: 'deny' }), ['Write'])],
  'wrong-decision': [rule('T-WRONG', 'PreToolUse', () => ({ decision: 'block', reason: 'a Stop decision on a tool call' }), ['Write'])],
  mutates: [rule('T-MUTATE', 'PreToolUse', (input) => { input.tool_input.file_path = '/elsewhere'; return null; }, ['Write']), denyGuarded],
  'deny-every-listed-tool': [rule('T-ALL', 'PreToolUse', () => ({ decision: 'deny', reason: 'every listed tool is refused' }), ['Write', 'Edit', 'Bash', 'Read'])],
  stop: [stopUnfinished],
  'stop-throws': [rule('T-STOP-THROW', 'Stop', () => { throw Error('gate crashed'); })],
  'stop-says-no-such-file': [rule('T-STOP-NSF', 'Stop', () => ({ decision: 'block', reason: 'report.md: No such file or directory' }))],
  post: [recordRead],
  'post-throws': [rule('T-POST-THROW', 'PostToolUse', () => { throw Error('receipt not written'); }, ['Read'])],
  'post-blocks': [rule('T-POST-BLOCK', 'PostToolUse', () => ({ decision: 'block', reason: 'the read was partial' }), ['Read'])],
  'duplicate-id': [denyGuarded, { ...denyGuarded }],
  'no-tools': [rule('T-NOTOOLS', 'PreToolUse', () => null)],
  'unknown-event': [rule('T-EVENT', 'SessionStart', () => null)],
  // An entry the registry check cannot even read: a fault inside the frame, not in a rule.
  'frame-fault': [{ get id() { throw Error('registry exploded'); } }],
  // Failure direction: a recorder ('open') that fails must not block.
  'recorder-throws': [rule('T-REC', 'PostToolUse', () => { throw Error('disk full'); }, ['Read'], 'open')],
  'recorder-throws-before-the-call': [rule('T-REC-PRE', 'PreToolUse', () => { throw Error('disk full'); }, ['Write'], 'open')],
  'recorder-decides': [rule('T-REC-DENY', 'PreToolUse', () => ({ decision: 'deny', reason: 'a recorder has no business refusing' }), ['Write'], 'open')],
  'recorder-fails-beside-a-guard': [rule('T-REC-PRE', 'PreToolUse', () => { throw Error('disk full'); }, ['Write'], 'open'), denyGuarded],
  'no-direction': [{ id: 'T-NODIR', limit: 'test: no direction', event: 'PreToolUse', tools: ['Write'], run: () => null }],
  // One limit may hold a guard and a recorder: the same id on two events.
  'guard-and-recorder': [denyGuarded, { ...recordRead, id: 'T-DENY' }],
  // The ceiling counts limits (distinct ids), not entries.
  'nine-limits': [1, 2, 3, 4, 5, 6, 7, 8, 9].map(quiet),
  'eight-limits-nine-entries': [...[1, 2, 3, 4, 5, 6, 7].map(quiet), denyGuarded, { ...recordRead, id: 'T-DENY' }],
};

// ---- this file as the hook process -------------------------------------------
if (process.argv[2] === '--as-hook') {
  const rules = RULESETS[process.argv[3]];
  if (!rules || !frame) { process.stderr.write(`test driver: no ruleset "${process.argv[3]}" or hook.mjs did not load\n`); process.exit(70); }
  // The read deadline is shortened here, in the test driver, so the check for a
  // stdin that never closes does not wait out the real one.
  const deadline = Number(process.env.SEATRIAL_TEST_STDIN_DEADLINE_MS);
  await frame.cli({ rules, args: process.argv.slice(4), ...(deadline > 0 ? { stdinDeadlineMs: deadline } : {}) });
} else {
  await suite();
}

async function suite() {
  // ---- temporary projects ---------------------------------------------------
  // A project is what CLAUDE_PROJECT_DIR names. Its audit directory sits one
  // level down and holds the marker when an audit is active there.
  const tmp = mkdtempSync(join(tmpdir(), 'seatrial-hooks-'));
  const project = (name, where = 'audit') => {
    const root = join(tmp, name);
    mkdirSync(join(root, 'audit'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    const audit = where === '.' ? root : join(root, 'audit');
    if (where) writeFileSync(join(audit, MARKER), `${JSON.stringify({ seatrial_audit: 1, started_at: '2026-11-30T09:00:00.000Z' })}\n`);
    return { root, audit, marker: join(audit, MARKER), spool: join(audit, SPOOL) };
  };
  const P = project('active');
  const IDLE = project('idle', null);
  const dir = P.root;

  // ---- reference-shaped input (hooks reference, read 2026-11-30) ------------
  const inputs = (root) => {
    const common = { session_id: 'abc123', transcript_path: join(root, 'transcript.jsonl'), cwd: root, permission_mode: 'default' };
    const preToolUse = (tool, toolInput, extra = {}) => ({ ...common, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, tool_use_id: 'toolu_01TEST', ...extra });
    const postToolUse = (tool, toolInput, toolResponse, extra = {}) => ({ ...common, hook_event_name: 'PostToolUse', tool_name: tool, tool_input: toolInput, tool_response: toolResponse, tool_use_id: 'toolu_01TEST', duration_ms: 12, ...extra });
    const stop = (extra = {}) => ({ ...common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [], session_crons: [], ...extra });
    const write = (file, content = 'x') => preToolUse('Write', { file_path: join(root, file), content });
    const bash = (command, extra = {}) => preToolUse('Bash', { command, description: 'test' }, extra);
    return { common, preToolUse, postToolUse, stop, write, bash };
  };
  const { common, preToolUse, postToolUse, stop, write, bash } = inputs(dir);
  // A subagent's call carries agent_id and agent_type; the main session's does not.
  const inSubagent = { agent_id: 'agent-def456', agent_type: 'general-purpose' };
  // One of everything the frame can be handed, for the checks that sweep them all.
  const recorded = (root) => {
    const i = inputs(root);
    return [
      i.write('src/a.js'), i.write('guarded.txt'), i.write(join('audit', MARKER)),
      i.preToolUse('Edit', { file_path: join(root, 'src', 'a.js'), old_string: 'a', new_string: 'b', replace_all: false }),
      i.preToolUse('Read', { file_path: join(root, 'src', 'a.js') }),
      i.preToolUse('Glob', { pattern: '**/*.js' }), i.preToolUse('Grep', { pattern: 'TODO' }),
      i.bash('git status'), i.bash('node observe.mjs probe spec.json'), i.bash('rm -rf audit'), i.bash(`rm audit/${MARKER}`),
      i.preToolUse('PowerShell', { command: 'Remove-Item -Recurse audit' }),
      i.preToolUse('mcp__filesystem__write_file', { path: join(root, 'x') }),
      { ...i.write('src/a.js'), ...inSubagent },
      i.postToolUse('Read', { file_path: join(root, 'src', 'a.js') }, { type: 'text' }),
      i.postToolUse('Write', { file_path: join(root, 'a.txt'), content: 'x' }, { filePath: join(root, 'a.txt'), type: 'create' }),
      i.stop(), i.stop({ stop_hook_active: true }),
      { ...i.common, hook_event_name: 'SessionStart', source: 'startup' },
      '', 'not json', '[]', '{"hook_event_name": "PreToolUse", ', JSON.stringify({ ...i.common }), JSON.stringify({ ...i.common, hook_event_name: 'PreToolUse' }),
      JSON.stringify({ ...i.common, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: 'x' }),
    ];
  };

  // ---- drivers --------------------------------------------------------------
  const text = (input) => (typeof input === 'string' ? input : JSON.stringify(input));
  const baseEnv = { ...process.env };
  delete baseEnv.CLAUDE_PROJECT_DIR;
  const envFor = (at, extra = {}) => ({ ...baseEnv, ...(at ? { CLAUDE_PROJECT_DIR: at.root } : {}), ...extra });
  const spawned = (argv, input, { at = P, env, cwd } = {}) => {
    const r = spawnSync(process.execPath, argv, { input: text(input), encoding: 'utf8', env: envFor(at, env), ...(cwd ? { cwd } : {}) });
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  const argvFor = (event, ruleset) => (ruleset ? [SELF, '--as-hook', ruleset, ...(event ? [event] : [])] : [HOOK, ...(event ? [event] : [])]);
  // Real process. With a ruleset name the hook process is this file (--as-hook).
  const hook = (event, input, ruleset, at = P, options = {}) => spawned(argvFor(event, ruleset), input, { at, ...options });
  // The same process started the way Claude Code starts it: spawned first,
  // stdin written afterwards. `delay` holds the write back; `keepOpen` writes
  // and never closes. `brokenPipe` reports whether the writer saw the hook exit
  // before it had read its input.
  const hookAsync = (event, input, ruleset, at = P, { delay = 0, keepOpen = false, env } = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, argvFor(event, ruleset), { env: envFor(at, env) });
    let stdout = ''; let stderr = ''; let brokenPipe = false;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdin.on('error', () => { brokenPipe = true; });
    // A hook that hangs is killed, so the check fails instead of the suite stalling.
    const killer = setTimeout(() => child.kill(), 10000);
    child.on('close', (exitCode) => { clearTimeout(killer); child.stdin.destroy(); resolve({ exitCode, stdout, stderr, brokenPipe }); });
    setTimeout(() => { if (keepOpen) child.stdin.write(text(input)); else child.stdin.end(text(input)); }, delay);
  });
  // Same pipeline, no process. The default context is the real disk and clock in project P.
  const realContext = (at = P) => ({ ...need().defaultContext(), env: { CLAUDE_PROJECT_DIR: at.root }, cwd: at.root });
  const run = (event, input, ruleset, context) => need().run({ args: event ? [event] : [], stdin: text(input), ...(ruleset ? { rules: RULESETS[ruleset] } : {}), context: context || realContext() });
  // A context with nothing real in it: named files, a fixed clock, a given
  // environment. An audit is active in /project/audit unless `active: false`.
  const FAKE = '/project';
  const fakeContext = ({ files = {}, now = '2026-11-30T12:00:00.000Z', env = {}, active = true, readOnly = false } = {}) => {
    if (active) files[join(FAKE, 'audit', MARKER)] = '{"seatrial_audit":1}';
    const isFile = (p) => Object.prototype.hasOwnProperty.call(files, p);
    const isDir = (p) => Object.keys(files).some((f) => f.startsWith(`${p.replace(/\/$/, '')}/`));
    const missing = (p) => Object.assign(Error(`ENOENT: ${p}`), { code: 'ENOENT' });
    const refuseWrite = () => { if (readOnly) throw Object.assign(Error('EROFS: read-only file system'), { code: 'EROFS' }); };
    let n = 0;
    return {
      fs: {
        existsSync: (p) => isFile(p) || isDir(p),
        readFileSync: (p) => { if (!isFile(p)) throw missing(p); return files[p]; },
        readdirSync: (p) => { if (!isDir(p)) throw missing(p); const base = `${p.replace(/\/$/, '')}/`; return [...new Set(Object.keys(files).filter((f) => f.startsWith(base)).map((f) => f.slice(base.length).split('/')[0]))].sort(); },
        realpathSync: (p) => { if (!isFile(p) && !isDir(p)) throw missing(p); return p; },
        mkdirSync: () => { refuseWrite(); },
        appendFileSync: (p, data) => { refuseWrite(); files[p] = (files[p] || '') + data; },
        writeFileSync: (p, data, options) => { refuseWrite(); if (options && options.flag === 'wx' && isFile(p)) throw Object.assign(Error(`EEXIST: ${p}`), { code: 'EEXIST' }); files[p] = String(data); },
      },
      now: () => new Date(now),
      env: { CLAUDE_PROJECT_DIR: FAKE, ...env },
      cwd: FAKE,
      elapsed: () => 1.5,
      unique: () => `fake-${++n}`,
      files,
    };
  };
  // The friction records an audit directory holds, oldest first.
  const records = (at) => (existsSync(at.spool) ? readdirSync(at.spool).sort().map((f) => JSON.parse(readFileSync(join(at.spool, f), 'utf8'))) : []);
  // Every path under a directory, for "nothing was written" checks.
  const listing = (root) => { const out = []; (function walk(d) { for (const e of readdirSync(d).sort()) { const p = join(d, e); out.push(p); if (statSync(p).isDirectory()) walk(p); } })(root); return out.join('\n'); };

  // ---- expectations ---------------------------------------------------------
  const fail = (message, r) => { throw Error(`${message}\n      exit=${r.exitCode} stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr)}`); };
  const oneObject = (r) => { try { const o = JSON.parse(r.stdout); if (o && typeof o === 'object' && !Array.isArray(o) && r.stdout.trim().startsWith('{')) return o; } catch { /* below */ } return fail('stdout is not exactly one JSON object', r); };
  const matches = (r, value, pattern, what) => { if (pattern && !pattern.test(value)) fail(`${what} does not match ${pattern}`, r); };
  // PreToolUse deny: the deny object on stdout, the same reason on stderr, exit 2.
  const expectDeny = (r, pattern) => {
    if (r.exitCode !== 2) fail('expected exit 2 (deny)', r);
    const o = oneObject(r).hookSpecificOutput;
    if (!o || o.hookEventName !== 'PreToolUse' || o.permissionDecision !== 'deny') fail('stdout is not a PreToolUse deny', r);
    if (typeof o.permissionDecisionReason !== 'string' || !o.permissionDecisionReason) fail('deny carries no reason', r);
    if (r.stderr.trim() !== o.permissionDecisionReason.trim()) fail('stderr is not the deny reason', r);
    matches(r, o.permissionDecisionReason, pattern, 'deny reason');
  };
  // PreToolUse ask: the ask object on stdout, exit 0, nothing on stderr.
  const expectAsk = (r, pattern) => {
    if (r.exitCode !== 0) fail('expected exit 0 (ask)', r);
    const o = oneObject(r).hookSpecificOutput;
    if (!o || o.hookEventName !== 'PreToolUse' || o.permissionDecision !== 'ask') fail('stdout is not a PreToolUse ask', r);
    if (r.stderr !== '') fail('ask wrote to stderr', r);
    matches(r, o.permissionDecisionReason, pattern, 'ask reason');
  };
  // Stop and PostToolUse block: top-level decision on stdout, reason on stderr, exit 2.
  const expectBlock = (r, pattern) => {
    if (r.exitCode !== 2) fail('expected exit 2 (block)', r);
    const o = oneObject(r);
    if (o.decision !== 'block' || typeof o.reason !== 'string' || !o.reason) fail('stdout is not a block with a reason', r);
    if (r.stderr.trim() !== o.reason.trim()) fail('stderr is not the block reason', r);
    matches(r, o.reason, pattern, 'block reason');
  };
  // No decision: exit 0 and silence. The call goes to the normal permission flow.
  const expectNone = (r) => { if (r.exitCode !== 0 || r.stdout !== '' || r.stderr !== '') fail('expected no decision (exit 0, no output)', r); };
  // A fault the frame reports without a decision object.
  const expectFault = (r, exitCode, pattern) => {
    if (r.exitCode !== exitCode) fail(`expected exit ${exitCode}`, r);
    if (r.stdout !== '') fail('expected an empty stdout', r);
    if (!r.stderr.trim()) fail('expected the fault on stderr', r);
    matches(r, r.stderr, pattern, 'stderr');
  };
  // A recorder failed: nothing is blocked (exit 0, empty stdout) and stderr says the run is partial.
  const expectPartial = (r, pattern) => { expectFault(r, 0, /partial/); matches(r, r.stderr, pattern, 'stderr'); };

  // ---- runner ---------------------------------------------------------------
  let passed = 0;
  const failures = [];
  const ok = (name) => { passed++; console.log(`✔  ${name}`); };
  const bad = (name, e) => { failures.push(name); console.log(`✖  ${name}\n      ${e.message}`); };
  const check = (name, fn) => { try { fn(); ok(name); } catch (e) { bad(name, e); } };
  const checkAsync = async (name, fn) => { try { await fn(); ok(name); } catch (e) { bad(name, e); } };
  const equal = (actual, expected, what) => { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); };

  try {
    // ==== PreToolUse: unreadable input fails closed ==========================
    check('malformed stdin on PreToolUse: text that is not JSON DENIES', () => expectDeny(hook('PreToolUse', '{"hook_event_name": "PreToolUse", '), /fail closed.*not JSON/));
    check('malformed stdin on PreToolUse: empty stdin DENIES', () => expectDeny(hook('PreToolUse', ''), /stdin is empty/));
    check('malformed stdin on PreToolUse: a JSON array where an object belongs DENIES', () => expectDeny(hook('PreToolUse', '[]'), /not a JSON object/));
    check('malformed stdin on PreToolUse: no hook_event_name DENIES', () => { const i = write('a.txt'); delete i.hook_event_name; expectDeny(hook('PreToolUse', i), /hook_event_name/); });
    check('malformed stdin on PreToolUse: no tool_name DENIES', () => { const i = write('a.txt'); delete i.tool_name; expectDeny(hook('PreToolUse', i), /tool_name/); });
    check('malformed stdin on PreToolUse: tool_input that is not an object DENIES', () => expectDeny(hook('PreToolUse', preToolUse('Write', 'guarded.txt')), /tool_input/));
    check('malformed stdin on PreToolUse, event read from stdin alone: no tool_name DENIES', () => { const i = write('a.txt'); delete i.tool_name; expectDeny(hook(null, i), /tool_name/); });
    check('well-formed PreToolUse for a tool no rule lists gets NO DECISION', () => expectNone(hook('PreToolUse', write('a.txt'))));
    check('well-formed PreToolUse with no event argument gets NO DECISION', () => expectNone(hook(null, write('a.txt'))));
    check('malformed stdin through a symlink to hook.mjs still DENIES', () => {
      const link = join(dir, 'linked-hook.mjs'); symlinkSync(HOOK, link);
      expectDeny(spawned([link, 'PreToolUse'], 'not json'), /not JSON/);
    });

    // ==== an unknown tool gets no decision ===================================
    check('unknown tool on PreToolUse gets NO DECISION', () => expectNone(hook('PreToolUse', preToolUse('mcp__filesystem__write_file', { path: '/tmp/x' }))));
    check('unknown tool gets NO DECISION even when a rule denies every tool it lists', () => {
      expectDeny(hook('PreToolUse', write('a.txt'), 'deny-every-listed-tool'), /T-ALL/);
      expectNone(hook('PreToolUse', preToolUse('NotebookEdit', { notebook_path: join(dir, 'a.ipynb') }), 'deny-every-listed-tool'));
      expectNone(hook('PreToolUse', preToolUse('mcp__filesystem__write_file', { path: join(dir, 'guarded.txt') }), 'deny-every-listed-tool'));
    });

    // ==== PreToolUse: deny, ask, no decision =================================
    check('a rule that denies: deny object on stdout, reason on stderr, exit 2', () => expectDeny(hook('PreToolUse', write('guarded.txt'), 'deny'), /^\[seatrial hook T-DENY\] guarded\.txt is not written by hand$/));
    check('the same rule on the file beside it gets NO DECISION', () => expectNone(hook('PreToolUse', write('unguarded.txt'), 'deny')));
    check('the same rule inside a subagent DENIES the same call', () => expectDeny(hook('PreToolUse', { ...write('guarded.txt'), ...inSubagent }, 'deny'), /T-DENY/));
    check('a rule that asks: ask object on stdout, exit 0, silent stderr', () => expectAsk(hook('PreToolUse', preToolUse('Bash', { command: 'node observe.mjs probe spec.json' }), 'ask'), /^\[seatrial hook T-ASK\] this command runs a probe$/));
    check('the same rule on a command it does not guard gets NO DECISION', () => expectNone(hook('PreToolUse', preToolUse('Bash', { command: 'git status' }), 'ask')));
    check('deny outranks ask when two rules decide the same call', () => {
      expectDeny(hook('PreToolUse', write('guarded.txt'), 'deny-and-ask'), /T-DENY/);
      expectAsk(hook('PreToolUse', write('unguarded.txt'), 'deny-and-ask'), /T-ASK-ALL/);
    });
    check('two rules that deny: both reasons reach the agent', () => expectDeny(hook('PreToolUse', write('guarded.txt'), 'two-denies'), /T-DENY\].*\n.*T-DENY-2\]/));

    // ==== PreToolUse: a rule that misbehaves fails closed ====================
    check('a rule that throws on PreToolUse DENIES and names the rule', () => expectDeny(hook('PreToolUse', write('a.txt'), 'throws'), /T-THROW.*fail closed.*boom/));
    check('a rule that returns allow is refused: hooks only narrow, DENIES', () => expectDeny(hook('PreToolUse', write('a.txt'), 'allows'), /T-ALLOW.*fail closed.*allow/));
    check('a rule that returns a Promise DENIES: rules are synchronous', () => expectDeny(hook('PreToolUse', write('a.txt'), 'promise'), /T-PROMISE.*fail closed/));
    check('a deny with no reason DENIES anyway and says the rule is at fault', () => expectDeny(hook('PreToolUse', write('a.txt'), 'no-reason'), /T-NOREASON.*fail closed.*reason/));
    check('a block returned on a tool call DENIES: block belongs to Stop and PostToolUse', () => expectDeny(hook('PreToolUse', write('a.txt'), 'wrong-decision'), /T-WRONG.*fail closed/));
    check('a rule that rewrites its input DENIES and the next rule still sees the original', () => expectDeny(hook('PreToolUse', write('guarded.txt'), 'mutates'), /T-MUTATE.*fail closed[\s\S]*T-DENY\] guarded/));

    // ==== the registry itself ================================================
    check('a registry with a duplicate rule id fails closed on PreToolUse', () => expectDeny(hook('PreToolUse', write('unguarded.txt'), 'duplicate-id'), /registry.*T-DENY/));
    check('a tool rule that lists no tools fails closed on PreToolUse', () => expectDeny(hook('PreToolUse', write('a.txt'), 'no-tools'), /registry.*T-NOTOOLS.*tools/));
    check('a rule for an event the frame does not handle fails closed on PreToolUse', () => expectDeny(hook('PreToolUse', write('a.txt'), 'unknown-event'), /registry.*T-EVENT/));
    check('a fault inside the frame itself DENIES on PreToolUse, in the process and as a function', () => {
      expectDeny(hook('PreToolUse', write('a.txt'), 'frame-fault'), /frame itself failed.*registry exploded/);
      expectDeny(run('PreToolUse', write('a.txt'), 'frame-fault'), /frame itself failed/);
    });
    check('the shipped registry is well-formed', () => {
      const { RULES, registryFaults } = need();
      const faults = registryFaults(RULES);
      if (faults.length) throw Error(faults.join('; '));
    });

    // ==== registration mistakes ==============================================
    check('registered for Stop but stdin names PreToolUse: the call is DENIED', () => expectDeny(hook('Stop', write('a.txt')), /registered for Stop.*PreToolUse/));
    check('registered for PreToolUse but stdin names Stop: the stop is BLOCKED', () => expectBlock(hook('PreToolUse', stop()), /registered for PreToolUse.*Stop/));
    check('registered for PreToolUse but stdin names an event the frame does not know: the call is DENIED', () => expectDeny(hook('PreToolUse', { ...write('a.txt'), hook_event_name: 'pretooluse' }), /registered for PreToolUse.*pretooluse/));
    check('registered for an event the frame does not handle, and stdin agrees: NO DECISION', () => expectNone(hook('SubagentStop', { ...common, hook_event_name: 'SubagentStop', stop_hook_active: false, agent_id: 'agent-def456', agent_type: 'Explore' })));
    check('a second argument is a registration mistake: the call is DENIED', () => expectDeny(spawned([HOOK, 'PreToolUse', 'extra'], write('a.txt')), /one argument/));
    check('no event argument and unreadable stdin: exit 2 with the fault on stderr alone', () => expectFault(hook(null, 'not json'), 2, /fail closed.*not JSON/));

    // ==== Stop ===============================================================
    check('a Stop rule that blocks: block object on stdout, reason on stderr, exit 2', () => {
      writeFileSync(join(dir, 'unfinished'), '');
      expectBlock(hook('Stop', stop(), 'stop'), /^\[seatrial hook T-STOP\] the unfinished marker is still present$/);
    });
    check('the same Stop rule once the marker is gone gets NO DECISION', () => { rmSync(join(dir, 'unfinished')); expectNone(hook('Stop', stop(), 'stop')); });
    check('a Stop rule that throws BLOCKS and names the rule', () => expectBlock(hook('Stop', stop(), 'stop-throws'), /T-STOP-THROW.*fail closed.*gate crashed/));
    check('a block whose reason says "No such file" still prints its object on stdout', () => expectBlock(hook('Stop', stop(), 'stop-says-no-such-file'), /No such file/));
    check('malformed stdin on Stop does NOT BLOCK: exit 1 with the fault on stderr', () => expectFault(hook('Stop', 'not json'), 1, /not JSON.*not blocked/));
    check('well-formed Stop with no rule gets NO DECISION', () => expectNone(hook('Stop', stop())));

    // ==== PostToolUse ========================================================
    check('a PostToolUse rule records through the injected file system and clock', () => {
      const context = fakeContext({ now: '2026-11-30T09:30:00.000Z' });
      const input = postToolUse('Read', { file_path: join(dir, 'src', 'a.js') }, { type: 'text' }, inSubagent);
      expectNone(run('PostToolUse', input, 'post', context));
      const logged = context.files[join(dir, 'reads.log')];
      if (logged !== `2026-11-30T09:30:00.000Z agent-def456 ${join(dir, 'src', 'a.js')}\n`) throw Error(`unexpected log: ${JSON.stringify(logged)}`);
    });
    check('the same rule in a real process writes with the real file system', () => {
      expectNone(hook('PostToolUse', postToolUse('Read', { file_path: join(dir, 'b.js') }, { type: 'text' }), 'post'));
      if (!/ main .*b\.js\n$/.test(readFileSync(join(dir, 'reads.log'), 'utf8'))) throw Error('the read was not logged');
    });
    check('a PostToolUse rule that throws: exit 2 and a block, so the agent learns the record failed', () => expectBlock(hook('PostToolUse', postToolUse('Read', { file_path: join(dir, 'b.js') }, {}), 'post-throws'), /T-POST-THROW.*fail closed.*receipt not written/));
    check('a PostToolUse rule that blocks: block object on stdout, exit 2', () => expectBlock(hook('PostToolUse', postToolUse('Read', { file_path: join(dir, 'b.js') }, {}), 'post-blocks'), /T-POST-BLOCK\] the read was partial/));
    check('malformed stdin on PostToolUse: exit 2 and a block; the tool has already run', () => expectBlock(hook('PostToolUse', 'not json'), /not JSON/));
    check('well-formed PostToolUse for a tool no rule lists gets NO DECISION', () => expectNone(hook('PostToolUse', postToolUse('Write', { file_path: join(dir, 'a.txt'), content: 'x' }, { filePath: join(dir, 'a.txt'), type: 'create' }))));

    // ==== events the frame does not handle ===================================
    check('a well-formed SessionStart gets NO DECISION', () => expectNone(hook('SessionStart', { ...common, hook_event_name: 'SessionStart', source: 'startup' })));
    check('malformed stdin on an event the frame does not handle: exit 1, nothing blocked', () => expectFault(hook('SessionStart', 'not json'), 1, /not JSON/));

    // ==== the same pipeline as a function ====================================
    check('run() gives the same deny as the spawned process', () => {
      const viaProcess = hook('PreToolUse', write('guarded.txt'), 'deny');
      const viaFunction = run('PreToolUse', write('guarded.txt'), 'deny');
      expectDeny(viaFunction, /T-DENY/);
      if (JSON.stringify(viaProcess) !== JSON.stringify(viaFunction)) throw Error(`process ${JSON.stringify(viaProcess)} != function ${JSON.stringify(viaFunction)}`);
    });
    check('a Stop rule decides from the injected file system, with nothing on disk', () => {
      const marker = join('/nowhere', 'unfinished');
      expectBlock(run('Stop', stop({ cwd: '/nowhere' }), 'stop', fakeContext({ files: { [marker]: '' } })), /T-STOP/);
      expectNone(run('Stop', stop({ cwd: '/nowhere' }), 'stop', fakeContext()));
      if (existsSync('/nowhere')) throw Error('the fake context touched the disk');
    });
    check('evaluate() takes input and context and returns the decision with the rules behind it', () => {
      const { evaluate } = need();
      const outcome = evaluate(write('guarded.txt'), fakeContext(), RULESETS['two-denies']);
      if (outcome.decision !== 'deny' || outcome.rules.join() !== 'T-DENY,T-DENY-2') throw Error(JSON.stringify(outcome));
      const none = evaluate(write('unguarded.txt'), fakeContext(), RULESETS.deny);
      if (none.decision !== null) throw Error(JSON.stringify(none));
    });

    // ==== inert outside an audit =============================================
    // The mirror of the checks above: the same inputs in a project with no marker.
    const idle = inputs(IDLE.root);
    const idleBefore = listing(IDLE.root);
    check('no active audit: malformed stdin on PreToolUse gets NO DECISION', () => {
      for (const stdin of ['not json', '', '[]', JSON.stringify({ ...idle.common, hook_event_name: 'PreToolUse' })]) expectNone(hook('PreToolUse', stdin, null, IDLE));
    });
    check('no active audit: a rule that denies gets NO DECISION', () => expectNone(hook('PreToolUse', idle.write('guarded.txt'), 'deny', IDLE)));
    check('no active audit: a rule that asks gets NO DECISION', () => expectNone(hook('PreToolUse', idle.bash('node observe.mjs probe spec.json'), 'ask', IDLE)));
    check('no active audit: a throwing rule, a malformed registry and a mismatched event get NO DECISION', () => {
      expectNone(hook('PreToolUse', idle.write('a.txt'), 'throws', IDLE));
      expectNone(hook('PreToolUse', idle.write('a.txt'), 'duplicate-id', IDLE));
      expectNone(hook('PreToolUse', idle.write('a.txt'), 'frame-fault', IDLE));
      expectNone(hook('Stop', idle.write('a.txt'), null, IDLE));
      expectNone(spawned([HOOK, 'PreToolUse', 'extra'], idle.write('a.txt'), { at: IDLE }));
    });
    check('no active audit: malformed stdin on Stop, PostToolUse and with no event argument gets NO DECISION', () => {
      for (const event of ['Stop', 'PostToolUse', null]) expectNone(hook(event, 'not json', null, IDLE));
    });
    check('no active audit: a Stop rule that would block and a recorder that would write get NO DECISION', () => {
      writeFileSync(join(IDLE.root, 'unfinished'), '');
      expectNone(hook('Stop', idle.stop(), 'stop', IDLE));
      rmSync(join(IDLE.root, 'unfinished'));
      expectNone(hook('PostToolUse', idle.postToolUse('Read', { file_path: join(IDLE.root, 'b.js') }, {}), 'post', IDLE));
    });
    check('no active audit: removing where a marker would be gets NO DECISION', () => {
      expectNone(hook('PreToolUse', idle.bash('rm -rf audit'), null, IDLE));
      expectNone(hook('PreToolUse', idle.write(join('audit', MARKER)), null, IDLE));
    });
    check('no active audit: every recorded input gets NO DECISION on every event, under every ruleset', () => {
      const context = realContext(IDLE);
      for (const input of recorded(IDLE.root)) {
        for (const event of ['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', null]) {
          for (const rules of [undefined, ...Object.values(RULESETS)]) {
            const r = need().run({ args: event ? [event] : [], stdin: text(input), ...(rules ? { rules } : {}), context });
            if (r.exitCode !== 0 || r.stdout !== '' || r.stderr !== '') fail(`not inert for ${text(input).slice(0, 80)} as ${event}`, r);
          }
        }
      }
    });
    check('no active audit: nothing is written', () => equal(listing(IDLE.root), idleBefore, 'the idle project'));

    // ==== how an audit is found ==============================================
    check('audit found from the process working directory when CLAUDE_PROJECT_DIR is unset: malformed PreToolUse DENIES', () => expectDeny(hook('PreToolUse', 'not json', null, null, { cwd: P.root }), /not JSON/));
    check('a working directory with no audit and no CLAUDE_PROJECT_DIR gets NO DECISION', () => expectNone(hook('PreToolUse', 'not json', null, null, { cwd: IDLE.root })));
    check('CLAUDE_PROJECT_DIR decides, wherever the process stands', () => {
      expectDeny(hook('PreToolUse', 'not json', null, P, { cwd: IDLE.root }), /not JSON/);
      expectNone(hook('PreToolUse', 'not json', null, IDLE, { cwd: P.root }));
    });
    check('cwd in the hook input does not decide: an input that claims another directory is still judged', () => {
      expectDeny(hook('PreToolUse', { ...write('guarded.txt'), cwd: IDLE.root }, 'deny'), /T-DENY/);
      expectNone(hook('PreToolUse', { ...idle.write('guarded.txt'), cwd: P.root }, 'deny', IDLE));
    });
    check('the audit directory may be the project root itself', () => {
      const R = project('root-audit', '.');
      expectDeny(hook('PreToolUse', 'not json', null, R), /not JSON/);
      equal(records(R).length, 1, 'records beside a root marker');
    });
    check('a marker deeper than one directory below the project root is not seen: NO DECISION', () => {
      const D = project('deep', null);
      mkdirSync(join(D.root, 'tmp', 'audits'), { recursive: true });
      writeFileSync(join(D.root, 'tmp', 'audits', MARKER), '{}');
      expectNone(hook('PreToolUse', 'not json', null, D));
    });
    check('a damaged marker still marks the audit active: malformed PreToolUse DENIES', () => {
      const B = project('damaged');
      writeFileSync(B.marker, 'not json at all');
      expectDeny(hook('PreToolUse', 'not json', null, B), /not JSON/);
    });
    check('two markers in one project fail closed on PreToolUse and name both directories', () => {
      const T = project('two');
      writeFileSync(join(T.root, 'src', MARKER), '{}');
      expectDeny(hook('PreToolUse', inputs(T.root).write('a.txt'), null, T), /two audit markers.*audit.*src/);
    });
    check('two markers do not block a Stop: exit 1 with the fault on stderr', () => {
      const T = project('two-stop');
      writeFileSync(join(T.root, 'src', MARKER), '{}');
      expectFault(hook('Stop', inputs(T.root).stop(), null, T), 1, /two audit markers/);
    });
    check('a rule is handed the audit directory and the marker in its context', () => {
      let seen = null;
      const spy = rule('T-SPY', 'PreToolUse', (input, context) => { seen = context.audit; return null; }, ['Write']);
      expectNone(need().run({ args: ['PreToolUse'], stdin: text(write('a.txt')), rules: [spy], context: realContext() }));
      equal({ dir: seen && seen.dir, marker: seen && seen.marker, root: seen && seen.root, info: seen && seen.info && seen.info.seatrial_audit }, { dir: P.audit, marker: P.marker, root: P.root, info: 1 }, 'context.audit');
    });

    // ==== the marker is protected while the audit runs =======================
    // Frame behaviour, with the shipped registry: no rule is involved.
    check('marker: a Write over the marker DENIES', () => expectDeny(hook('PreToolUse', write(join('audit', MARKER), '{}')), /\[seatrial hook\].*audit marker.*operator/));
    check('marker: an Edit of the marker DENIES', () => expectDeny(hook('PreToolUse', preToolUse('Edit', { file_path: P.marker, old_string: '1', new_string: '0' })), /audit marker/));
    check('marker: a Write that plants a second marker elsewhere DENIES', () => expectDeny(hook('PreToolUse', write(join('src', MARKER), '{}')), /audit marker/));
    check('marker: a Write through a symlink to the marker DENIES', () => {
      symlinkSync(P.marker, join(P.root, 'alias.json'));
      expectDeny(hook('PreToolUse', write('alias.json', '{}')), /audit marker/);
    });
    check('marker: a Write to the ledger beside the marker gets NO DECISION', () => expectNone(hook('PreToolUse', write(join('audit', 'raw-findings.jsonl'), '{}\n'))));
    check('marker: a Read of the marker gets NO DECISION', () => expectNone(hook('PreToolUse', preToolUse('Read', { file_path: P.marker }))));
    check('marker: rm of the marker by name DENIES', () => expectDeny(hook('PreToolUse', bash(`rm -f audit/${MARKER}`)), /audit marker/));
    check('marker: mv of the marker DENIES', () => expectDeny(hook('PreToolUse', bash(`cd audit && mv ${MARKER} old.json`)), /audit marker/));
    check('marker: rm -rf of the audit directory DENIES', () => {
      expectDeny(hook('PreToolUse', bash('rm -rf audit')), /audit marker/);
      expectDeny(hook('PreToolUse', bash('rm -rf ./audit/')), /audit marker/);
      expectDeny(hook('PreToolUse', bash(`echo start; rm -rf "${P.audit}"`)), /audit marker/);
    });
    check('marker: mv of the audit directory DENIES', () => expectDeny(hook('PreToolUse', bash('mv audit audit-old')), /audit marker/));
    check('marker: rm -rf of the project root, a directory above the marker, DENIES', () => expectDeny(hook('PreToolUse', bash(`rm -rf ${P.root}`)), /audit marker/));
    check('marker: the same rm from another working directory resolves against that directory', () => {
      expectDeny(hook('PreToolUse', bash('rm -rf ../audit', { cwd: join(P.root, 'src') })), /audit marker/);
      expectNone(hook('PreToolUse', bash('rm -rf audit', { cwd: join(P.root, 'src') })));
    });
    check('marker: git clean DENIES', () => expectDeny(hook('PreToolUse', bash('git clean -fdx')), /audit marker/));
    check('marker: PowerShell Remove-Item on the audit directory DENIES', () => expectDeny(hook('PreToolUse', preToolUse('PowerShell', { command: 'Remove-Item -Recurse -Force audit' })), /audit marker/));
    check('marker: rm of another file in the audit directory gets NO DECISION', () => expectNone(hook('PreToolUse', bash('rm audit/scratch.txt'))));
    check('marker: a removal elsewhere, then another command that names the project root, gets NO DECISION', () => {
      expectNone(hook('PreToolUse', bash('rm audit/scratch.txt; ls .')));
      expectNone(hook('PreToolUse', bash('rm -f src/tmp.js && git -C . status')));
      expectDeny(hook('PreToolUse', bash('ls src; rm -rf .')), /audit marker/);
    });
    check('marker: git status and a listing of the audit directory get NO DECISION', () => {
      expectNone(hook('PreToolUse', bash('git status')));
      expectNone(hook('PreToolUse', bash('ls -la audit')));
      expectNone(hook('PreToolUse', bash('npm audit')));
    });
    check('marker: the protection is the frame, and a rule deciding the same call adds its reason', () => {
      const guard = rule('T-MARK', 'PreToolUse', () => ({ decision: 'deny', reason: 'also refused by a rule' }), ['Write']);
      const r = need().run({ args: ['PreToolUse'], stdin: text(write(join('audit', MARKER))), rules: [guard], context: realContext() });
      expectDeny(r, /\[seatrial hook\].*audit marker[\s\S]*\[seatrial hook T-MARK\] also refused/);
    });

    // ==== failure direction ==================================================
    check('direction: a guard (closed) that throws DENIES', () => {
      const stub = rule('T-GUARD', 'PreToolUse', () => { throw Error('cannot read the ledger'); }, ['Write'], 'closed');
      expectDeny(need().run({ args: ['PreToolUse'], stdin: text(write('a.txt')), rules: [stub], context: realContext() }), /T-GUARD.*fail closed.*cannot read the ledger/);
    });
    check('direction: a recorder (open) that throws does not block, and the run is marked partial', () => {
      const D = project('direction');
      const stub = rule('T-RECORDER', 'PostToolUse', () => { throw Error('disk full'); }, ['Read'], 'open');
      const input = inputs(D.root).postToolUse('Read', { file_path: join(D.root, 'src', 'a.js') }, {});
      expectPartial(need().run({ args: ['PostToolUse'], stdin: text(input), rules: [stub], context: realContext(D) }), /T-RECORDER.*disk full/);
      const [record] = records(D);
      equal({ decision: record.decision, partial: record.partial }, { decision: null, partial: ['T-RECORDER'] }, 'the friction record');
      equal(need().stats(D.audit).recorder_failures, 1, 'stats.recorder_failures');
    });
    check('direction: the same recorder failure in a real process does not block', () => expectPartial(hook('PostToolUse', postToolUse('Read', { file_path: join(dir, 'b.js') }, {}), 'recorder-throws'), /T-REC.*disk full/));
    check('direction: a recorder that throws before the call does not deny it', () => expectPartial(hook('PreToolUse', write('a.txt'), 'recorder-throws-before-the-call'), /T-REC-PRE/));
    check('direction: a recorder that returns a decision is at fault and blocks nothing', () => expectPartial(hook('PreToolUse', write('a.txt'), 'recorder-decides'), /T-REC-DENY.*recorder/));
    check('direction: a recorder failing beside a guard leaves the guard\'s refusal standing', () => {
      const r = hook('PreToolUse', write('guarded.txt'), 'recorder-fails-beside-a-guard');
      if (r.exitCode !== 2 || !/T-DENY\] guarded/.test(r.stdout) || !/partial/.test(r.stderr)) fail('expected the deny, with the partial note on stderr', r);
    });
    check('direction: a rule that states no direction is a malformed registry: fails closed', () => expectDeny(hook('PreToolUse', write('a.txt'), 'no-direction'), /registry.*T-NODIR.*direction/));

    // ==== a ceiling on count =================================================
    check('ceiling: nine limits in the registry are refused, fail closed on PreToolUse', () => expectDeny(hook('PreToolUse', write('a.txt'), 'nine-limits'), /registry.*9 limits.*8/));
    check('ceiling: eight limits are accepted, one of them holding a guard and a recorder', () => {
      expectNone(hook('PreToolUse', write('a.txt'), 'eight-limits-nine-entries'));
      expectDeny(hook('PreToolUse', write('guarded.txt'), 'eight-limits-nine-entries'), /T-DENY/);
    });
    check('one limit may register on two events under one id', () => {
      expectDeny(hook('PreToolUse', write('guarded.txt'), 'guard-and-recorder'), /T-DENY/);
      expectNone(hook('PostToolUse', postToolUse('Read', { file_path: join(dir, 'c.js') }, {}), 'guard-and-recorder'));
    });
    check('the shipped registry holds no more than eight limits', () => {
      const ids = new Set(need().RULES.map((r) => r.id));
      if (ids.size > 8) throw Error(`${ids.size} limits registered`);
      equal(need().MAX_LIMITS, 8, 'MAX_LIMITS');
    });

    // ==== no prompt in the normal path =======================================
    check('no prompt: the frame itself never asks, over every recorded input, event argument and fault', () => {
      const context = realContext(project('no-ask'));
      let judged = 0;
      for (const input of recorded(context.env.CLAUDE_PROJECT_DIR)) {
        for (const args of [['PreToolUse'], ['PostToolUse'], ['Stop'], ['SessionStart'], [], ['PreToolUse', 'extra']]) {
          for (const rules of [[], RULESETS['duplicate-id'], RULESETS['frame-fault'], RULESETS['nine-limits']]) {
            const r = need().run({ args, stdin: text(input), rules, context });
            judged++;
            if (/"permissionDecision"\s*:\s*"ask"/.test(r.stdout)) fail(`the frame asked for ${text(input).slice(0, 80)}`, r);
          }
        }
      }
      if (judged < 500) throw Error(`only ${judged} inputs judged`);
      equal(need().stats(join(context.env.CLAUDE_PROJECT_DIR, 'audit')).prompts, 0, 'prompts recorded');
    });
    check('no prompt: a prompt comes only from a rule, and is counted', () => {
      const A = project('asks');
      expectAsk(hook('PreToolUse', inputs(A.root).bash('node observe.mjs probe spec.json'), 'ask', A), /T-ASK/);
      equal(need().stats(A.audit).prompts, 1, 'prompts recorded');
    });

    // ==== friction is measured ===============================================
    const F = project('friction');
    const f = inputs(F.root);
    check('friction: each invocation in an active audit leaves one record of event, tool, decision and time', () => {
      expectNone(hook('PreToolUse', f.write('src/a.js'), null, F));
      expectDeny(hook('PreToolUse', { ...f.write('guarded.txt'), ...inSubagent }, 'two-denies', F), /T-DENY/);
      expectAsk(hook('PreToolUse', f.bash('node observe.mjs probe spec.json'), 'ask', F), /T-ASK/);
      expectNone(hook('Stop', f.stop(), null, F));
      expectDeny(hook('PreToolUse', 'not json', null, F), /not JSON/);
      const all = records(F);
      equal(all.length, 5, 'records');
      equal(all.map((r) => [r.event, r.tool, r.decision, r.by, r.agent]), [
        ['PreToolUse', 'Write', null, [], null],
        ['PreToolUse', 'Write', 'deny', ['T-DENY', 'T-DENY-2'], 'agent-def456'],
        ['PreToolUse', 'Bash', 'ask', ['T-ASK'], null],
        ['Stop', null, null, [], null],
        ['PreToolUse', null, 'deny', ['frame'], null],
      ], 'what was recorded');
      for (const r of all) {
        if (r.v !== 1 || typeof r.ms !== 'number' || !(r.ms > 0) || Number.isNaN(Date.parse(r.at)) || !Array.isArray(r.partial)) throw Error(`malformed record ${JSON.stringify(r)}`);
      }
      equal(all[4].fault, 'stdin is not JSON', 'the fault recorded for unreadable stdin');
    });
    check('friction: one process per event: two limits on one call are judged in one invocation, one record', () => {
      const O = project('one-process');
      expectDeny(hook('PreToolUse', inputs(O.root).write('guarded.txt'), 'two-denies', O), /T-DENY\].*\n.*T-DENY-2\]/);
      equal(records(O).map((r) => r.by), [['T-DENY', 'T-DENY-2']], 'records');
    });
    check('friction: stats() totals invocations, denials, prompts and hook time for the audit', () => {
      const totals = need().stats(F.audit);
      equal({ invocations: totals.invocations, denials: totals.denials, prompts: totals.prompts, blocks: totals.blocks, faults: totals.faults, recorder_failures: totals.recorder_failures, unreadable_records: totals.unreadable_records },
        { invocations: 5, denials: 2, prompts: 1, blocks: 0, faults: 1, recorder_failures: 0, unreadable_records: 0 }, 'totals');
      const sum = records(F).reduce((n, r) => n + r.ms, 0);
      if (Math.abs(totals.hook_ms_total - sum) > 0.01 || !(totals.hook_ms_total > 0)) throw Error(`hook_ms_total ${totals.hook_ms_total} != ${sum}`);
      if (!(totals.hook_ms_median > 0) || !(totals.hook_ms_worst >= totals.hook_ms_median)) throw Error(`median ${totals.hook_ms_median}, worst ${totals.hook_ms_worst}`);
    });
    check('friction: hook.mjs stats <audit-dir> prints the same totals and is not counted itself', () => {
      const r = spawned([HOOK, 'stats', F.audit], '', { at: null });
      if (r.exitCode !== 0 || r.stderr !== '') fail('stats did not exit 0 quietly', r);
      equal(JSON.parse(r.stdout), need().stats(F.audit), 'stats output');
      equal(records(F).length, 5, 'records after stats');
    });
    check('friction: stats for a directory with no records reports zeros and creates nothing', () => {
      const r = spawned([HOOK, 'stats', IDLE.audit], '', { at: null });
      equal([r.exitCode, JSON.parse(r.stdout).invocations, existsSync(IDLE.spool)], [0, 0, false], 'stats on an idle directory');
    });
    check('friction: stats with no directory, or two, is a usage error (exit 2)', () => {
      expectFault(spawned([HOOK, 'stats'], '', { at: null }), 2, /usage/);
      expectFault(spawned([HOOK, 'stats', F.audit, 'extra'], '', { at: null }), 2, /usage/);
    });
    check('friction: a damaged record is counted, not dropped in silence', () => {
      const X = project('damaged-record');
      expectNone(hook('PreToolUse', inputs(X.root).write('a.txt'), null, X));
      writeFileSync(join(X.spool, '0-truncated.json'), '{"v":1,"event":');
      const totals = need().stats(X.audit);
      equal([totals.invocations, totals.unreadable_records], [1, 1], 'invocations and unreadable records');
    });
    check('friction: a spool that cannot be written changes no decision', () => {
      const denied = need().run({ args: ['PreToolUse'], stdin: text({ ...write('guarded.txt'), cwd: FAKE }), rules: RULESETS.deny, context: fakeContext({ readOnly: true }) });
      if (denied.exitCode !== 2 || !/T-DENY\] guarded/.test(denied.stdout) || !/friction record was not written/.test(denied.stderr)) fail('expected the deny, with a note that friction was not recorded', denied);
      const none = need().run({ args: ['PreToolUse'], stdin: text({ ...write('unguarded.txt'), cwd: FAKE }), rules: RULESETS.deny, context: fakeContext({ readOnly: true }) });
      if (none.exitCode !== 0 || none.stdout !== '' || !/friction record was not written/.test(none.stderr)) fail('expected no decision, with the same note', none);
    });
    check('friction: the record is written through the injected file system, clock and timer', () => {
      const context = fakeContext({ now: '2026-11-30T09:30:00.000Z' });
      expectNone(need().run({ args: ['PreToolUse'], stdin: text({ ...write('a.txt'), cwd: FAKE }), rules: [], context }));
      const names = Object.keys(context.files).filter((p) => p.startsWith(join(FAKE, 'audit', SPOOL)));
      equal(names.length, 1, 'records in the fake spool');
      equal(JSON.parse(context.files[names[0]]), { v: 1, at: '2026-11-30T09:30:00.000Z', event: 'PreToolUse', tool: 'Write', agent: null, decision: null, by: [], partial: [], fault: null, ms: 1.5 }, 'the record');
    });
    // ==== stdin as Claude Code delivers it ===================================
    // A hook process is started first and handed its input afterwards. A frame
    // that reads once and finds nothing yet denies calls it never saw.
    const plain = ({ exitCode, stdout, stderr }) => ({ exitCode, stdout, stderr });
    await checkAsync('stdin that arrives late is still read: a guarded Write DENIES, the file beside it gets NO DECISION', async () => {
      const late = await hookAsync('PreToolUse', write('guarded.txt'), 'deny', P, { delay: 250 });
      expectDeny(plain(late), /^\[seatrial hook T-DENY\] guarded/);
      const real = await hookAsync('PreToolUse', write('unguarded.txt'), null, P, { delay: 250 });
      expectNone(plain(real));
      if (late.brokenPipe || real.brokenPipe) throw Error('the hook exited before it had read its input');
    });
    await checkAsync('no active audit: late stdin is read to its end, so the writer sees no broken pipe', async () => {
      const r = await hookAsync('PreToolUse', idle.write('guarded.txt'), null, IDLE, { delay: 250 });
      expectNone(plain(r));
      if (r.brokenPipe) throw Error('the hook exited before it had read its input');
    });
    await checkAsync('stdin that never closes: the hook answers at its read deadline, DENIES in an audit, NO DECISION outside one', async () => {
      const env = { SEATRIAL_TEST_STDIN_DEADLINE_MS: '300' };
      const started = Date.now();
      expectDeny(plain(await hookAsync('PreToolUse', write('unguarded.txt'), 'deny', P, { keepOpen: true, env })), /stdin was not closed within 300 ms/);
      expectNone(plain(await hookAsync('PreToolUse', idle.write('guarded.txt'), 'deny', IDLE, { keepOpen: true, env })));
      if (Date.now() - started > 5000) throw Error(`took ${Date.now() - started} ms`);
    });
    check('the real entry point waits five seconds for stdin to close, and no longer', () => equal(need().STDIN_DEADLINE_MS, 5000, 'STDIN_DEADLINE_MS'));

    await checkAsync('friction: twenty simultaneous invocations leave twenty intact records', async () => {
      const C = project('parallel');
      const c = inputs(C.root);
      const results = await Promise.all(Array.from({ length: 20 }, (_, n) => hookAsync('PreToolUse', { ...c.write(n % 2 ? 'guarded.txt' : `src/${n}.js`), agent_id: `agent-${n}` }, 'deny', C)));
      equal(results.map((r) => r.exitCode), Array.from({ length: 20 }, (_, n) => (n % 2 ? 2 : 0)), 'exit codes');
      const all = records(C);
      equal(all.length, 20, 'records');
      equal(new Set(all.map((r) => r.agent)).size, 20, 'distinct agents recorded');
      const totals = need().stats(C.audit);
      equal([totals.invocations, totals.denials, totals.unreadable_records], [20, 10, 0], 'totals');
    });

    // ==== the latency ceiling ================================================
    // Wall time of one spawn of the real hook.mjs, from before the process is
    // started to after it has exited: Node start-up, reading stdin, finding the
    // audit, the registry, the friction record. That is what Claude Code waits for.
    const timed = (at, input) => {
      const ms = [];
      for (let n = 0; n < TIMED_SPAWNS; n++) {
        const t0 = process.hrtime.bigint();
        const r = hook('PreToolUse', input, null, at);
        ms.push(Number(process.hrtime.bigint() - t0) / 1e6);
        if (r.exitCode !== 0 || r.stdout !== '') fail('the timed call was not a plain no-decision', r);
      }
      ms.sort((a, b) => a - b);
      return { median: (ms[TIMED_SPAWNS / 2 - 1] + ms[TIMED_SPAWNS / 2]) / 2, worst: ms[ms.length - 1] };
    };
    const within = (t) => { if (t.median > MEDIAN_CEILING_MS || t.worst > WORST_CEILING_MS) throw Error(`median ${t.median.toFixed(1)} ms (ceiling ${MEDIAN_CEILING_MS}), worst ${t.worst.toFixed(1)} ms (ceiling ${WORST_CEILING_MS})`); };
    check(`latency: ${TIMED_SPAWNS} spawns of the real hook.mjs in an active audit: median within ${MEDIAN_CEILING_MS} ms, worst within ${WORST_CEILING_MS} ms`, () => {
      const L = project('latency');
      const t = timed(L, inputs(L.root).write('src/a.js'));
      console.log(`      active audit: median ${t.median.toFixed(1)} ms, worst ${t.worst.toFixed(1)} ms, Node start-up included`);
      within(t);
      equal(records(L).length, TIMED_SPAWNS, 'records written while timed');
      const own = need().stats(L.audit);
      console.log(`      as the hook saw it: median ${own.hook_ms_median} ms, worst ${own.hook_ms_worst} ms from process start to its record`);
    });
    check(`latency: ${TIMED_SPAWNS} spawns with no active audit: median within ${MEDIAN_CEILING_MS} ms, worst within ${WORST_CEILING_MS} ms`, () => {
      const t = timed(IDLE, idle.write('src/a.js'));
      console.log(`      no audit:     median ${t.median.toFixed(1)} ms, worst ${t.worst.toFixed(1)} ms, Node start-up included`);
      within(t);
    });
    check('no active audit: still nothing written after every check above', () => equal(listing(IDLE.root), idleBefore, 'the idle project'));

    // ==== rule cases (one block per registered rule, added below) ============
    // Shape of a block, using a rule with id H2 as the example:
    //
    //   check('report mode: an edit to a source file DENIES', () =>
    //     expectDeny(hook('PreToolUse', preToolUse('Edit', { file_path: ..., old_string: 'a', new_string: 'b' })), /\[seatrial hook H2\]/));
    //   check('report mode: a ledger append in the audit directory gets NO DECISION', () =>
    //     expectNone(hook('PreToolUse', write('audit/raw-findings.jsonl', ...))));
    //   check('report mode: the same edit with no active audit gets NO DECISION', () =>
    //     expectNone(hook('PreToolUse', idle.preToolUse('Edit', { ... }), null, IDLE)));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const line = '─'.repeat(70);
  console.log(line);
  if (failures.length) {
    console.log(`${failures.length} failed, ${passed} passed`);
    process.exitCode = 1;
  } else {
    console.log(`${passed} hook checks passed`);
  }
}
