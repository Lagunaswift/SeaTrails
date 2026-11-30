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
//   node hook.mjs <Event>        hook JSON on stdin; Event is the hook event the
//                                registration binds: PreToolUse, PostToolUse or Stop
//
// Nothing here registers a hook. Running this file changes no Claude Code
// setting, and no install step wires it up yet.
//
// WHAT IT PRINTS AND EXITS WITH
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
// a hook here narrows what may run and never widens it.
//
// WHAT A FAULT DOES (fail closed)
//
//   stdin unreadable (empty, not JSON, not an object, no hook_event_name, a tool
//   event with no tool_name or a tool_input that is not an object)
//       PreToolUse    deny
//       PostToolUse   block (the tool has run; exit 2 tells the agent the record failed)
//       Stop          NOT blocked: exit 1, fault on stderr. Claude Code wrote that
//                     input and the agent cannot repair it; a block would spend
//                     continuations and enforce nothing.
//       other events  exit 1, fault on stderr
//       no Event argument, so the event is unknown: exit 2, fault on stderr
//   a rule throws, returns a Promise, returns "allow", returns a decision its
//   event does not take, gives no reason, or mutates its input
//       PreToolUse deny · PostToolUse block · Stop block
//   the registry is malformed, the Event argument disagrees with stdin, or there
//   is more than one argument
//       refused as above, on the event stdin names (on the Event argument when
//       stdin names an event the frame has no rules for)
//
// An unknown tool gets no decision. A rule runs only for the tool names it
// lists, so a tool nobody listed (an MCP tool, a tool added to Claude Code
// later) is not guarded until a rule lists it.
//
// What this file cannot do: it does not run when Claude Code cannot start it,
// when it times out, or when hooks are disabled. Those are registration
// matters ("onFailure": "block" on PreToolUse) and are recorded in ADR 0019.
//
// ADDING A RULE (one per limit; cases first, in ../test-hooks.mjs)
//
//   1. Append one object to RULES below:
//
//        { id: 'H2',                              // unique; printed in every reason
//          limit: 'Report mode: the audit changes no code',
//          event: 'PreToolUse',                   // a key of EVENTS
//          tools: ['Write', 'Edit'],              // exact tool names; tool events only
//          run(input, context) { … } }            // → null, or { decision, reason }
//
//   2. `run` is synchronous and reaches nothing but its two arguments.
//      input    the parsed hook JSON, frozen. Field tables: ADR 0019.
//      context  { fs, now, env } — node:fs or a stand-in, a clock returning a
//               Date, and the environment. Reach the disk, the time and the
//               environment through it and nowhere else, so the suite can feed
//               recorded input with a fixed clock and a fake or temporary disk.
//      return   null for no decision; { decision: 'deny' | 'ask', reason } on
//               PreToolUse; { decision: 'block', reason } on PostToolUse and Stop.
//   3. A PreToolUse rule decides and writes nothing: another hook or a permission
//      rule may still refuse the call it let through. Records belong in a
//      PostToolUse rule, which runs after the call succeeded.
//   4. A deny or block reason is read by the agent: say what was refused and
//      what to do instead. An ask reason is read by the operator, in the
//      permission prompt.
// =============================================================================

import * as nodeFs from 'node:fs';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const TAG = 'seatrial hook';

// The events the frame answers, and the decisions a rule may return on each,
// strictest first. `tool` events carry tool_name and tool_input and match rules
// by tool name.
export const EVENTS = {
  PreToolUse: { tool: true, decisions: ['deny', 'ask'] },
  PostToolUse: { tool: true, decisions: ['block'] },
  Stop: { tool: false, decisions: ['block'] },
};

// The registry. One object per limit, appended by the task that builds it.
export const RULES = [];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Every way a registry can be wrong, as text. Empty when it is well-formed.
export function registryFaults(rules) {
  if (!Array.isArray(rules)) return ['the registry is not an array'];
  const faults = [];
  const seen = new Set();
  rules.forEach((rule, i) => {
    if (!isObject(rule)) { faults.push(`entry ${i} is not an object`); return; }
    const name = text(rule.id) ? rule.id : `entry ${i}`;
    if (!text(rule.id) || !/^[A-Z][A-Z0-9-]*$/.test(rule.id)) faults.push(`${name} has no id of the form H1`);
    else if (seen.has(rule.id)) faults.push(`${name} is registered twice`);
    else seen.add(rule.id);
    if (!text(rule.limit)) faults.push(`${name} does not state the limit it holds`);
    if (typeof rule.run !== 'function') faults.push(`${name} has no run function`);
    if (!text(rule.event) || !has(EVENTS, rule.event)) { faults.push(`${name} names an event the frame does not handle (${String(rule.event)})`); return; }
    if (EVENTS[rule.event].tool) {
      if (!Array.isArray(rule.tools) || !rule.tools.length || !rule.tools.every(text)) faults.push(`${name} must list the tools it applies to`);
    } else if (rule.tools !== undefined) faults.push(`${name} lists tools on ${rule.event}, which has none`);
  });
  return faults;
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
function decisionFault(out, spec, event) {
  const allowed = `${spec.decisions.map((d) => `"${d}"`).join(' or ')} on ${event}, or nothing`;
  if (!isObject(out) || typeof out.then === 'function') return `the rule did not return a decision object (rules are synchronous); it may return ${allowed}`;
  if (!spec.decisions.includes(out.decision)) return `the rule returned ${JSON.stringify(out.decision)}; it may return ${allowed}`;
  if (!text(out.reason)) return `the rule returned "${out.decision}" with no reason`;
  return null;
}

// Run every rule registered for this event and tool. Returns
// { decision, reason, rules }: the strictest decision, the reasons of every
// rule that reached it (one line each, tagged with the rule id), and their ids.
// `decision` is null when no rule decided. A rule that fails counts as the
// strictest decision its event has.
export function evaluate(input, context, rules = RULES) {
  const event = input.hook_event_name;
  const spec = has(EVENTS, event) ? EVENTS[event] : null;
  if (!spec) return { decision: null, reason: '', rules: [] };
  freeze(input);
  const found = [];
  for (const rule of rules) {
    if (rule.event !== event) continue;
    if (spec.tool && !rule.tools.includes(input.tool_name)) continue;
    let out;
    let fault = null;
    try { out = rule.run(input, context); } catch (e) { fault = `the rule threw (${String(e && e.message ? e.message : e).split('\n')[0]})`; }
    if (!fault && (out === null || out === undefined)) continue;
    if (!fault) fault = decisionFault(out, spec, event);
    if (fault) found.push({ rule: rule.id, decision: spec.decisions[0], reason: `fail closed: ${fault}. The rule could not judge this, so it is refused. This is a fault in the rule, not in what you did: report it to the operator.` });
    else found.push({ rule: rule.id, decision: out.decision, reason: out.reason.trim() });
  }
  if (!found.length) return { decision: null, reason: '', rules: [] };
  const decision = spec.decisions.find((d) => found.some((f) => f.decision === d));
  const winners = found.filter((f) => f.decision === decision);
  return { decision, reason: winners.map((f) => `[${TAG} ${f.rule}] ${f.reason}`).join('\n'), rules: winners.map((f) => f.rule) };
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

// A fault in the frame, its input or its registration. `unreadable` is true
// when stdin itself could not be read, the one fault that does not block a Stop.
function refuse(event, fault, unreadable) {
  const handled = event !== null && has(EVENTS, event);
  if (handled && !(event === 'Stop' && unreadable)) {
    const subject = { PreToolUse: 'this tool call', PostToolUse: 'the record of this tool call', Stop: 'this stop' }[event];
    return respond(event, EVENTS[event].decisions[0], `[${TAG}] fail closed on ${event}: ${fault}. The guard could not judge ${subject}, so it is refused. This is a fault in the hook's input or registration, not in what you did: report it to the operator.`);
  }
  if (event === 'Stop') return { exitCode: 1, stdout: '', stderr: `[${TAG}] could not read the Stop input: ${fault}. The stop is not blocked: the agent cannot repair hook input, and a block here would enforce nothing.\n` };
  if (event === null) return { exitCode: 2, stdout: '', stderr: `[${TAG}] fail closed: ${fault}, and no event argument says what was being guarded. Register the hook as "hook.mjs <Event>".\n` };
  return { exitCode: 1, stdout: '', stderr: `[${TAG}] ${fault}. ${event} is an event with no rules here, so nothing is blocked.\n` };
}

export const defaultContext = () => ({ fs: nodeFs, now: () => new Date(), env: process.env });

// The whole pipeline as a function: arguments and stdin text in, exit code and
// the two streams out. No process state is read or written, and it does not
// throw: a failure inside the frame is refused like any other fault.
export function run({ args = [], stdin = '', rules = RULES, context = defaultContext() } = {}) {
  const declared = text(args[0]) ? args[0] : null;
  let event = declared !== null && has(EVENTS, declared) ? declared : null;
  try {
    const read = readInput(stdin, declared);
    if (read.fault) return refuse(read.event, read.fault, true);
    event = read.event;
    if (args.length > 1) return refuse(event, `hook.mjs takes one argument, the event name, and was given ${args.length}`, false);
    // stdin is Claude Code's account of what fired, so it decides which event is
    // refused. When it names an event with no rules here, the registration's
    // claim is the only thing left to guard, and the refusal falls on that.
    if (declared !== null && declared !== event) {
      return refuse(has(EVENTS, event) || !has(EVENTS, declared) ? event : declared, `the hook is registered for ${declared} but stdin names ${event}`, false);
    }
    if (!has(EVENTS, event)) return NONE;
    const faults = registryFaults(rules);
    if (faults.length) return refuse(event, `the rule registry is malformed (${faults.join('; ')})`, false);
    const outcome = evaluate(read.input, context, rules);
    return respond(event, outcome.decision, outcome.reason);
  } catch (e) {
    return refuse(event, `the frame itself failed (${String(e && e.message ? e.message : e).split('\n')[0]})`, false);
  }
}

// The process around run(): read stdin, write the answer, set the exit code.
// `rules` and `context` exist for the suite, which calls this from its own
// process with test-only rules. The entry point below passes neither.
export function cli({ rules = RULES, context = defaultContext(), args = process.argv.slice(2) } = {}) {
  let stdin = '';
  try { stdin = process.stdin.isTTY ? '' : nodeFs.readFileSync(0, 'utf8'); } catch { stdin = ''; }
  const result = run({ args, stdin, rules, context });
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
