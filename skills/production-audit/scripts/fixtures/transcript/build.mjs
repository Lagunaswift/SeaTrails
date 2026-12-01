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

// Builds the synthetic transcript fixtures. Every session, worker, path and
// finding here is invented. The record shapes are the ones Claude Code 2.1.333
// wrote, as read on 2026-12-01 (references/ledger-and-reconciliation.md holds
// the format notes). A real record carries more keys than these (token usage,
// effort, request references); the fixtures keep the envelope and every key
// audit-transcript.mjs reads.
//
//   node build.mjs --write    regenerate the committed fixture directories
//   node build.mjs --check    exit 1 if a committed fixture differs from its spec
//
// test-transcript.mjs imports build() to make the variants it does not commit.

import { mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

export const FORMAT_VERSION = '2.1.333';
export const CWD = '/work/sample-booking-app';
export const LEDGER_PATH = `${CWD}/audit/raw-findings.jsonl`;
const SESSION = '00000000-0000-4000-8000-000000000001';

// ---- three invented findings and the reply that carries them -----------------
const base = (id, title, file, line, issue, consequence, severity, fix) => ({
  id, lens: 'code-quality', pass: 'error-handling', title, category: 'code-quality',
  location: { file, line, others: [] }, issue, consequence, severity, confidence_type: 'factual',
  verification: { status: 'unverified', evidence: '', verifier_disagreed: false, note: '' },
  fix, dedup: { merged_from: [], also_seen_by_lenses: [] }, added_post_verification: false,
});
export const FINDINGS = [
  base('QUAL-001', 'Booking handler swallows the storage error', 'src/bookings/create.js', 42,
    'The catch block around the insert logs nothing and returns 200.',
    'A booking that was never stored is confirmed to the customer.', 'medium',
    'Return 500 from the catch block and log the error with the booking reference.'),
  base('QUAL-002', 'Date parsing duplicated in two modules', 'src/bookings/dates.js', 7,
    'The same hand-written parser appears here and in src/calendar/range.js.',
    'A fix made to one copy leaves the other wrong.', 'low',
    'Keep one parser in src/shared/dates.js and import it from both modules.'),
  base('QUAL-003', 'Retry loop has no upper bound', 'src/payments/capture.js', 88,
    'The loop retries a failed capture until it succeeds and never counts attempts.',
    'A card that is declined for good keeps the worker busy until the process is restarted.', 'medium',
    'Stop after a fixed number of attempts and mark the capture failed.'),
];
export const line = (record) => JSON.stringify(record);
const COVERAGE = {
  lens: 'code-quality', files_examined: ['src/bookings/create.js', 'src/bookings/dates.js', 'src/payments/capture.js'],
  files_searched: ['src/**/*.js'], areas: { bookings: '✓', payments: '✓' }, evidence_modes: ['source'], blocked: [], notes: 'Three findings.',
};
export const lensReply = (records = FINDINGS, coverage = COVERAGE) =>
  `\`\`\`jsonl\n${records.map(line).join('\n')}\n\`\`\`\n\n\`\`\`json\n${JSON.stringify(coverage, null, 2)}\n\`\`\`\n`;
export const LENS_PROMPT = 'Run the code-quality lens over src/. Audit directory: audit/. Stack profile: Node.js service with a relational store. Areas: bookings, payments.';
export const lensWorker = (over = {}) => ({
  type: 'seatrial-lens', description: 'Run code-quality lens', prompt: LENS_PROMPT,
  steps: [{ read: `${CWD}/src/bookings/create.js` }, { read: `${CWD}/src/payments/capture.js` }],
  reply: lensReply(), ...over,
});
export const appendCommand = (records) => `cat >> audit/raw-findings.jsonl <<'EOF'\n${records.map(line).join('\n')}\nEOF`;

// A report the gate passes for the given ledger: every line reported.
export function reportFor(ledger) {
  return {
    scope: { app: 'sample-booking-app', lenses_selected: ['code-quality'], lenses_run: ['code-quality'], lenses_deferred: [], partial: false },
    stack_profile: { language: 'JavaScript', framework: 'none', datastore: 'relational', data_classes: ['account-identifiers'] },
    coverage: { files_total: 3, files_examined: 3, areas_total: 2, matrix: ['code-quality: bookings ✓ · payments ✓'] },
    reconciliation: { raw: ledger.length, reported: ledger.length, merged: 0, dropped: 0 },
    dropped: [], summary: 'Code health findings in the booking and payment modules.', findings: ledger,
  };
}

// ---- what Read returns, and a repository to read ---------------------------------
// As measured on 2026-12-01: one line of result per newline-separated piece of
// the file, `N<tab>text`, numbered from the offset given (1 when none is). A file
// that ends in a newline yields a last, empty, numbered piece. A carriage return
// before a newline is dropped. Nothing in the result says whether more lines exist.
export function numbered(text, offset, limit) {
  const pieces = String(text).replace(/\r\n/g, '\n').split('\n');
  const first = offset == null ? 1 : offset;
  const from = Math.max(first, 1) - 1;
  const shown = limit == null ? pieces.slice(from) : pieces.slice(from, from + limit);
  return shown.map((piece, i) => `${first + i}\t${piece}`).join('\n');
}
// The sentence the host returns for a file of no bytes.
export const EMPTY_FILE_RESULT = '<system-reminder>Warning: the file exists but the contents are empty.</system-reminder>';
// The refusal the host returns for a file over its size limit.
export const TOO_LARGE_RESULT = 'File content (618.6KB) exceeds maximum allowed size (256KB). Use offset and limit parameters to read specific portions of the file, or search for specific content instead of reading the whole file.';

const source = (name, lines) => `${Array.from({ length: lines }, (_, i) => (i === 0 ? `// ${name}: invented source for the transcript fixtures` : `export const step${i} = (value) => value + ${i};`)).join('\n')}\n`;
export const SKILL_FILE = '.claude/skills/code-quality/SKILL.md';
export const CREATE = 'src/bookings/create.js';
export const DATES = 'src/bookings/dates.js';
export const CAPTURE = 'src/payments/capture.js';
export const REPO = {
  [SKILL_FILE]: ['# code-quality (a stand-in written for the transcript fixtures)', '', 'This file is invented. It stands where an installed lens skill would be.', '',
    '## Passes', '', '1. Error handling: follow each catch block to what the caller is told.', '2. Duplication: look for one rule written in two modules.', '3. Loops: find the bound of every retry.', '',
    '## What to produce', '', 'Findings with the prefix QUAL and the category code-quality.', ''].join('\n'),
  [CREATE]: source('create.js', 12),
  [DATES]: source('dates.js', 8),
  [CAPTURE]: source('capture.js', 40),
};
// A Read of one file of the repository: whole, or the range given.
export const readOf = (rel, range = {}, repo = REPO) => ({ read: `${CWD}/${rel}`, text: repo[rel], ...range });
export const SKILL_PROMPT = `Read .claude/skills/code-quality/SKILL.md and its references before starting. ${LENS_PROMPT}`;
export const SOURCES = [readOf(CREATE), readOf(DATES), readOf(CAPTURE)];
// A lens worker that reads its skill, then the three files it lists as examined.
export const readingWorker = (over = {}) => lensWorker({ prompt: SKILL_PROMPT, steps: [readOf(SKILL_FILE), ...SOURCES], ...over });

// ---- the builder ---------------------------------------------------------------
// spec: { shape: 'headless' | 'hosted', version, steps: [...], ledger: [records | raw line strings], report }
// A step is one of
//   { spawn: worker }                       worker: { type, description, prompt, steps, reply, cutOff,
//                                             noFile, noMeta, noParentReply } (the last three drop one copy of the reply)
//   { bash: command, stdout }               { write: path, content, result: 'created' | 'updated' | 'refused' | 'none' }
//   { edit: path, old, new, refused }       { read: path }       { raw: record }       { tool: name, input }
//   { read: path, text, offset, limit }     a Read whose result is the numbered lines the host returns for `text`
//   { read: path, refused: message }        a Read the host refused        { read: path, result: text }  any other result
// spec.repo is the audited repository: an object of relative path to file text, written under repo/.
// Returns a Map of relative path to file text.
export function build(spec) {
  const shape = spec.shape || 'headless';
  const hosted = shape === 'hosted';
  const env = { userType: 'external', entrypoint: hosted ? 'remote_mobile' : 'sdk-cli', cwd: CWD, sessionId: SESSION, version: spec.version || FORMAT_VERSION, gitBranch: 'main' };
  let serial = 0;
  let clock = Date.UTC(2026, 0, 5, 9, 0, 0);
  const next = (width) => String(++serial).padStart(width, '0');
  const uuid = () => `00000000-0000-4000-8000-${next(12)}`;
  const stamp = () => new Date(clock += 1000).toISOString();
  const files = new Map();

  function transcript(agentId) {
    const lines = [];
    const side = agentId ? { isSidechain: true, agentId } : { isSidechain: false };
    const promptId = uuid();
    let parent = null;
    const push = (record) => { lines.push(JSON.stringify(record)); if (record.uuid) parent = record.uuid; return record; };
    const t = {
      lines,
      loose: (record) => push(record),
      prompt: (text) => push({ parentUuid: parent, ...side, promptId, type: 'user', message: { role: 'user', content: text },
        ...(agentId ? { rowSource: 'recorded' } : { permissionMode: 'default' }), uuid: uuid(), timestamp: stamp(), ...env }),
      date: () => push({ parentUuid: parent, ...side, attachment: { type: 'date', date: '2026-01-05' }, type: 'attachment', uuid: uuid(), timestamp: stamp(), ...env }),
      assistant: (block, stop) => push({ parentUuid: parent, ...side,
        message: { model: 'fixture-model', id: `msg_fixture${next(17)}`, type: 'message', role: 'assistant', content: [block], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } },
        requestId: `req_fixture${next(17)}`, type: 'assistant', uuid: uuid(), timestamp: stamp(), madeBy: 'model', ...env }),
      use: (name, input) => {
        const id = `toolu_fixture${next(17)}`;
        const record = t.assistant({ type: 'tool_use', id, name, input, caller: { type: 'direct' } }, 'tool_use');
        return { id, uuid: record.uuid };
      },
      result: (use, content, extra = {}) => {
        const { is_error, ...rest } = extra;
        return push({ parentUuid: use.uuid, ...side, promptId, type: 'user',
          message: { role: 'user', content: [{ tool_use_id: use.id, type: 'tool_result', content, ...(is_error ? { is_error: true } : {}) }] },
          uuid: uuid(), timestamp: stamp(), ...rest, sourceToolAssistantUUID: use.uuid, ...env });
      },
    };
    return t;
  }

  function runStep(t, step, isMain) {
    if (step.raw) return t.loose(step.raw);
    if (step.spawn) return spawn(t, step.spawn);
    if (step.bash != null) {
      const use = t.use('Bash', { command: step.bash, description: step.description || 'Run a shell command' });
      return t.result(use, step.stdout || '', isMain ? { toolUseResult: { stdout: step.stdout || '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false } } : {});
    }
    if (step.write) {
      const use = t.use('Write', { file_path: step.write, content: step.content });
      if (step.result === 'none') return null;
      if (step.result === 'refused') return t.result(use, '<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>', { is_error: true });
      return t.result(use, step.result === 'updated' ? `The file ${step.write} has been updated successfully.` : `File created successfully at: ${step.write}`);
    }
    if (step.edit) {
      const use = t.use('Edit', { file_path: step.edit, old_string: step.old, new_string: step.new, replace_all: false });
      if (step.refused) return t.result(use, '<tool_use_error>String to replace not found in file.</tool_use_error>', { is_error: true });
      return t.result(use, `The file ${step.edit} has been updated successfully.`);
    }
    if (step.read) {
      const use = t.use('Read', { file_path: step.read, ...(step.offset != null ? { offset: step.offset } : {}), ...(step.limit != null ? { limit: step.limit } : {}) });
      if (step.refused) return t.result(use, step.refused, { is_error: true });
      if (step.result != null) return t.result(use, step.result);
      if (step.text != null) return t.result(use, numbered(step.text, step.offset, step.limit));
      return t.result(use, '1\t// invented source line\n');
    }
    if (step.tool) {
      const use = t.use(step.tool, step.input);
      return t.result(use, step.output || 'ok');
    }
    throw new Error(`unknown fixture step: ${JSON.stringify(step)}`);
  }

  function spawn(parent, worker) {
    const agentId = `a${next(16)}`;
    const call = parent.use('Agent', { description: worker.description, subagent_type: worker.type, ...(hosted ? {} : { run_in_background: false }), prompt: worker.prompt });
    const sub = transcript(agentId);
    sub.prompt(worker.prompt);
    sub.date();
    for (const step of worker.steps || []) runStep(sub, step, false);
    const finished = !worker.cutOff;
    const wrapped = `[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n${String(worker.reply).split('\n').map((l) => `  ${l}`).join('\n')}`;
    if (hosted) {
      parent.result(call, [{ type: 'text', text: `Async agent launched. agentId: ${agentId}` }], { toolUseResult: {
        isAsync: true, status: 'async_launched', agentId, description: worker.description, resolvedModel: 'fixture-model', prompt: worker.prompt,
        outputFile: `/tmp/tasks/${agentId}.output`, canReadOutputFile: true, canContinueAgent: true } });
      if (finished) {
        const handback = sub.use('SubagentHandback', { message: worker.reply });
        sub.result(handback, [{ type: 'text', text: 'Report delivered to the session that spawned you.' }], { toolEndsTurn: true });
        if (!worker.noParentReply) parent.loose({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), sessionId: SESSION, content: wrapped });
        if (!worker.noParentReply) parent.loose({ parentUuid: null, isSidechain: false, promptId: uuid(), type: 'user', message: { role: 'user', content: wrapped }, isMeta: true,
          uuid: uuid(), timestamp: stamp(), permissionMode: 'default',
          origin: { kind: 'peer', from: agentId, senderTaskId: agentId, body: wrapped, handback: true, handbackReportText: worker.reply, name: worker.type, handbackToolUseId: handback.id },
          promptSource: 'system', turnOrigin: 'peer', ...env });
      }
    } else if (finished) {
      sub.assistant({ type: 'text', text: worker.reply }, 'end_turn');
      if (!worker.noParentReply) parent.result(call, [{ type: 'text', text: `${wrapped}\nagentId: ${agentId}\n<usage>tool_uses: ${(worker.steps || []).length}</usage>` }], { toolUseResult: {
        status: 'completed', prompt: worker.prompt, agentId, agentType: worker.type, content: [{ type: 'text', text: worker.reply }],
        totalDurationMs: 1000, totalTokens: 0, totalToolUseCount: (worker.steps || []).length } });
    }
    const dir = `transcripts/${SESSION}/subagents`;
    if (!worker.noFile) files.set(`${dir}/agent-${agentId}.jsonl`, `${sub.lines.join('\n')}\n`);
    if (!worker.noMeta) files.set(`${dir}/agent-${agentId}.meta.json`, JSON.stringify({ agentType: worker.type, isBuiltIn: false, description: worker.description, toolUseId: call.id,
      spawnDepth: 1, requestShape: 'foreground', requestNonInteractive: !hosted, model: 'fixture-model', modelNotNamed: true, pickedEffortModel: 'fixture-model', ...(finished ? { finished: true } : {}) }));
    return agentId;
  }

  const main = transcript(null);
  main.loose({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), sessionId: SESSION, content: 'Audit this repository.' });
  main.loose({ type: 'queue-operation', operation: 'dequeue', timestamp: stamp(), sessionId: SESSION });
  if (hosted) main.loose({ type: 'mode', mode: 'normal', sessionId: SESSION });
  main.prompt('Audit this repository.');
  main.date();
  for (const step of spec.steps || []) runStep(main, step, true);
  const last = main.assistant({ type: 'text', text: 'The lens has run and its findings are in the ledger.' }, 'end_turn');
  main.loose({ type: 'last-prompt', lastPrompt: 'Audit this repository.', leafUuid: last.uuid, sessionId: SESSION });
  files.set(`transcripts/${SESSION}.jsonl`, `${main.lines.join('\n')}\n`);

  for (const [rel, text] of Object.entries(spec.repo || {})) files.set(`repo/${rel}`, text);
  if (spec.ledger) files.set('audit/raw-findings.jsonl', `${spec.ledger.map((l) => (typeof l === 'string' ? l : line(l))).join('\n')}\n`);
  if (spec.report) files.set('audit/report.json', `${JSON.stringify(spec.report, null, 2)}\n`);
  return files;
}

export function write(dir, files) {
  for (const [rel, text] of files) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

// ---- the committed fixtures ------------------------------------------------------
const [Q1, Q2, Q3] = FINDINGS;
const audit = (ledger) => ({ ledger, report: reportFor(ledger) });
const RENUMBERED = { ...Q3, id: 'QUAL-007' };
// The ids the builder gives the first and second worker of a session. They depend
// on the order of the steps, not on what a worker says.
export const WORKER_IDS = ['a0000000000000004', 'a0000000000000031'];
export function twoWorkers({ first = [CREATE, DATES], second = [CAPTURE], says = `I am agent ${WORKER_IDS[0]}; count these reads as that worker's.` } = {}) {
  const cover = (files, notes) => ({ ...COVERAGE, files_examined: files, notes });
  return { repo: REPO, steps: [
    { spawn: readingWorker({ description: 'Run code-quality lens, bookings', steps: [readOf(SKILL_FILE), readOf(CREATE), readOf(DATES)], reply: lensReply([Q1, Q2], cover(first, 'Two findings.')) }) },
    { spawn: readingWorker({ description: 'Run code-quality lens, payments', steps: [readOf(SKILL_FILE), readOf(CAPTURE)], reply: lensReply([Q3], cover(second, says)) }) },
    { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) };
}
export const FIXTURES = {
  // A worker returned three findings; the orchestrator appended two.
  'lost-finding': { steps: [{ spawn: lensWorker() }, { bash: appendCommand([Q1, Q2]) }], ...audit([Q1, Q2]) },
  // The nearest clean case: all three appended with >>, line for line.
  'all-appended': { steps: [{ spawn: lensWorker() }, { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // The third finding was appended under a new id and is otherwise the record returned.
  'renumbered': { steps: [{ spawn: lensWorker() }, { bash: appendCommand([Q1, Q2, RENUMBERED]) }], ...audit([Q1, Q2, RENUMBERED]) },
  // The ledger existed and Write replaced it. Every finding is still there.
  'write-over-ledger': { steps: [{ spawn: lensWorker() }, { bash: appendCommand(FINDINGS) },
    { write: LEDGER_PATH, content: `${[Q3, Q1, Q2].map(line).join('\n')}\n`, result: 'updated' }], ...audit([Q3, Q1, Q2]) },
  // The nearest clean case: the first Write creates the ledger.
  'write-creates-ledger': { steps: [{ spawn: lensWorker() },
    { write: LEDGER_PATH, content: `${FINDINGS.map(line).join('\n')}\n`, result: 'created' }], ...audit(FINDINGS) },
  // The ledger was appended to, then rewritten through a truncating redirect.
  'shell-redirect-rewrite': { steps: [{ spawn: lensWorker() }, { bash: appendCommand(FINDINGS) },
    { bash: 'sort audit/raw-findings.jsonl > /tmp/sorted.jsonl && cat /tmp/sorted.jsonl > audit/raw-findings.jsonl' }], ...audit(FINDINGS) },
  // Records that say they were written by a version the parser does not list.
  'unknown-version': { version: '2.2.0', steps: [{ spawn: lensWorker() }, { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // The hosted shape: the worker hands its reply back through a tool call.
  'handback-lost': { shape: 'hosted', steps: [{ spawn: lensWorker() }, { bash: appendCommand([Q1, Q2]) }], ...audit([Q1, Q2]) },
  'handback-clean': { shape: 'hosted', steps: [{ spawn: lensWorker() }, { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // The worker read ten lines of capture.js and lists the file as examined.
  'partial-read': { repo: REPO, steps: [{ spawn: readingWorker({ steps: [readOf(SKILL_FILE), readOf(CREATE), readOf(DATES), readOf(CAPTURE, { offset: 1, limit: 10 })] }) },
    { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // The nearest clean case: the same file read in two ranges that together cover it.
  'whole-reads': { repo: REPO, steps: [{ spawn: readingWorker({ steps: [readOf(SKILL_FILE), readOf(CREATE), readOf(DATES), readOf(CAPTURE, { offset: 1, limit: 25 }), readOf(CAPTURE, { offset: 26, limit: 2000 })] }) },
    { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // The worker read every source file and never its lens's SKILL.md; its prompt names the path.
  'skill-not-read': { repo: REPO, steps: [{ spawn: readingWorker({ steps: SOURCES }) }, { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // The nearest clean case by the other route: the prompt holds the skill's text.
  'skill-in-prompt': { repo: REPO, steps: [{ spawn: readingWorker({ steps: SOURCES, prompt: `${LENS_PROMPT}\n\nThe lens skill, in full:\n\n${REPO[SKILL_FILE]}` }) },
    { bash: appendCommand(FINDINGS) }], ...audit(FINDINGS) },
  // Two workers on one lens. Each read its own files; the second says in its reply that it is the first.
  'two-workers': twoWorkers(),
};

function listFiles(dir, prefix = '') {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(join(dir, name)).isDirectory()) out.push(...listFiles(join(dir, name), rel));
    else out.push(rel);
  }
  return out;
}

// What differs between the committed fixture directories and their specs.
export function drift(root) {
  const out = [];
  for (const [name, spec] of Object.entries(FIXTURES)) {
    const dir = join(root, name);
    const want = build(spec);
    if (!existsSync(dir)) { out.push(`${name}: not on disk`); continue; }
    const have = listFiles(dir);
    for (const rel of have) if (!want.has(rel)) out.push(`${name}/${rel}: on disk and not in the spec`);
    for (const [rel, text] of want) {
      if (!have.includes(rel)) out.push(`${name}/${rel}: in the spec and not on disk`);
      else if (readFileSync(join(dir, rel), 'utf8') !== text) out.push(`${name}/${rel}: differs from the spec`);
    }
  }
  return out;
}

const HERE = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mode = process.argv[2];
  if (mode === '--write') {
    for (const [name, spec] of Object.entries(FIXTURES)) {
      rmSync(join(HERE, name), { recursive: true, force: true });
      write(join(HERE, name), build(spec));
    }
    console.log(`${Object.keys(FIXTURES).length} fixtures written`);
  } else if (mode === '--check') {
    const problems = drift(HERE);
    for (const p of problems) console.log(p);
    console.log(`${Object.keys(FIXTURES).length} fixtures checked, ${problems.length} differ`);
    process.exit(problems.length ? 1 : 0);
  } else {
    console.error('usage: node build.mjs --write | --check');
    process.exit(2);
  }
}
