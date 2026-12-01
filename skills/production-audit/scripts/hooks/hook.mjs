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
// hook.mjs — the one entry point for seatrial's Claude Code hooks
// -----------------------------------------------------------------------------
// The gate judges the artefacts an audit leaves. Some limits leave none: the
// violation exists only in the tool call that made it. This file is where such
// a limit is checked, at the call. Decision, limits and the hooks-reference
// facts relied on: docs/decisions/0019 in the seatrial repository.
//
//   node hook.mjs <Event>             hook JSON on stdin; Event is the hook event
//                                     the registration binds: PreToolUse,
//                                     PostToolUse or Stop
//   node hook.mjs stats <audit-dir>   print what the hooks cost that audit, as JSON
//
// Nothing here registers a hook. Running this file changes no Claude Code
// setting, and no install step wires it up yet.
//
// INERT OUTSIDE AN AUDIT
//
// Unless an audit is active this file answers every input, readable or not,
// with exit 0 and no output, and writes nothing. It still reads stdin to its
// end first, so the process that wrote it sees no broken pipe.
//
// An audit is active when a marker file named .seatrial-audit-active.json sits
// in the audit directory. The orchestrator writes it at Stage 0; the operator
// deletes it by hand when the engagement ends.
//
//   Where it is looked for   the project root and the directories directly
//                            inside it. An audit directory anywhere else leaves
//                            the hooks inert.
//   The project root         $CLAUDE_PROJECT_DIR; if that is unset, the working
//                            directory of this process. Never `cwd` from the
//                            hook input: it follows the agent's `cd`, and it
//                            cannot be read when stdin is malformed.
//   What the marker holds    a JSON object, by convention
//                            {"seatrial_audit": 1, "started_at": "<ISO 8601>"}.
//                            Existence is the switch. A damaged marker still
//                            marks the audit active.
//   Two markers              one project, one audit. With two the frame cannot
//                            tell which directory is the audit's and refuses
//                            every tool call until the operator removes one.
//
// While the marker exists the frame itself denies a Write or Edit of it, a
// Write that plants a second one, and a Bash or PowerShell command that names
// it, runs `git clean`, or removes or moves the audit directory or a directory
// above it. Matching a command is matching text: a glob, a variable, a `cd`
// first or another program that deletes is not caught. This protection is part
// of the frame. It is not a rule and does not count towards the ceiling.
//
// WHAT IT PRINTS AND EXITS WITH (an audit is active)
//
//   PreToolUse   deny         stdout {"hookSpecificOutput":{"hookEventName":"PreToolUse",
//                             "permissionDecision":"deny","permissionDecisionReason":…}}
//                             stderr the same reason                                exit 2
//                ask          stdout the same object with "ask"; stderr empty       exit 0
//                no decision  nothing                                               exit 0
//   PostToolUse  block        stdout {"decision":"block","reason":…}; stderr reason exit 2
//   Stop         block        stdout {"decision":"block","reason":…}; stderr reason exit 2
//   any          no decision  nothing                                               exit 0
//
// A refusal is sent twice on purpose. Exit 2 with stderr blocks even when
// something else has written to stdout and spoiled the JSON; the JSON carries
// the same reason in the documented decision field. "ask" has no exit-code
// form, so it alone depends on a clean stdout. The frame never prints "allow":
// a hook here narrows what may run and never widens it. The frame never asks
// either. A prompt comes only from a rule that returns "ask".
//
// WHAT A FAULT DOES (an audit is active)
//
//   stdin unreadable (empty, not JSON, not an object, no hook_event_name, a tool
//   event with no tool_name or a tool_input that is not an object, or not closed
//   within five seconds)
//       PreToolUse    deny
//       PostToolUse   block (the tool has run; exit 2 tells the agent the record failed)
//       Stop          NOT blocked: exit 1, fault on stderr. Claude Code wrote that
//                     input and the agent cannot repair it; a block would spend
//                     continuations and enforce nothing.
//       other events  exit 1, fault on stderr
//       no Event argument, so the event is unknown: exit 2, fault on stderr
//   a rule fails: it throws, returns a Promise, returns "allow", returns a
//   decision its event does not take, gives no reason, or mutates its input
//       direction 'closed' (a guard)     PreToolUse deny · PostToolUse block · Stop block
//       direction 'open' (a recorder)    nothing is blocked; the failure goes to
//                                        stderr and into the friction record,
//                                        which marks the run partial
//   the registry is malformed or over the ceiling, the Event argument disagrees
//   with stdin, or there is more than one argument
//       refused as a guard's failure, on the event stdin names (on the Event
//       argument when stdin names an event the frame has no rules for)
//   two markers
//       PreToolUse deny · PostToolUse block · Stop not blocked (exit 1)
//
// An unknown tool gets no decision. A rule runs only for the tool names it
// lists, so a tool nobody listed (an MCP tool, a tool added to Claude Code
// later) is not guarded until a rule lists it.
//
// What this file cannot do: it does not run when Claude Code cannot start it,
// when it times out, or when hooks are disabled. Those are registration
// matters ("onFailure": "block" on PreToolUse) and are recorded in ADR 0019.
//
// WHAT IT COSTS, AND HOW THAT IS COUNTED
//
// One process per event: every rule for an event runs inside this one
// invocation, so an event needs one registration and no rule needs its own.
// While an audit is active each invocation writes one small file to
// <audit-dir>/hook-friction/ and never rewrites or appends to a shared one, so
// any number of workers can run at once. A record is one JSON object:
//
//   { "v": 1, "at": "<ISO 8601>", "event", "tool", "agent", "decision",
//     "by": [rule ids, or "frame"], "partial": [recorders that failed],
//     "fault": text or null, "ms": time from process start to this record }
//
// `stats` adds them up: invocations, denials, blocks, prompts, faults, recorder
// failures and hook time. The budget every rule is held to, asserted in
// ../test-hooks.mjs: an invocation finishes within 100 ms at the median and
// 500 ms at worst, Node start-up included.
//
// ADDING A RULE (cases first, in ../test-hooks.mjs)
//
//   1. Append one object to RULES below:
//
//        { id: 'H2',                              // the limit; printed in every reason
//          limit: 'Report mode: the audit changes no code',
//          event: 'PreToolUse',                   // a key of EVENTS
//          tools: ['Write', 'Edit'],              // exact tool names; tool events only
//          direction: 'closed',                   // 'closed' guard | 'open' recorder
//          run(input, context) { … } }            // → null, or { decision, reason }
//
//      A limit that needs a guard and a recorder registers twice under one id,
//      once per event. The registry holds at most eight limits. A ninth needs
//      an entry in the improvement memory showing a failure the eight did not stop.
//   2. `run` is synchronous and reaches nothing but its two arguments.
//      input    the parsed hook JSON, frozen. Field tables: ADR 0019.
//      context  { fs, now, env, cwd, audit } — node:fs or a stand-in, a clock
//               returning a Date, the environment, the process's working
//               directory, and the active audit: { root, dir, marker, info }.
//               Reach the disk, the time and the environment through it and
//               nowhere else, so the suite can feed recorded input with a
//               fixed clock and a fake or temporary disk.
//      return   a guard returns null, { decision: 'deny' | 'ask', reason } on
//               PreToolUse, or { decision: 'block', reason } on PostToolUse and
//               Stop. A recorder returns null.
//   3. A PreToolUse guard decides and writes nothing: another hook or a
//      permission rule may still refuse the call it let through. Records belong
//      in a PostToolUse recorder, which runs after the call succeeded.
//   4. A recorder writes one file per call into a directory of its own and
//      never appends to a shared log: hook processes run in parallel.
//   5. Stay inside the latency budget. A rule that needs more works from state
//      it stored earlier.
//   6. A deny or block reason is read by the agent: say what was refused and
//      what to do instead. An ask reason is read by the operator, in the
//      permission prompt.
// =============================================================================

import * as nodeFs from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import process from 'node:process';

const TAG = 'seatrial hook';

// The marker that makes an audit active, and the directory beside it that
// holds one friction record per invocation.
export const MARKER = '.seatrial-audit-active.json';
export const SPOOL = 'hook-friction';
// The ceiling on limits in the registry.
export const MAX_LIMITS = 8;
// How long the entry point waits for Claude Code to close stdin.
export const STDIN_DEADLINE_MS = 5000;
const DIRECTIONS = ['closed', 'open'];

// The events the frame answers, and the decisions a guard may return on each,
// strictest first. `tool` events carry tool_name and tool_input and match rules
// by tool name.
export const EVENTS = {
  PreToolUse: { tool: true, decisions: ['deny', 'ask'] },
  PostToolUse: { tool: true, decisions: ['block'] },
  Stop: { tool: false, decisions: ['block'] },
};

// The registry. One object per limit and event, appended by the task that builds it.
export const RULES = [];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const firstLine = (e) => String(e && e.message ? e.message : e).split('\n')[0];

// Every way a registry can be wrong, as text. Empty when it is well-formed.
export function registryFaults(rules) {
  if (!Array.isArray(rules)) return ['the registry is not an array'];
  const faults = [];
  const seen = new Set();
  const limits = new Set();
  rules.forEach((rule, i) => {
    if (!isObject(rule)) { faults.push(`entry ${i} is not an object`); return; }
    const name = text(rule.id) ? rule.id : `entry ${i}`;
    const idOk = text(rule.id) && /^[A-Z][A-Z0-9-]*$/.test(rule.id);
    if (!idOk) faults.push(`${name} has no id of the form H1`);
    else limits.add(rule.id);
    if (!text(rule.limit)) faults.push(`${name} does not state the limit it holds`);
    if (typeof rule.run !== 'function') faults.push(`${name} has no run function`);
    if (!DIRECTIONS.includes(rule.direction)) faults.push(`${name} does not state its failure direction ('closed' for a guard, 'open' for a recorder)`);
    if (!text(rule.event) || !has(EVENTS, rule.event)) { faults.push(`${name} names an event the frame does not handle (${String(rule.event)})`); return; }
    if (idOk) {
      const key = `${rule.id} ${rule.event}`;
      if (seen.has(key)) faults.push(`${name} is registered twice for ${rule.event}`);
      seen.add(key);
    }
    if (EVENTS[rule.event].tool) {
      if (!Array.isArray(rule.tools) || !rule.tools.length || !rule.tools.every(text)) faults.push(`${name} must list the tools it applies to`);
    } else if (rule.tools !== undefined) faults.push(`${name} lists tools on ${rule.event}, which has none`);
  });
  if (limits.size > MAX_LIMITS) faults.push(`the registry holds ${limits.size} limits and the ceiling is ${MAX_LIMITS}`);
  return faults;
}

// Is an audit active, and where. Reads the environment and the disk only:
// stdin plays no part, so the answer is the same when stdin is unreadable.
// Returns { active: false }, { active: true, root, dir, marker, info }, or
// { active: true, root, ambiguous: [dirs] } when two markers are found.
export function findAudit(context) {
  const base = text(context.env && context.env.CLAUDE_PROJECT_DIR) ? context.env.CLAUDE_PROJECT_DIR : context.cwd;
  if (!text(base)) return { active: false };
  const root = resolve(base);
  let names;
  try { names = context.fs.readdirSync(root); } catch { return { active: false }; }
  const dirs = [root, ...names.map(String).sort().map((n) => join(root, n))].filter((d) => context.fs.existsSync(join(d, MARKER)));
  if (!dirs.length) return { active: false };
  if (dirs.length > 1) return { active: true, root, ambiguous: dirs };
  const marker = join(dirs[0], MARKER);
  let info = null;
  try { info = JSON.parse(context.fs.readFileSync(marker, 'utf8')); } catch { /* existence is the switch */ }
  return { active: true, root, dir: dirs[0], marker, info: isObject(info) ? info : null };
}

// Parse and shape-check stdin. Returns { event, input } or { event, fault }.
// On a fault `event` is the best the frame knows: what stdin names when that
// much is readable, otherwise the Event argument, otherwise null.
export function readInput(stdin, declared = null) {
  if (typeof stdin !== 'string' || stdin.trim() === '') return { event: declared, fault: 'stdin is empty' };
  let input;
  try { input = JSON.parse(stdin); } catch { return { event: declared, fault: 'stdin is not JSON' }; }
  if (!isObject(input)) return { event: declared, fault: 'stdin is not a JSON object' };
  const event = input.hook_event_name;
  if (!text(event)) return { event: declared, fault: 'stdin has no hook_event_name' };
  if (has(EVENTS, event) && EVENTS[event].tool) {
    if (!text(input.tool_name)) return { event, fault: 'stdin has no tool_name' };
    if (!isObject(input.tool_input)) return { event, fault: 'tool_input is not an object' };
  }
  return { event, input };
}

const freeze = (v) => {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(freeze); }
  return v;
};

// Why a rule's return value cannot be used, or null when it can.
function decisionFault(out, spec, event, direction) {
  if (direction === 'open') return `a recorder returns nothing, and this one returned ${isObject(out) ? JSON.stringify(out.decision) : typeof out}`;
  const allowed = `${spec.decisions.map((d) => `"${d}"`).join(' or ')} on ${event}, or nothing`;
  if (!isObject(out) || typeof out.then === 'function') return `the rule did not return a decision object (rules are synchronous); it may return ${allowed}`;
  if (!spec.decisions.includes(out.decision)) return `the rule returned ${JSON.stringify(out.decision)}; it may return ${allowed}`;
  if (!text(out.reason)) return `the rule returned "${out.decision}" with no reason`;
  return null;
}

// Run every rule registered for this event and tool. Returns
// { decision, reason, rules, partial }: the strictest decision, the reasons of
// every rule that reached it (one line each, tagged with the rule id), their
// ids, and the recorders that failed. `decision` is null when no rule decided.
// A guard that fails counts as the strictest decision its event has. A recorder
// that fails decides nothing and is listed in `partial`.
export function evaluate(input, context, rules = RULES) {
  const event = input.hook_event_name;
  const spec = has(EVENTS, event) ? EVENTS[event] : null;
  const nothing = { decision: null, reason: '', rules: [], partial: [] };
  if (!spec) return nothing;
  freeze(input);
  const found = [];
  const partial = [];
  for (const rule of rules) {
    if (rule.event !== event) continue;
    if (spec.tool && !rule.tools.includes(input.tool_name)) continue;
    let out;
    let fault = null;
    try { out = rule.run(input, context); } catch (e) { fault = `the rule threw (${firstLine(e)})`; }
    if (!fault && (out === null || out === undefined)) continue;
    if (!fault) fault = decisionFault(out, spec, event, rule.direction);
    if (fault && rule.direction === 'open') partial.push({ rule: rule.id, why: fault });
    else if (fault) found.push({ rule: rule.id, decision: spec.decisions[0], reason: `fail closed: ${fault}. The rule could not judge this, so it is refused. This is a fault in the rule, not in what you did: report it to the operator.` });
    else found.push({ rule: rule.id, decision: out.decision, reason: out.reason.trim() });
  }
  if (!found.length) return { ...nothing, partial };
  const decision = spec.decisions.find((d) => found.some((f) => f.decision === d));
  const winners = found.filter((f) => f.decision === decision);
  return { decision, reason: winners.map((f) => `[${TAG} ${f.rule}] ${f.reason}`).join('\n'), rules: winners.map((f) => f.rule), partial };
}

// The frame's own guard on the marker. Returns the reason to deny a PreToolUse
// call, or null. Commands are matched as text, one simple command at a time.
const REMOVERS = /^(?:rm|rmdir|mv|unlink|shred|del|erase|rd|ren|move|remove-item|ri|move-item|mi|rename-item|rni)$/i;
function markerFault(input, audit, context) {
  const stays = `The audit marker ${audit.marker} stays in place while the audit runs; the operator clears it by hand when the engagement ends.`;
  const tool = input.tool_name;
  const given = input.tool_input;
  if (tool === 'Write' || tool === 'Edit') {
    if (typeof given.file_path !== 'string') return null;
    if (given.file_path.replace(/\\/g, '/').split('/').pop() === MARKER) return `this call writes an audit marker. ${stays}`;
    try { if (context.fs.realpathSync(given.file_path) === context.fs.realpathSync(audit.marker)) return `this call writes the audit marker through a link. ${stays}`; } catch { /* a path that does not exist yet is not the marker */ }
    return null;
  }
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  if (typeof given.command !== 'string') return null;
  if (given.command.includes(MARKER)) return `this command names the audit marker. ${stays}`;
  if (/\bgit\s+clean\b/.test(given.command)) return `git clean removes untracked files, the audit marker among them. ${stays}`;
  const cwd = text(input.cwd) ? input.cwd : context.cwd;
  const real = (p) => { try { return context.fs.realpathSync(p); } catch { return p; } };
  const audits = [audit.dir, real(audit.dir)];
  for (const simple of given.command.split(/[;&|\n]+/)) {
    const tokens = simple.split(/[\s()<>`'"{}]+/).filter(Boolean);
    if (!tokens.some((t) => REMOVERS.test(t))) continue;
    for (const token of tokens) {
      if (token.startsWith('-') || REMOVERS.test(token)) continue;
      const target = resolve(cwd, token);
      for (const t of [target, real(target)]) {
        if (audits.some((a) => a === t || a.startsWith(t.endsWith(sep) ? t : t + sep))) return `this command removes or moves the audit directory or a directory above it, and the audit marker with it. ${stays}`;
      }
    }
  }
  return null;
}

const NONE = { exitCode: 0, stdout: '', stderr: '' };

// A decision as Claude Code reads it: { exitCode, stdout, stderr }.
export function respond(event, decision, reason) {
  if (decision === null) return NONE;
  if (event === 'PreToolUse' && (decision === 'deny' || decision === 'ask')) {
    const stdout = `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } })}\n`;
    return decision === 'deny' ? { exitCode: 2, stdout, stderr: `${reason}\n` } : { exitCode: 0, stdout, stderr: '' };
  }
  if ((event === 'PostToolUse' || event === 'Stop') && decision === 'block') {
    return { exitCode: 2, stdout: `${JSON.stringify({ decision: 'block', reason })}\n`, stderr: `${reason}\n` };
  }
  throw Error(`no output form for "${decision}" on ${event}`);
}

// A fault in the frame, its input or its registration. Returns the answer and
// the decision it amounts to. `leaveStop` is true for the faults that do not
// block a Stop: the agent can do nothing about them.
function refuse(event, fault, leaveStop) {
  const handled = event !== null && has(EVENTS, event);
  if (handled && !(event === 'Stop' && leaveStop)) {
    const subject = { PreToolUse: 'this tool call', PostToolUse: 'the record of this tool call', Stop: 'this stop' }[event];
    const decision = EVENTS[event].decisions[0];
    return { decision, out: respond(event, decision, `[${TAG}] fail closed on ${event}: ${fault}. The guard could not judge ${subject}, so it is refused. This is a fault in the hook's input or registration, not in what you did: report it to the operator.`) };
  }
  if (event === 'Stop') return { decision: null, out: { exitCode: 1, stdout: '', stderr: `[${TAG}] fault on Stop: ${fault}. The stop is not blocked: the agent cannot repair this, and a block here would enforce nothing.\n` } };
  if (event === null) return { decision: null, out: { exitCode: 2, stdout: '', stderr: `[${TAG}] fail closed: ${fault}, and no event argument says what was being guarded. Register the hook as "hook.mjs <Event>".\n` } };
  return { decision: null, out: { exitCode: 1, stdout: '', stderr: `[${TAG}] ${fault}. ${event} is an event with no rules here, so nothing is blocked.\n` } };
}

const workingDirectory = () => { try { return process.cwd(); } catch { return ''; } };
export const defaultContext = () => ({
  fs: nodeFs,
  now: () => new Date(),
  env: process.env,
  cwd: workingDirectory(),
  // Milliseconds since this process started, Node start-up included.
  elapsed: () => performance.now(),
  // Distinct for every process, with no coordination between them.
  unique: () => `${process.pid}-${randomBytes(6).toString('hex')}`,
});

// One friction record per invocation, in a file of its own. Never read, never
// appended to, never locked: parallel hook processes cannot collide. A record
// that cannot be written changes no decision.
function record(out, note, audit, context) {
  try {
    const dir = join(audit.dir, SPOOL);
    const at = context.now().toISOString();
    context.fs.mkdirSync(dir, { recursive: true });
    context.fs.writeFileSync(join(dir, `${at.replace(/[^0-9]/g, '')}-${context.unique()}.json`), `${JSON.stringify({ v: 1, at, ...note, ms: Math.round(context.elapsed() * 10) / 10 })}\n`, { flag: 'wx' });
    return out;
  } catch (e) {
    return { ...out, stderr: `${out.stderr}[${TAG}] the friction record was not written (${firstLine(e)}); the decision stands.\n` };
  }
}

// What the hooks cost one audit, added up from its friction records.
export function stats(auditDir, fs = nodeFs) {
  const totals = { audit_dir: resolve(auditDir), invocations: 0, denials: 0, blocks: 0, prompts: 0, faults: 0, recorder_failures: 0, unreadable_records: 0, hook_ms_total: 0, hook_ms_median: 0, hook_ms_worst: 0 };
  let names;
  try { names = fs.readdirSync(join(totals.audit_dir, SPOOL)).map(String).filter((n) => n.endsWith('.json')); } catch { return totals; }
  const ms = [];
  for (const name of names) {
    let r = null;
    try { r = JSON.parse(fs.readFileSync(join(totals.audit_dir, SPOOL, name), 'utf8')); } catch { /* counted below */ }
    if (!isObject(r) || r.v !== 1 || typeof r.ms !== 'number') { totals.unreadable_records++; continue; }
    totals.invocations++;
    if (r.decision === 'deny') totals.denials++;
    if (r.decision === 'block') totals.blocks++;
    if (r.decision === 'ask') totals.prompts++;
    if (r.fault) totals.faults++;
    if (Array.isArray(r.partial)) totals.recorder_failures += r.partial.length;
    ms.push(r.ms);
  }
  if (ms.length) {
    ms.sort((a, b) => a - b);
    const mid = ms.length >> 1;
    const tenth = (n) => Math.round(n * 10) / 10;
    totals.hook_ms_total = tenth(ms.reduce((a, b) => a + b, 0));
    totals.hook_ms_median = tenth(ms.length % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2);
    totals.hook_ms_worst = ms[ms.length - 1];
  }
  return totals;
}

// The whole pipeline as a function: arguments and stdin text in, exit code and
// the two streams out. It does not throw: a failure inside the frame is refused
// like any other fault. With no active audit it returns no decision for every
// input and touches nothing.
export function run({ args = [], stdin = '', stdinFault = null, rules = RULES, context } = {}) {
  const ctx = { ...defaultContext(), ...(context || {}) };
  let audit;
  try { audit = findAudit(ctx); } catch { audit = { active: false }; }
  if (!audit.active) return NONE;

  const declared = text(args[0]) ? args[0] : null;
  let event = declared !== null && has(EVENTS, declared) ? declared : null;
  const note = { event, tool: null, agent: null, decision: null, by: [], partial: [], fault: null };
  const faulted = (on, fault, leaveStop) => {
    const refused = refuse(on, fault, leaveStop);
    Object.assign(note, { event: on, decision: refused.decision, by: refused.decision ? ['frame'] : [], fault });
    return refused.out;
  };
  let out;
  try {
    out = (() => {
      const read = stdinFault ? { event: declared, fault: stdinFault } : readInput(stdin, declared);
      if (audit.ambiguous) return faulted(read.event, `two audit markers in one project (${audit.ambiguous.join(' and ')}); the operator removes one`, true);
      if (read.fault) return faulted(read.event, read.fault, true);
      event = read.event;
      Object.assign(note, { event, tool: text(read.input.tool_name) ? read.input.tool_name : null, agent: text(read.input.agent_id) ? read.input.agent_id : null });
      if (args.length > 1) return faulted(event, `hook.mjs takes one argument, the event name, and was given ${args.length}`, false);
      // stdin is Claude Code's account of what fired, so it decides which event is
      // refused. When it names an event with no rules here, the registration's
      // claim is the only thing left to guard, and the refusal falls on that.
      if (declared !== null && declared !== event) {
        return faulted(has(EVENTS, event) || !has(EVENTS, declared) ? event : declared, `the hook is registered for ${declared} but stdin names ${event}`, false);
      }
      if (!has(EVENTS, event)) return NONE;
      const faults = registryFaults(rules);
      if (faults.length) return faulted(event, `the rule registry is malformed (${faults.join('; ')})`, false);
      const outcome = evaluate(read.input, { ...ctx, audit: { root: audit.root, dir: audit.dir, marker: audit.marker, info: audit.info } }, rules);
      let { decision, reason } = outcome;
      note.by = [...outcome.rules];
      const guarded = event === 'PreToolUse' ? markerFault(read.input, audit, ctx) : null;
      if (guarded) {
        reason = `[${TAG}] ${guarded}${decision === 'deny' ? `\n${reason}` : ''}`;
        note.by = ['frame', ...(decision === 'deny' ? outcome.rules : [])];
        decision = 'deny';
      }
      note.decision = decision;
      note.partial = outcome.partial.map((p) => p.rule);
      const answer = respond(event, decision, reason);
      const partial = outcome.partial.map((p) => `[${TAG} ${p.rule}] the recorder failed: ${p.why}. Nothing is blocked. This audit run is partial: what the recorder would have recorded for this call is missing.\n`).join('');
      return partial ? { ...answer, stderr: answer.stderr + partial } : answer;
    })();
  } catch (e) {
    out = faulted(event, `the frame itself failed (${firstLine(e)})`, false);
  }
  // Two markers: there is no single audit directory to record into.
  return audit.ambiguous ? out : record(out, note, audit, ctx);
}

// All of stdin, read as it arrives. Claude Code starts the process and writes
// the input afterwards, so a single synchronous read can find the pipe empty
// and would then refuse a call it never saw. Reading to the end also holds when
// no audit is active: exiting early breaks the writer's pipe. A stdin that is
// never closed is given up on at the deadline and treated as unreadable.
function readStdin(deadlineMs) {
  return new Promise((done) => {
    const input = process.stdin;
    if (input.isTTY) { done({ stdin: '' }); return; }
    let data = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.destroy();
      done(result);
    };
    const timer = setTimeout(() => finish({ stdin: '', stdinFault: `stdin was not closed within ${deadlineMs} ms` }), deadlineMs);
    input.setEncoding('utf8');
    input.on('data', (chunk) => { data += chunk; });
    input.on('end', () => finish({ stdin: data }));
    input.on('error', () => finish({ stdin: '' }));
  });
}

// The process around run(): read stdin, write the answer, set the exit code.
// `rules`, `context` and `stdinDeadlineMs` exist for the suite, which calls this
// from its own process with test-only rules. The entry point below passes none.
export async function cli({ rules = RULES, context, args = process.argv.slice(2), stdinDeadlineMs = STDIN_DEADLINE_MS } = {}) {
  if (args[0] === 'stats') {
    if (args.length !== 2 || !text(args[1])) { process.stderr.write('usage: hook.mjs stats <audit-dir>\n'); process.exitCode = 2; return; }
    process.stdout.write(`${JSON.stringify(stats(args[1]))}\n`);
    return;
  }
  const result = run({ args, ...(await readStdin(stdinDeadlineMs)), rules, context });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}

// Run only as the entry point, never on import. Both paths are resolved through
// symlinks: a hook started through a linked skills directory that compared the
// raw paths would decide it had been imported, print nothing and exit 0. If the
// paths cannot be resolved at all, answer the call: silence is the unsafe side.
function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return nodeFs.realpathSync(process.argv[1]) === nodeFs.realpathSync(fileURLToPath(import.meta.url)); } catch { return true; }
}
if (isEntryPoint()) cli();
