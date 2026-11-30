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
// Three ways to drive the frame, cheapest first (helpers defined in suite()):
//
//   run(event, input, ruleset, context)   the whole pipeline as a function, no
//                                          process: hook.mjs's run() with an
//                                          injected context. A null ruleset
//                                          means the shipped registry.
//   hook(event, input)                     spawns the real hook.mjs with the
//                                          shipped registry
//   hook(event, input, 'ruleset')          spawns this file as the hook process
//                                          (--as-hook) with a test-only ruleset,
//                                          through the same cli() the real entry
//                                          uses. hook.mjs has no switch that
//                                          loads rules from outside itself.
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
//      temp directory and the real node:fs when the rule is mostly file handling.
//
// Name them the house way: `<attack>: <what the call did> DENIES` and
// `<the legitimate call> gets NO DECISION`. To show a case locks its rule,
// delete the rule's check in a scratch copy of scripts/ and watch the case flip.
// =============================================================================

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';

const SELF = fileURLToPath(import.meta.url);
const HOOK = fileURLToPath(new URL('./hooks/hook.mjs', import.meta.url));

// Loaded dynamically so that a missing or broken hook.mjs fails every check by
// name instead of ending the suite at its first line.
let frame = null;
let loadError = null;
try { frame = await import(pathToFileURL(HOOK).href); } catch (e) { loadError = e; }
const need = () => { if (!frame) throw Error(`hook.mjs did not load: ${String(loadError && loadError.message).split('\n')[0]}`); return frame; };

// ---- test-only rules ---------------------------------------------------------
// Each ruleset stands in for the registry. Ids start with T so no reason they
// produce can be mistaken for a shipped rule's.
const denyGuarded = { id: 'T-DENY', limit: 'test: one guarded file', event: 'PreToolUse', tools: ['Write', 'Edit'],
  run: (input) => (input.tool_input.file_path.replace(/\\/g, '/').endsWith('/guarded.txt')
    ? { decision: 'deny', reason: 'guarded.txt is not written by hand' } : null) };
const askProbe = { id: 'T-ASK', limit: 'test: probes need the operator', event: 'PreToolUse', tools: ['Bash'],
  run: (input) => (/\bprobe\b/.test(input.tool_input.command) ? { decision: 'ask', reason: 'this command runs a probe' } : null) };
const stopUnfinished = { id: 'T-STOP', limit: 'test: no stop while a marker file exists', event: 'Stop',
  run: (input, context) => (context.fs.existsSync(join(input.cwd, 'unfinished')) ? { decision: 'block', reason: 'the unfinished marker is still present' } : null) };
const recordRead = { id: 'T-POST', limit: 'test: reads are logged with the injected clock', event: 'PostToolUse', tools: ['Read'],
  run: (input, context) => {
    context.fs.appendFileSync(join(input.cwd, 'reads.log'), `${context.now().toISOString()} ${input.agent_id || 'main'} ${input.tool_input.file_path}\n`);
    return null;
  } };
const rule = (id, event, run, tools) => ({ id, limit: `test: ${id}`, event, ...(tools ? { tools } : {}), run });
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
};

// ---- this file as the hook process -------------------------------------------
if (process.argv[2] === '--as-hook') {
  const rules = RULESETS[process.argv[3]];
  if (!rules || !frame) { process.stderr.write(`test driver: no ruleset "${process.argv[3]}" or hook.mjs did not load\n`); process.exit(70); }
  frame.cli({ rules, args: process.argv.slice(4) });
} else {
  await suite();
}

async function suite() {
  // ---- reference-shaped input (hooks reference, read 2026-11-30) ------------
  const dir = mkdtempSync(join(tmpdir(), 'seatrial-hooks-'));
  const common = { session_id: 'abc123', transcript_path: join(dir, 'transcript.jsonl'), cwd: dir, permission_mode: 'default' };
  const preToolUse = (tool, toolInput, extra = {}) => ({ ...common, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, tool_use_id: 'toolu_01TEST', ...extra });
  const postToolUse = (tool, toolInput, toolResponse, extra = {}) => ({ ...common, hook_event_name: 'PostToolUse', tool_name: tool, tool_input: toolInput, tool_response: toolResponse, tool_use_id: 'toolu_01TEST', duration_ms: 12, ...extra });
  const stop = (extra = {}) => ({ ...common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [], session_crons: [], ...extra });
  const write = (file, content = 'x') => preToolUse('Write', { file_path: join(dir, file), content });
  // A subagent's call carries agent_id and agent_type; the main session's does not.
  const inSubagent = { agent_id: 'agent-def456', agent_type: 'general-purpose' };

  // ---- drivers --------------------------------------------------------------
  const text = (input) => (typeof input === 'string' ? input : JSON.stringify(input));
  const spawned = (argv, input) => {
    const r = spawnSync(process.execPath, argv, { input: text(input), encoding: 'utf8' });
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  // Real process. With a ruleset name the hook process is this file (--as-hook).
  const hook = (event, input, ruleset) => spawned(ruleset ? [SELF, '--as-hook', ruleset, ...(event ? [event] : [])] : [HOOK, ...(event ? [event] : [])], input);
  // Same pipeline, no process.
  const run = (event, input, ruleset, context) => need().run({ args: event ? [event] : [], stdin: text(input), ...(ruleset ? { rules: RULESETS[ruleset] } : {}), ...(context ? { context } : {}) });
  // A context with nothing real in it: named files, a fixed clock, a given environment.
  const fakeContext = ({ files = {}, now = '2026-11-30T12:00:00.000Z', env = {} } = {}) => ({
    fs: {
      existsSync: (p) => Object.prototype.hasOwnProperty.call(files, p),
      readFileSync: (p) => { if (!Object.prototype.hasOwnProperty.call(files, p)) throw Object.assign(Error(`ENOENT: ${p}`), { code: 'ENOENT' }); return files[p]; },
      appendFileSync: (p, data) => { files[p] = (files[p] || '') + data; },
    },
    now: () => new Date(now),
    env,
    files,
  });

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

  // ---- runner ---------------------------------------------------------------
  let passed = 0;
  const failures = [];
  const check = (name, fn) => {
    try { fn(); passed++; console.log(`✔  ${name}`); } catch (e) { failures.push(name); console.log(`✖  ${name}\n      ${e.message}`); }
  };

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

    // ==== rule cases (one block per registered rule, added below) ============
    // Shape of a block, using a rule with id H2 as the example:
    //
    //   check('report mode: an edit to a source file DENIES', () =>
    //     expectDeny(hook('PreToolUse', preToolUse('Edit', { file_path: ..., old_string: 'a', new_string: 'b' })), /\[seatrial hook H2\]/));
    //   check('report mode: a ledger append in the audit directory gets NO DECISION', () =>
    //     expectNone(hook('PreToolUse', write('audit/raw-findings.jsonl', ...))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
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
