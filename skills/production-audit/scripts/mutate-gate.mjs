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
// mutate-gate.mjs — the mutation check for the integrity gate
// -----------------------------------------------------------------------------
// The suite's claim is that weakening the harness flips a test. This script
// measures that claim for one kind of weakening: a refusal deleted. It copies this
// directory to a temporary one, removes one refusal from audit-check.mjs or
// observation.mjs, runs the suites against the copy, and reports every removal
// that no suite noticed. The directory it checks is never written.
//
// What a mutant is: one copy of the gate with exactly one refusal removed.
// There are two units, and a run uses both.
//
//   function   A check function returns on its first line. In audit-check.mjs:
//              every top-level check*. In observation.mjs: every top-level
//              check*, claims* and validate*.
//   site       One place a refusal is raised stops raising it. The condition
//              and the control flow around it stay. A site is a call to fail()
//              or to a one-line wrapper around it (problem(), invalid()), a
//              `throw Error(...)`, or a `return true` inside a claims* function.
//
// The function unit alone is not enough. A function holding six rules is
// killed as soon as one of them has a case, and the other five can have none.
// The reasoning-note rule found by hand on 2026-11-30 was such a line.
//
// What judges a mutant: run-tests.mjs, test-observation.mjs and
// test-assurance.mjs, for both files, because each of the three spawns the
// gate. A mutant is killed when one of them fails and survives when none does.
// test-benchmark.mjs is not run: it loads neither file.
//
// Which runs are skipped. Before the sweep, a copy in which every site records
// that it fired runs each suite once. A site that never fires in a suite
// behaves the same with or without its refusal on every input that suite
// holds, so the mutant is not run against that suite, and a site that fires in
// none survives without a run. Function mutants run all three suites.
// --every-suite skips nothing; it exists to check this paragraph, and the two
// modes are expected to name the same survivors.
//
// What a survivor is: a refusal whose removal flipped nothing. The record
// gives each one a kind.
//
//   shadowed      A suite trips it and no result depends on it: every input
//                 that trips it trips another refusal too, or the assertion
//                 accepts either. A case with failureIncludes locks it.
//   unlocked      No suite trips it. It needs a failing case and the nearest
//                 passing one (harness-dev).
//   unreachable   No suite trips it, and the record argues that no input can.
//
// A function mutant counts as tripped when any site inside the function is.
//
// mutation-survivors.json, beside this script, records each known survivor
// with its kind and a reason. The run fails on a survivor that is not
// recorded, on a recorded survivor that a suite now kills, on a record that
// names no mutant, and on a kind that disagrees with what the suites trip.
// An entry is deleted when its case lands, or the run stays red.
//
// What this does not check. assurance.mjs is not mutated: its refusals are
// outside this check's scope and test-assurance.mjs is their only lock.
// warn() sites are not mutated: a warning gates nothing. A loosened
// condition, a changed constant, or an entry removed from a table (a slop
// pattern, a lens) is a weakening this tool does not make. A killed mutant
// shows that some case depends on the refusal, not that its boundary is
// tested.
//
// Usage:
//   node mutate-gate.mjs [--scripts <dir>] [--survivors <file>] [--jobs <n>]
//                        [--filter <text>] [--every-suite] [--list] [--json]
//
//   --scripts      the scripts directory to check (default: this directory)
//   --survivors    the survivor record (default: <scripts>/mutation-survivors.json)
//   --jobs         copies run at once (default: the processors available)
//   --filter       run only mutants whose "file function site" contains the text
//   --every-suite  run every mutant against every suite, skipping nothing
//   --list         print the mutants, check the record against them, run nothing
//
// Exit codes:
//   0  every mutant was killed, or every survivor is recorded with the right
//      kind and every record still names a survivor
//   1  a new survivor, a recorded survivor that is now killed, a record that
//      names no mutant, or a recorded kind the suites contradict
//   2  could not judge: bad input, no mutants found, a suite that fails on the
//      unchanged copy, a mutant that does not parse, or a suite that hung
//
// Pure Node, zero dependencies, Node 16+ like the gate: nothing here needs a
// later one (os.availableParallelism is used where it exists). A stopped suite
// is killed as a process group, which is a POSIX call.
// =============================================================================

import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, statSync, rmSync, existsSync, copyFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const SUITES = ['run-tests.mjs', 'test-observation.mjs', 'test-assurance.mjs'];
// `order` puts the suite most likely to kill first.
const TARGETS = [
  { file: 'audit-check.mjs', functions: /^check[A-Z]/, order: ['run-tests.mjs', 'test-observation.mjs', 'test-assurance.mjs'] },
  { file: 'observation.mjs', functions: /^(?:check|claims|validate)[A-Z]/, order: ['test-observation.mjs', 'run-tests.mjs', 'test-assurance.mjs'] },
];
const KINDS = ['shadowed', 'unlocked', 'unreachable'];
const RECORD_FORMAT = 'seatrial-mutation-survivors/1';
const SITE_TEXT = 120;
// A suite run under a mutant is abandoned, and the sweep ends "could not
// judge", when it takes this many times as long as the slowest suite took on
// the unchanged copies with every job busy. This is a guard against a mutant
// that never returns, not a budget: in three full sweeps on 2026-12-01 (4 cores,
// Node 22) the slowest suite run that completed under a mutant took 1.08, 1.06
// and 1.04 times as long as the slowest control run. Each run prints its own figure.
const HANG_FACTOR = 10;

class CannotJudge extends Error {}

// ---- arguments ----------------------------------------------------------------
function parseArgs(argv) {
  const out = { json: false, list: false, everySuite: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--list') out.list = true;
    else if (a === '--every-suite') out.everySuite = true;
    else if (['--scripts', '--survivors', '--jobs', '--filter'].includes(a)) {
      if (argv[i + 1] == null) throw new CannotJudge(`${a} requires a value`);
      out[a.slice(2)] = argv[++i];
    } else throw new CannotJudge(`unknown option ${a}`);
  }
  out.scripts = resolve(out.scripts || dirname(fileURLToPath(import.meta.url)));
  out.survivors = resolve(out.survivors || join(out.scripts, 'mutation-survivors.json'));
  out.jobs = out.jobs == null ? (os.availableParallelism?.() ?? os.cpus().length) : Number(out.jobs);
  if (!Number.isSafeInteger(out.jobs) || out.jobs < 1) throw new CannotJudge('--jobs must be a positive integer');
  return out;
}

// ---- mutants --------------------------------------------------------------------
// The gate files keep every top-level function at column 0 and close it with a
// lone "}" at column 0. The scan relies on that layout and refuses a file that
// departs from it where a function is to be mutated.
function mutantsOf(target, src) {
  const lines = src.split('\n');
  const owner = new Array(lines.length).fill('(top level)');
  const mutants = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].match(/^(?:export )?(?:async )?function (\w+)\(/);
    if (!start) continue;
    let end = i;
    if (/\{\s*$/.test(lines[i]) || !/\}\s*$/.test(lines[i])) { end = i + 1; while (end < lines.length && lines[end] !== '}') end++; }
    if (end >= lines.length) throw new CannotJudge(`${target.file}:${i + 1}: function ${start[1]} has no closing brace at column 0`);
    for (let k = i; k <= end; k++) owner[k] = start[1];
    if (target.functions.test(start[1])) {
      if (!/\{\s*$/.test(lines[i])) throw new CannotJudge(`${target.file}:${i + 1}: function ${start[1]} does not open its body on its first line`);
      mutants.push({ unit: 'function', in: start[1], site: '(whole function)', at: i });
    }
  }
  // fail() and any one-line arrow wrapper around it report a failure.
  const reporters = ['fail'];
  for (const line of lines) {
    const wrapper = line.match(/^\s*const (\w+) = \([^)]*\) => .*\bfail\(/);
    if (wrapper) reporters.push(wrapper[1]);
  }
  // `removed` is the mutant. `reached` keeps the refusal and records that it fired.
  const forms = [
    { re: new RegExp(`\\b(${reporters.join('|')})\\(`, 'g'), where: () => true, removed: () => 'void (', reached: (m, hit) => `(${hit}, ${m[1]})(` },
    { re: /\bthrow (new )?Error\(/g, where: () => true, removed: () => 'void (', reached: (m, hit) => `throw ${m[1] || ''}(${hit}, Error)(` },
    { re: /\breturn true;/g, where: (fn) => /^claims[A-Z]/.test(fn), removed: () => 'void 0;', reached: (m, hit) => `return (${hit}, true);` },
  ];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(?:\/\/|\/\*|\*)/.test(lines[i])) continue; // a refusal written in a comment is not one
    const found = [];
    for (const form of forms) {
      if (!form.where(owner[i])) continue;
      for (const m of lines[i].matchAll(form.re)) found.push({ col: m.index, len: m[0].length, removed: form.removed(m), probe: (hit) => form.reached(m, hit) });
    }
    for (const f of found.sort((a, b) => a.col - b.col)) mutants.push({ unit: 'site', in: owner[i], site: lines[i].slice(f.col).trim().slice(0, SITE_TEXT), at: i, ...f });
  }
  // Two sites with the same text in one function are told apart by their order.
  const seen = new Map();
  for (const m of mutants) {
    const key = `${m.unit}\n${m.in}\n${m.site}`;
    seen.set(key, (seen.get(key) || 0) + 1);
    if (seen.get(key) > 1) m.site = `${m.site} #${seen.get(key)}`;
    m.file = target.file;
    m.line = m.at + 1;
  }
  return mutants.sort((a, b) => a.at - b.at || (a.unit === 'function' ? -1 : b.unit === 'function' ? 1 : a.col - b.col));
}
const keyOf = (m) => `${m.file}\n${m.in}\n${m.site}`;
const splice = (line, edits) => edits.sort((a, b) => b.col - a.col).reduce((text, e) => text.slice(0, e.col) + e.to + text.slice(e.col + e.len), line);
function mutated(src, m) {
  const lines = src.split('\n');
  lines[m.at] = m.unit === 'function' ? `${lines[m.at]} return;` : splice(lines[m.at], [{ col: m.col, len: m.len, to: m.removed }]);
  return lines.join('\n');
}
// The gate with every site left in place and reporting that it ran. An import
// and a function declaration are hoisted, so both can sit at the end of the file.
function instrumented(src, sites, hitsPath) {
  const lines = src.split('\n');
  const byLine = new Map();
  for (const m of sites) byLine.set(m.at, [...(byLine.get(m.at) || []), { col: m.col, len: m.len, to: m.probe(`__mutateHit(${m.index})`) }]);
  for (const [at, edits] of byLine) lines[at] = splice(lines[at], edits);
  return `${lines.join('\n')}\nimport { appendFileSync as __mutateAppend } from 'node:fs';\nfunction __mutateHit(n) { __mutateAppend(${JSON.stringify(hitsPath)}, n + '\\n'); }\n`;
}

// ---- the survivor record ----------------------------------------------------------
function readRecord(path) {
  if (!existsSync(path)) return { entries: [], present: false };
  let parsed;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new CannotJudge(`${path}: not valid JSON (${e.message})`); }
  if (!parsed || parsed.format !== RECORD_FORMAT || !Array.isArray(parsed.survivors)) throw new CannotJudge(`${path}: expected { "format": "${RECORD_FORMAT}", "survivors": [...] }`);
  const text = (v) => typeof v === 'string' && v.trim().length > 0;
  const keys = new Set();
  for (const [i, e] of parsed.survivors.entries()) {
    const where = `${path}: survivors[${i}]`;
    if (!e || typeof e !== 'object') throw new CannotJudge(`${where} is not an object`);
    if (!TARGETS.some((t) => t.file === e.file)) throw new CannotJudge(`${where}: file must be one of ${TARGETS.map((t) => t.file).join(', ')}`);
    if (!text(e.in) || !text(e.site)) throw new CannotJudge(`${where}: "in" and "site" must name the mutant as this tool prints it`);
    if (!KINDS.includes(e.kind)) throw new CannotJudge(`${where}: kind must be one of ${KINDS.join(', ')}`);
    if (!text(e.reason)) throw new CannotJudge(`${where}: a recorded survivor needs a reason`);
    if (keys.has(keyOf(e))) throw new CannotJudge(`${where}: recorded twice`);
    keys.add(keyOf(e));
  }
  return { entries: parsed.survivors, present: true };
}

// ---- running a suite against a copy -------------------------------------------------
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const a = join(from, name), b = join(to, name);
    if (statSync(a).isDirectory()) copyTree(a, b); else copyFileSync(a, b);
  }
}
// A suite spawns the gate once per case. Each run is its own process group, so
// stopping a suite stops the gate it was waiting on as well.
const running = new Set();
function stop(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}
function run(command, args, options, limit, onOutput) {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(command, args, { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let out = '', err = '', timedOut = false;
    const timer = limit ? setTimeout(() => { timedOut = true; stop(child); }, limit) : null;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; if (onOutput) onOutput(out, child); });
    child.stderr.on('data', (d) => { if (err.length < 65536) err += d; });
    child.on('error', (e) => { err += String(e.message); });
    child.on('close', (code) => { if (timer) clearTimeout(timer); running.delete(child); done({ code, out, err, timedOut, ms: Date.now() - started }); });
  });
}
// A suite's temporary files land inside the work directory, so a suite stopped
// at its first failure leaves nothing behind once the work directory goes.
async function runSuite(work, slot, suite, limit) {
  const tmp = mkdtempSync(join(work, 'tmp-'));
  let cross = null;
  const res = await run(process.execPath, [join(slot, suite)], { cwd: slot, env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } }, limit, (out, child) => {
    if (cross) return;
    const m = out.match(/^✖\s+(.*)\n/m); // the first failed case decides; the rest of the suite is not needed
    if (m) { cross = m[1].trim(); stop(child); }
  });
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  const passed = res.code === 0 && !cross && !res.timedOut;
  const why = cross || (res.err.match(/^.*Error.*$/m) || [])[0]?.trim() || `exit ${res.code}`;
  return { passed, timedOut: res.timedOut, ms: res.ms, why: passed ? null : why.slice(0, 300) };
}
// Each slot is one copy; `work` takes the next item whenever its slot is free.
async function pool(slots, items, work) {
  let next = 0, fatal = null;
  await Promise.all(slots.map(async (slot) => {
    while (!fatal && next < items.length) {
      const index = next++;
      try { await work(slot, items[index], index); } catch (e) { fatal = fatal || e; }
    }
  }));
  if (fatal) throw fatal;
}

// ---- the sweep ------------------------------------------------------------------------
// `every` is all the mutants in the two files; `mutants` is the part to run.
// The trip run records every site, so a function's label does not depend on --filter.
async function sweep(args, every, mutants, originals, say) {
  const work = mkdtempSync(join(os.tmpdir(), 'seatrial-mutate-'));
  const interrupted = (signal) => {
    for (const child of running) stop(child);
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    console.error(`could not judge: stopped by ${signal}`);
    process.exit(2);
  };
  process.on('SIGINT', interrupted); process.on('SIGTERM', interrupted);
  try {
    const slots = Array.from({ length: args.jobs }, (_, i) => join(work, `slot-${i}`));
    for (const slot of slots) copyTree(args.scripts, slot);
    const restore = (slot) => { for (const t of TARGETS) writeFileSync(join(slot, t.file), originals[t.file]); };
    const plural = `${slots.length} unchanged cop${slots.length === 1 ? 'y' : 'ies'}`;
    // Every copy runs every suite at once, unchanged. This is the heaviest load
    // the sweep produces, so a suite that passes here does not fail later for
    // want of time. Run again after the sweep, it shows that no suite left
    // state in a copy that would fail a later run for a reason other than the
    // mutant.
    const control = async (when) => {
      const times = Object.fromEntries(SUITES.map((s) => [s, 0]));
      await Promise.all(slots.map(async (slot) => {
        for (const suite of SUITES) {
          const r = await runSuite(work, slot, suite, 0);
          if (!r.passed) throw new CannotJudge(`${suite} fails on the unchanged copy ${when} (${r.why}), with ${plural} running at once`);
          times[suite] = Math.max(times[suite], r.ms);
        }
      }));
      return times;
    };
    const controlMs = await control('before the sweep');
    const slowestControl = Math.max(...Object.values(controlMs));
    say(`control: ${plural} ran every suite at once and passed (${SUITES.map((s) => `${s} ${(controlMs[s] / 1000).toFixed(1)} s`).join(', ')})`);

    // Which sites does each suite trip? One run per suite of a copy that records it.
    const sites = every.filter((m) => m.unit === 'site');
    const trippedBy = Object.fromEntries(SUITES.map((s) => [s, new Set()]));
    await pool(slots, SUITES, async (slot, suite) => {
      const hits = join(work, `tripped-${suite}.txt`);
      try {
        for (const t of TARGETS) writeFileSync(join(slot, t.file), instrumented(originals[t.file], sites.filter((m) => m.file === t.file), hits));
        const r = await runSuite(work, slot, suite, 0);
        if (!r.passed) throw new CannotJudge(`${suite} fails on a second run in an unchanged copy that only records which sites it trips (${r.why}): the suite left state behind in its copy, or the recording changed the gate`);
        if (existsSync(hits)) for (const n of readFileSync(hits, 'utf8').split('\n').filter(Boolean)) trippedBy[suite].add(Number(n));
      } finally { restore(slot); }
    });
    for (const m of sites) m.tripped = SUITES.filter((s) => trippedBy[s].has(m.index));
    // A function is tripped by the suites that trip any site inside it.
    for (const m of every.filter((x) => x.unit === 'function')) {
      m.tripped = SUITES.filter((s) => sites.some((x) => x.file === m.file && x.in === m.in && x.tripped.includes(s)));
    }
    const chosen = mutants.filter((m) => m.unit === 'site'), untripped = chosen.filter((m) => !m.tripped.length).length;
    say(`trip: ${chosen.length - untripped} of ${chosen.length} sites are tripped by a suite; the other ${untripped} ${args.everySuite ? 'are run against every suite all the same (--every-suite)' : 'survive without a run'}`);

    const results = new Array(mutants.length);
    let done = 0, slowest = 0, runs = 0;
    await pool(slots, mutants, async (slot, m, index) => {
      const target = TARGETS.find((t) => t.file === m.file);
      const suites = target.order.filter((s) => args.everySuite || m.unit === 'function' || m.tripped.includes(s));
      const path = join(slot, m.file);
      let killedBy = null;
      try {
        if (suites.length) {
          writeFileSync(path, mutated(originals[m.file], m));
          const parse = await run(process.execPath, ['--check', path], {}, 0);
          if (parse.code !== 0) throw new CannotJudge(`mutant ${m.file}:${m.line} (${m.site}) does not parse; a syntax error is not a kill`);
        }
        for (const suite of suites) {
          const r = await runSuite(work, slot, suite, HANG_FACTOR * slowestControl);
          runs++;
          if (r.timedOut) throw new CannotJudge(`${suite} ran more than ${HANG_FACTOR} times as long as the slowest control run under mutant ${m.file}:${m.line} (${m.site})`);
          if (!r.passed) { killedBy = `${suite}: ${r.why}`; break; }
          slowest = Math.max(slowest, r.ms / slowestControl);
        }
      } finally { if (suites.length) writeFileSync(path, originals[m.file]); }
      results[index] = { file: m.file, line: m.line, unit: m.unit, in: m.in, site: m.site, tripped_by: m.tripped, killed_by: killedBy };
      if (++done % 25 === 0) say(`  … ${done}/${mutants.length} mutants, ${results.filter((r) => r && !r.killed_by).length} survived so far`);
    });
    for (const slot of slots) for (const t of TARGETS) {
      if (readFileSync(join(slot, t.file), 'utf8') !== originals[t.file]) throw new CannotJudge(`${t.file} was not restored in a copy`);
    }
    await control('after the sweep');
    return { results, controlMs, slowest, runs, jobs: slots.length };
  } finally {
    process.off('SIGINT', interrupted); process.off('SIGTERM', interrupted);
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

// ---- main -------------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv);
  const say = (line) => { if (!args.json) console.log(line); };
  const started = Date.now();
  const originals = {}, counts = [];
  let mutants = [];
  for (const target of TARGETS) {
    const path = join(args.scripts, target.file);
    if (!existsSync(path)) throw new CannotJudge(`${path} not found: --scripts must name a directory holding ${TARGETS.map((t) => t.file).join(' and ')}`);
    originals[target.file] = readFileSync(path, 'utf8');
    const found = mutantsOf(target, originals[target.file]);
    if (!found.length) throw new CannotJudge(`no mutants found in ${path}: the file's refusals are not where this tool looks`);
    counts.push(`${target.file}: ${found.filter((m) => m.unit === 'function').length} functions, ${found.filter((m) => m.unit === 'site').length} sites`);
    mutants.push(...found);
  }
  for (const suite of SUITES) if (!existsSync(join(args.scripts, suite))) throw new CannotJudge(`${join(args.scripts, suite)} not found`);
  const record = readRecord(args.survivors);
  const matches = (m) => !args.filter || `${m.file} ${m.in} ${m.site}`.includes(args.filter);
  const every = mutants;
  every.forEach((m, index) => { m.index = index; });
  mutants = every.filter(matches);
  const entries = record.entries.filter(matches);
  if (!mutants.length) throw new CannotJudge('no mutants match --filter');
  const known = new Set(mutants.map(keyOf));
  const unmatched = entries.filter((e) => !known.has(keyOf(e)));
  const printUnmatched = () => { for (const e of unmatched) console.log(`  RECORD WITHOUT A MUTANT  ${e.file}  ${e.in}  ${e.site}\n           the line changed or is gone; delete the entry, or record the site as this tool now prints it`); };

  say(`mutation check of ${args.scripts}`);
  say('a mutant removes one refusal: a check function returns at once, or one failure site stops failing');
  say(`${mutants.length} mutants${args.filter ? ` matching "${args.filter}"` : ''} (${counts.join('; ')})`);
  say(`judged by ${SUITES.join(', ')}${args.everySuite ? ', every mutant against every suite' : ''}; not mutated: assurance.mjs, warn() sites, conditions and tables`);
  say(record.present ? `survivor record: ${args.survivors} (${entries.length} entr${entries.length === 1 ? 'y' : 'ies'})` : `survivor record: none at ${args.survivors}; every survivor is new`);
  if (args.list) {
    for (const m of mutants) console.log(`${m.file}:${m.line}\t${m.unit}\t${m.in}\t${m.site}`);
    printUnmatched();
    return unmatched.length ? 1 : 0;
  }

  const { results, controlMs, slowest, runs, jobs } = await sweep(args, every, mutants, originals, say);
  const recorded = new Map(entries.map((e) => [keyOf(e), e]));
  const byKey = new Map(results.map((r) => [keyOf(r), r]));
  const tripped = (r) => r.tripped_by.length > 0;
  const survivors = results.filter((r) => !r.killed_by).map(({ killed_by: _none, ...r }) => {
    const e = recorded.get(keyOf(r));
    return e ? { ...r, recorded: true, kind: e.kind, reason: e.reason } : { ...r, recorded: false };
  });
  const stale = entries.filter((e) => byKey.get(keyOf(e))?.killed_by).map((e) => ({ ...e, line: byKey.get(keyOf(e)).line, killed_by: byKey.get(keyOf(e)).killed_by }));
  // "shadowed" says a suite trips the refusal; the other two kinds say none does.
  const miskinded = survivors.filter((s) => s.recorded && (s.kind === 'shadowed') !== tripped(s));
  const fresh = survivors.filter((s) => !s.recorded);
  const units = Object.fromEntries(['function', 'site'].map((u) => {
    const of = results.filter((r) => r.unit === u);
    return [u, { mutants: of.length, killed: of.filter((r) => r.killed_by).length, survived: of.filter((r) => !r.killed_by).length }];
  }));
  const exitCode = fresh.length || stale.length || unmatched.length || miskinded.length ? 1 : 0;
  const elapsed = Date.now() - started;
  if (args.json) {
    console.log(JSON.stringify({ format: 'seatrial-mutation/1', scripts: args.scripts, jobs, filter: args.filter || null, every_suite: args.everySuite, mutants: results.length,
      killed: results.length - survivors.length, survived: survivors.length, units, survivors, stale, unmatched, miskinded, results,
      suite_runs: runs, control_ms: controlMs, slowest_mutant_run_over_slowest_control: Number(slowest.toFixed(2)), elapsed_ms: elapsed, exit_code: exitCode }));
    return exitCode;
  }
  const line = '─'.repeat(70);
  const where = (s) => `${s.file}:${s.line}  ${s.in}  ${s.site}`;
  const trips = (s) => (tripped(s) ? `tripped by ${s.tripped_by.join(', ')}, and no result depends on it` : `no suite trips ${s.unit === 'function' ? 'a refusal in it' : 'it'}`);
  console.log(line);
  for (const unit of ['function', 'site']) {
    console.log(`${unit} mutants: ${units[unit].mutants}, killed ${units[unit].killed}, survived ${units[unit].survived}`);
    for (const s of survivors.filter((x) => x.unit === unit)) {
      if (s.recorded) console.log(`  SURVIVOR recorded  ${s.kind.padEnd(11)}  ${where(s)}`);
      else console.log(`  SURVIVOR new  ${where(s)}\n           ${trips(s)}`);
    }
  }
  for (const e of stale) console.log(`  STALE RECORD  ${where(e)}\n           recorded as ${e.kind}, now killed by ${e.killed_by}\n           delete its entry from the survivor record`);
  for (const s of miskinded) console.log(`  WRONG KIND  ${where(s)}\n           recorded as ${s.kind}, but ${tripped(s) ? `${s.tripped_by.join(', ')} trips it without depending on it: record it as shadowed, and lock it with failureIncludes` : `${trips(s)}: record it as unlocked, or as unreachable with the argument`}`);
  printUnmatched();
  console.log(line);
  if (fresh.length) console.log(`${fresh.length} new survivor(s): removing each of these flipped no test. Lock it with a case (.claude/skills/harness-dev), or record it in ${args.survivors} with a kind (${KINDS.join(', ')}) and a reason.`);
  const kinds = KINDS.map((k) => `${survivors.filter((x) => x.recorded && x.kind === k).length} ${k}`).join(', ');
  if (survivors.length > fresh.length) console.log(`recorded survivors by kind: ${kinds}; each entry's reason is in ${args.survivors}`);
  console.log(`${runs} suite runs; the slowest that completed under a mutant took ${slowest.toFixed(2)} times as long as the slowest control run (a run is abandoned at ${HANG_FACTOR})`);
  console.log(`${results.length} mutants: ${results.length - survivors.length} killed, ${survivors.length} survived (${survivors.length - fresh.length} recorded, ${fresh.length} new), ${stale.length} stale, ${unmatched.length} without a mutant, ${miskinded.length} of the wrong kind — ${jobs} job(s), ${Math.round(elapsed / 1000)} s`);
  return exitCode;
}

// The exit code is set, not forced: process.exit() can cut off output still
// queued for a pipe, and the last lines printed are the ones that matter.
main().then((code) => { process.exitCode = code; }, (e) => {
  if (!(e instanceof CannotJudge)) throw e;
  console.error(`could not judge: ${e.message}\nusage: node mutate-gate.mjs [--scripts <dir>] [--survivors <file>] [--jobs <n>] [--filter <text>] [--every-suite] [--list] [--json]`);
  process.exitCode = 2;
});
