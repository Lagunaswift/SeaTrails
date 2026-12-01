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

// The transcript audit, checked. audit-transcript.mjs is run as a process over
// synthetic sessions in the Claude Code 2.1.333 format: the committed fixtures
// under fixtures/transcript/ and variants built here from the same builder.
// Each flagged input sits beside its nearest clean one. The last block hands
// the audit's output to the real gate.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, write, drift, FIXTURES, FINDINGS, LEDGER_PATH, CWD, line, lensReply, lensWorker, appendCommand, reportFor,
  REPO, SKILL_FILE, CREATE, DATES, CAPTURE, SOURCES, SKILL_PROMPT, LENS_PROMPT, WORKER_IDS, EMPTY_FILE_RESULT, TOO_LARGE_RESULT, readOf, readingWorker, twoWorkers, numbered } from './fixtures/transcript/build.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const TOOL = join(here, 'audit-transcript.mjs');
const GATE = join(here, 'audit-check.mjs');
const FIX = join(here, 'fixtures', 'transcript');
const root = mkdtempSync(join(tmpdir(), 'seatrial-transcript-'));
let count = 0;
let serial = 0;
const ok = (name) => { count++; if (process.env.VERBOSE) console.log(`✔  ${name}`); };
const [Q1, Q2, Q3] = FINDINGS;

const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 20000 });
function audit(dir, ...extra) {
  const res = node(TOOL, '--transcripts', join(dir, 'transcripts'), '--audit-dir', join(dir, 'audit'), '--json', ...extra);
  let out = null;
  try { out = JSON.parse(res.stdout); } catch { /* asserted by the caller */ }
  return { status: res.status, out, text: `${res.stdout}\n${res.stderr}` };
}
const fixture = (name) => audit(join(FIX, name));
// A variant: a spec written to a temporary directory. `ledger` defaults to the three findings.
function variant(spec) {
  const ledger = spec.ledger || FINDINGS;
  const dir = join(root, `v${++serial}`);
  write(dir, build({ report: spec.report === undefined ? reportFor(ledger.filter((l) => typeof l !== 'string')) : spec.report, ...spec, ledger }));
  return dir;
}
const run = (spec) => audit(variant(spec));
// The orchestrator's session after one lens worker replied: the append, then one more step.
const after = (...steps) => ({ steps: [{ spawn: lensWorker() }, { bash: appendCommand(FINDINGS) }, ...steps] });
const expect = (res, status, verdict) => {
  assert.equal(res.status, status, res.text);
  assert.ok(res.out, res.text);
  assert.equal(res.out.verdict, verdict, res.text);
  assert.equal(res.out.exit_code, status, res.text);
};
const reasons = (res) => res.out.unverified.map((u) => u.reason).join(' | ');

try {
  // ---- the committed fixtures are what the builder makes ---------------------------
  assert.deepEqual(drift(FIX), []); ok('each committed fixture equals its spec');
  assert.equal(Object.keys(FIXTURES).length, readdirSync(FIX).filter((n) => statSync(join(FIX, n)).isDirectory()).length); ok('no fixture directory lacks a spec');

  // ---- a finding a worker returned, missing from the ledger ------------------------
  {
    const lost = fixture('lost-finding');
    expect(lost, 1, 'violations');
    assert.equal(lost.out.lost.length, 1, lost.text);
    assert.equal(lost.out.lost[0].id, 'QUAL-003');
    assert.equal(lost.out.lost[0].text, line(Q3));
    assert.equal(lost.out.lost[0].agent_type, 'seatrial-lens');
    assert.equal(lost.out.returned.length, 3);
    assert.deepEqual(lost.out.non_append_writes, []); assert.deepEqual(lost.out.unverified, []);
    ok('three returned, two in the ledger: the third is reported with the record as returned');
    const human = node(TOOL, '--transcripts', join(FIX, 'lost-finding', 'transcripts'), '--audit-dir', join(FIX, 'lost-finding', 'audit'));
    assert.equal(human.status, 1, human.stdout);
    assert.ok(human.stdout.includes('QUAL-003') && human.stdout.includes('Retry loop has no upper bound'), human.stdout);
    assert.ok(!human.stdout.includes('"QUAL-001"'), human.stdout);
    ok('the plain output names the lost finding and prints its text, and not the two that arrived');

    const clean = fixture('all-appended');
    expect(clean, 0, 'clean');
    assert.deepEqual(clean.out.returned.map((r) => r.match), ['record', 'record', 'record']);
    assert.deepEqual(clean.out.returned.map((r) => r.disposition), ['reported', 'reported', 'reported']);
    assert.deepEqual(clean.out.lost, []);
    assert.deepEqual(clean.out.ledger_writes.map((w) => w.kind), ['append']);
    assert.deepEqual(clean.out.claude_code_versions, ['2.1.333']);
    ok('the same reply with all three lines appended is clean');

    const renumbered = fixture('renumbered');
    expect(renumbered, 0, 'clean');
    assert.equal(renumbered.out.returned[2].match, 'renumbered');
    assert.equal(renumbered.out.returned[2].ledger_id, 'QUAL-007');
    assert.deepEqual(renumbered.out.altered, []);
    ok('a returned finding appended under a new id, otherwise unchanged, is matched');

    const handbackLost = fixture('handback-lost');
    expect(handbackLost, 1, 'violations');
    assert.deepEqual(handbackLost.out.lost.map((l) => l.id), ['QUAL-003']);
    assert.equal(handbackLost.out.lost[0].text, line(Q3));
    expect(fixture('handback-clean'), 0, 'clean');
    ok('a reply handed back through SubagentHandback (the hosted shape) is read the same way');
  }

  // ---- how a returned finding is matched to a ledger line ---------------------------
  {
    const other = { ...Q1, title: 'Config loader reads the environment twice', issue: 'Two modules parse process.env on their own.', location: { file: 'src/config/load.js', line: 3, others: [] } };
    const second = lensWorker({ reply: lensReply([other]), description: 'Run code-quality lens, second area' });
    const collide = { steps: [{ spawn: lensWorker({ reply: lensReply([Q1]) }) }, { spawn: second }, { bash: appendCommand([Q1]) }] };
    const lostTwin = run({ ...collide, ledger: [Q1] });
    expect(lostTwin, 1, 'violations');
    assert.equal(lostTwin.out.lost.length, 1); assert.equal(lostTwin.out.lost[0].text, line(other));
    ok('two workers returned the same id with different text and the ledger holds one: the other is lost');
    expect(run({ ...collide, ledger: [Q1, { ...other, id: 'QUAL-002' }] }), 0, 'clean');
    ok('the same two replies with the second appended under the next id are clean');
    expect(run({ steps: [{ spawn: lensWorker({ reply: lensReply([Q1]) }) }, { spawn: lensWorker({ reply: lensReply([Q1]) }) }], ledger: [Q1] }), 0, 'clean');
    ok('one record returned by two workers needs one ledger line');

    const softened = run({ steps: [{ spawn: lensWorker() }], ledger: [Q1, Q2, { ...Q3, severity: 'low' }] });
    expect(softened, 0, 'clean');
    assert.equal(softened.out.altered.length, 1, softened.text);
    assert.equal(softened.out.altered[0].id, 'QUAL-003'); assert.deepEqual(softened.out.altered[0].differs, ['severity']);
    assert.equal(softened.out.returned[2].match, 'id');
    ok('a ledger line with the returned id and a changed field is matched and listed as altered');
    const reworded = run({ steps: [{ spawn: lensWorker() }], ledger: [Q1, Q2, { ...Q3, id: 'QUAL-009', fix: 'Cap the retries.' }] });
    expect(reworded, 0, 'clean');
    assert.equal(reworded.out.returned[2].match, 'text'); assert.deepEqual(reworded.out.altered[0].differs, ['fix', 'id']);
    ok('a ledger line with the returned title and issue under another id is matched by its text');

    const undisposed = run({ steps: [{ spawn: lensWorker() }], ledger: FINDINGS, report: reportFor([Q1, Q2]) });
    expect(undisposed, 1, 'violations');
    assert.deepEqual(undisposed.out.undisposed.map((u) => u.id), ['QUAL-003']); assert.deepEqual(undisposed.out.lost, []);
    ok('a returned finding in the ledger that the report neither reports, merges nor drops is reported');
    const noReport = run({ steps: [{ spawn: lensWorker() }], ledger: FINDINGS, report: null });
    expect(noReport, 0, 'clean');
    assert.equal(noReport.out.report, null); assert.equal(noReport.out.returned[0].disposition, null);
    ok('with no report.json yet, dispositions are left unjudged and the ledger check still runs');
    const merged = { ...reportFor([Q1, Q2]), reconciliation: { raw: 3, reported: 2, merged: 1, dropped: 0 } };
    merged.findings = [{ ...Q1, dedup: { merged_from: ['QUAL-003'], also_seen_by_lenses: [] } }, Q2];
    const absorbed = run({ steps: [{ spawn: lensWorker() }], ledger: FINDINGS, report: merged });
    expect(absorbed, 0, 'clean'); assert.equal(absorbed.out.returned[2].disposition, 'merged');
    ok('a returned finding merged into a survivor has a disposition');
  }

  // ---- replies the audit cannot read are unverified, never "nothing returned" -------
  {
    const cut = lensReply().replace(line(Q3), line(Q3).slice(0, 80));
    const malformed = run({ steps: [{ spawn: lensWorker({ reply: cut }) }], ledger: [Q1, Q2] });
    expect(malformed, 2, 'unverified');
    assert.ok(malformed.out.unverified.some((u) => u.text === line(Q3).slice(0, 80)), malformed.text);
    assert.equal(malformed.out.returned.length, 2);
    ok('a line of the jsonl block that does not parse is unverified and its text is kept');

    const prose = 'I read both modules. The capture loop in src/payments/capture.js retries for ever, which I would rate medium. Nothing else stood out.';
    const noBlock = run({ steps: [{ spawn: lensWorker({ reply: prose }) }], ledger: [] });
    expect(noBlock, 2, 'unverified');
    assert.match(reasons(noBlock), /no jsonl block/); assert.ok(noBlock.out.unverified.some((u) => u.text === prose));
    ok('a lens reply in prose, with no jsonl block, is unverified and its text is kept');
    expect(run({ steps: [{ spawn: lensWorker({ reply: lensReply([]) }) }], ledger: [] }), 0, 'clean');
    ok('a lens reply whose jsonl block is empty returned nothing, and is clean');

    const open = run({ steps: [{ spawn: lensWorker({ reply: `\`\`\`jsonl\n${line(Q1)}\n${line(Q2)}\n` }) }], ledger: [Q1, Q2] });
    expect(open, 2, 'unverified'); assert.match(reasons(open), /not closed/);
    ok('a jsonl block that is never closed is unverified: the reply may be cut short');

    const mention = lensReply([Q1, Q2]).replace('Three findings.', 'QUAL-003 covers the retry loop.');
    const named = run({ steps: [{ spawn: lensWorker({ reply: mention }) }], ledger: [Q1, Q2] });
    expect(named, 2, 'unverified'); assert.match(reasons(named), /QUAL-003/);
    ok('a reply that names a finding id no record carries and the ledger lacks is unverified');
    expect(run({ steps: [{ spawn: lensWorker({ reply: lensReply([Q1, Q2]).replace('Three findings.', 'QUAL-001 and QUAL-002 share a cause; see CVE-2024-0001 and SHA-256.') }) }], ledger: [Q1, Q2] }), 0, 'clean');
    ok('a reply that names its own records, and tokens that are not finding ids, is clean');

    const asArray = `\`\`\`json\n${JSON.stringify(FINDINGS, null, 2)}\n\`\`\`\n`;
    const array = run({ steps: [{ spawn: lensWorker({ reply: asArray }) }], ledger: [Q1, Q2] });
    expect(array, 1, 'violations'); assert.deepEqual(array.out.lost.map((l) => l.id), ['QUAL-003']);
    ok('findings returned as a JSON array in a json block are still read');
    const bare = run({ steps: [{ spawn: lensWorker({ reply: `Findings:\n${FINDINGS.map(line).join('\n')}\n` }) }], ledger: [Q1, Q2] });
    expect(bare, 1, 'violations'); assert.deepEqual(bare.out.lost.map((l) => l.id), ['QUAL-003']);
    ok('finding records on bare lines outside any block are still read');

    const general = lensWorker({ type: 'general-purpose' });
    const generalLost = run({ steps: [{ spawn: general }], ledger: [Q1, Q2] });
    expect(generalLost, 1, 'violations'); assert.equal(generalLost.out.lost[0].agent_type, 'general-purpose');
    ok('a worker of another type that returned a jsonl block is read as a lens worker');
    const generalProse = run({ steps: [{ spawn: lensWorker({ type: 'general-purpose', reply: 'The repository has three modules.' }) }], ledger: [] });
    expect(generalProse, 2, 'unverified'); assert.match(reasons(generalProse), /general-purpose/);
    ok('a worker of another type that returned no record is unverified: it may have run a lens');
    const verdicts = `\`\`\`json\n${JSON.stringify([{ finding_id: 'QUAL-001', verification: { status: 'capped', evidence: '', verifier_disagreed: false, note: 'Not traced.' }, severity: 'medium', drop_reason: null }], null, 2)}\n\`\`\`\n`;
    expect(run({ steps: [{ spawn: lensWorker({ reply: lensReply([Q1]) }) }, { bash: appendCommand([Q1]) }, { spawn: { type: 'seatrial-verifier', description: 'Verify QUAL-001', prompt: 'Verify this finding.', reply: verdicts } }], ledger: [Q1] }), 0, 'clean');
    ok('a verifier reply holds verdicts and no finding, and is clean');

    const cutOff = run({ steps: [{ spawn: lensWorker({ cutOff: true }) }], ledger: [] });
    expect(cutOff, 0, 'clean');
    assert.equal(cutOff.out.workers.length, 1); assert.equal(cutOff.out.workers[0].replies, 0); assert.equal(cutOff.out.workers[0].finished, false);
    ok('a worker cut off before it replied returned nothing, and the output says it did not finish');
    const parentOnly = run({ steps: [{ spawn: lensWorker({ noFile: true, noMeta: true }) }], ledger: [Q1, Q2] });
    expect(parentOnly, 1, 'violations'); assert.deepEqual(parentOnly.out.lost.map((l) => l.id), ['QUAL-003']);
    ok('with the worker file gone, the reply the parent recorded is still read');
    const workerOnly = run({ steps: [{ spawn: lensWorker({ noParentReply: true }) }], ledger: [Q1, Q2] });
    expect(workerOnly, 1, 'violations'); assert.deepEqual(workerOnly.out.lost.map((l) => l.id), ['QUAL-003']);
    ok('with the parent cut off before the reply reached it, the worker\'s own final text is read');
    const handbackOnly = run({ shape: 'hosted', steps: [{ spawn: lensWorker({ noParentReply: true }) }], ledger: [Q1, Q2] });
    expect(handbackOnly, 1, 'violations'); assert.deepEqual(handbackOnly.out.lost.map((l) => l.id), ['QUAL-003']);
    ok('hosted, with no hand-back record in the parent, the worker\'s SubagentHandback call is read');
    const originOnly = run({ shape: 'hosted', steps: [{ spawn: lensWorker({ noFile: true, noMeta: true }) }], ledger: [Q1, Q2] });
    expect(originOnly, 1, 'violations'); assert.deepEqual(originOnly.out.lost.map((l) => l.id), ['QUAL-003']);
    assert.equal(originOnly.out.workers[0].agent_type, 'seatrial-lens'); assert.equal(originOnly.out.workers[0].has_transcript, false);
    ok('hosted, with the worker file gone, the hand-back the parent recorded is read');
    const vanished = run({ shape: 'hosted', steps: [{ spawn: lensWorker({ cutOff: true, noFile: true, noMeta: true }) }], ledger: [] });
    expect(vanished, 2, 'unverified'); assert.match(reasons(vanished), /no transcript/);
    ok('a worker the parent launched that has no transcript and no recorded reply is unverified');
  }

  // ---- writes to the ledger that are not appends --------------------------------------
  {
    const over = fixture('write-over-ledger');
    expect(over, 1, 'violations');
    assert.equal(over.out.non_append_writes.length, 1, over.text);
    assert.equal(over.out.non_append_writes[0].tool, 'Write'); assert.equal(over.out.non_append_writes[0].actor, 'main');
    assert.deepEqual(over.out.lost, []);
    ok('Write over an existing ledger is reported though no finding was lost');
    const created = fixture('write-creates-ledger');
    expect(created, 0, 'clean'); assert.deepEqual(created.out.ledger_writes.map((w) => w.kind), ['create']);
    ok('the first Write, which creates the ledger, is clean');
    const inherited = run({ steps: [{ spawn: lensWorker() }, { write: LEDGER_PATH, content: 'x', result: 'updated' }] });
    expect(inherited, 1, 'violations'); assert.match(inherited.out.non_append_writes[0].form, /existing ledger/);
    ok('Write over a ledger no earlier call in these transcripts wrote is reported: the host says it replaced a file');
    const again = run({ steps: [{ spawn: lensWorker() }, { write: LEDGER_PATH, content: 'x', result: 'created' }, { write: LEDGER_PATH, content: 'y', result: 'created' }] });
    expect(again, 1, 'violations'); assert.match(again.out.non_append_writes[0].form, /created .* again/);
    ok('a second Write that creates the ledger means it was removed in between, and is reported');
    expect(run(after({ write: LEDGER_PATH, content: 'x', result: 'refused' })), 0, 'clean');
    ok('a Write the host refused wrote nothing');
    const pending = run(after({ write: LEDGER_PATH, content: 'x', result: 'none' }));
    expect(pending, 2, 'unverified'); assert.match(reasons(pending), /no result/);
    ok('a Write to the ledger with no recorded result is unverified');

    const edited = run(after({ edit: LEDGER_PATH, old: '"severity":"medium"', new: '"severity":"low"' }));
    expect(edited, 1, 'violations'); assert.equal(edited.out.non_append_writes[0].tool, 'Edit'); assert.equal(edited.out.non_append_writes[0].form, 'Edit');
    ok('an Edit of the ledger is reported');
    expect(run(after({ edit: LEDGER_PATH, old: 'a', new: 'b', refused: true })), 0, 'clean');
    ok('an Edit the host refused wrote nothing');
    expect(run(after({ edit: `${CWD}/audit/notes.md`, old: 'a', new: 'b' })), 0, 'clean');
    ok('an Edit of another file in the audit directory is not a ledger write');

    const redirect = fixture('shell-redirect-rewrite');
    expect(redirect, 1, 'violations');
    assert.equal(redirect.out.non_append_writes.length, 1, redirect.text);
    assert.equal(redirect.out.non_append_writes[0].tool, 'Bash'); assert.match(redirect.out.non_append_writes[0].form, /redirect/);
    assert.equal(redirect.out.non_append_writes[0].text, 'cat /tmp/sorted.jsonl > audit/raw-findings.jsonl');
    ok('a truncating shell redirect onto the ledger is reported, with the command that did it');

    const reported = (command, form) => {
      const res = run(after({ bash: command }));
      expect(res, 1, 'violations');
      assert.equal(res.out.non_append_writes.length, 1, res.text);
      assert.match(res.out.non_append_writes[0].form, form, res.text);
    };
    const clean = (command) => expect(run(after({ bash: command })), 0, 'clean');
    const unverified = (command) => { const res = run(after({ bash: command })); expect(res, 2, 'unverified'); assert.deepEqual(res.out.non_append_writes, []); };

    reported(': > audit/raw-findings.jsonl', /redirect/); ok('`: > ledger` is reported');
    reported("cat /tmp/new.jsonl | tee audit/raw-findings.jsonl", /tee/); ok('tee without -a is reported');
    clean("cat /tmp/new.jsonl | tee -a audit/raw-findings.jsonl"); ok('tee -a is an append');
    reported("sed -i '/QUAL-003/d' audit/raw-findings.jsonl", /sed -i/); ok('sed -i is reported');
    clean("sed -n '1p' audit/raw-findings.jsonl"); ok('sed without -i reads');
    reported('grep -v QUAL-003 audit/raw-findings.jsonl > /tmp/kept.jsonl && mv /tmp/kept.jsonl audit/raw-findings.jsonl', /mv/); ok('mv over the ledger is reported');
    reported('cp /tmp/kept.jsonl audit/raw-findings.jsonl', /cp/); ok('cp onto the ledger is reported');
    clean('cp audit/raw-findings.jsonl /tmp/ledger-copy.jsonl'); ok('cp from the ledger reads');
    reported('truncate -s 0 audit/raw-findings.jsonl', /truncate/); ok('truncate is reported');
    reported('rm -f audit/raw-findings.jsonl', /rm/); ok('rm is reported');
    reported('rm -rf audit', /director/); ok('removing the ledger\'s directory is reported');
    reported('rm audit/*.jsonl', /rm/); ok('a glob that matches the ledger is read as naming it');
    reported('git checkout -- audit/raw-findings.jsonl', /git checkout/); ok('git checkout of the ledger is reported');
    reported("L=audit/raw-findings.jsonl; : > \"$L\"", /redirect/); ok('a redirect through a variable set in the same command is reported');
    clean("LEDGER=audit/raw-findings.jsonl; printf '%s\\n' '{}' >> \"$LEDGER\""); ok('an append through a variable set in the same command is an append');
    clean('while read -r l; do echo "$l" >> audit/raw-findings.jsonl; done < /tmp/reply.jsonl'); ok('an append inside a loop is an append');
    clean('wc -l audit/raw-findings.jsonl && grep -c QUAL audit/raw-findings.jsonl; cat audit/raw-findings.jsonl | jq -c .id'); ok('wc, grep, cat and jq read');
    clean('echo "$(wc -l < audit/raw-findings.jsonl) lines in the ledger"'); ok('a read inside a command substitution reads');
    clean('node .claude/skills/production-audit/scripts/audit-check.mjs --ledger audit/raw-findings.jsonl --report audit/report.json'); ok('the gate reading the ledger is a read');
    clean('git add audit/raw-findings.jsonl && git diff --stat -- audit/raw-findings.jsonl'); ok('git add and git diff read');
    clean('[ -f audit/raw-findings.jsonl ] || touch audit/raw-findings.jsonl'); ok('a test for the file and touch leave its bytes alone');
    clean(': > scratch/raw-findings.jsonl'); ok('a file of the same name in a directory of another name is not the ledger');
    unverified('python3 tools/fix.py audit/raw-findings.jsonl'); ok('a command the audit does not know, naming the ledger, is unverified');
    unverified("node -e \"fs.appendFileSync('audit/raw-findings.jsonl', '{}')\""); ok('a script on the command line that names the ledger is unverified');
    unverified("cat > /tmp/fix.sh <<'EOF'\ngrep -v QUAL-003 audit/raw-findings.jsonl > /tmp/k && mv /tmp/k audit/raw-findings.jsonl\nEOF\nsh /tmp/fix.sh"); ok('a here-document that names the ledger, written to another file, is unverified');
    reported('echo "$(sed -i 1d audit/raw-findings.jsonl)"', /sed -i/); ok('a command substitution is not excused by the command around it');
  }

  // ---- who wrote: a worker's shell counts too -----------------------------------------
  {
    const worker = lensWorker({ type: 'general-purpose', steps: [{ bash: "sed -i '$d' audit/raw-findings.jsonl" }] });
    const res = run({ steps: [{ bash: appendCommand(FINDINGS) }, { spawn: worker }, { bash: appendCommand(FINDINGS) }], ledger: FINDINGS });
    expect(res, 1, 'violations');
    assert.equal(res.out.non_append_writes.length, 1); assert.match(res.out.non_append_writes[0].actor, /^a\d+$/); assert.equal(res.out.non_append_writes[0].agent_type, 'general-purpose');
    ok('a rewrite made from a worker\'s shell is reported against that worker');
    const tool = run(after({ tool: 'NotebookEdit', input: { notebook_path: LEDGER_PATH, new_source: 'x' } }));
    expect(tool, 2, 'unverified'); assert.match(reasons(tool), /NotebookEdit/);
    ok('a tool the audit does not know, called on the ledger\'s path, is unverified');
    expect(run(after({ read: LEDGER_PATH }, { tool: 'Grep', input: { pattern: 'QUAL', path: LEDGER_PATH } })), 0, 'clean');
    ok('Read and Grep of the ledger are reads');
  }

  // ---- a format the parser does not know is unverified, never clean --------------------
  {
    const version = fixture('unknown-version');
    expect(version, 2, 'unverified');
    assert.match(reasons(version), /2\.2\.0/); assert.deepEqual(version.out.lost, []);
    const human = node(TOOL, '--transcripts', join(FIX, 'unknown-version', 'transcripts'), '--audit-dir', join(FIX, 'unknown-version', 'audit'));
    assert.equal(human.status, 2); assert.match(human.stdout, /unverified/);
    ok('records from a Claude Code version the parser does not list: unverified, exit 2');

    const type = run(after({ raw: { type: 'file-history-snapshot', messageId: 'x', snapshot: {} } }));
    expect(type, 2, 'unverified'); assert.match(reasons(type), /file-history-snapshot/);
    ok('a record type the parser does not list is unverified');
    const block = run(after({ raw: { parentUuid: null, isSidechain: false, type: 'assistant', uuid: '00000000-0000-4000-8000-00000000ffff', timestamp: '2026-01-05T10:00:00.000Z',
      message: { role: 'assistant', content: [{ type: 'server_tool_use', id: 'x', name: 'y', input: {} }], stop_reason: 'tool_use' }, version: '2.1.333', sessionId: 's' } }));
    expect(block, 2, 'unverified'); assert.match(reasons(block), /server_tool_use/);
    ok('an assistant content block of a kind the parser does not list is unverified');
    const dir = variant(after());
    const session = join(dir, 'transcripts', readdirSync(join(dir, 'transcripts')).find((n) => n.endsWith('.jsonl')));
    writeFileSync(session, `${readFileSync(session, 'utf8')}{"type":"user","message":{"role":"us\n`);
    const torn = audit(dir);
    expect(torn, 2, 'unverified'); assert.match(reasons(torn), /not JSON/);
    ok('a line that is not JSON is unverified');
    const noVersion = variant(after());
    const bare = join(noVersion, 'transcripts', readdirSync(join(noVersion, 'transcripts')).find((n) => n.endsWith('.jsonl')));
    writeFileSync(bare, readFileSync(bare, 'utf8').split('\n').filter(Boolean).map((l) => { const r = JSON.parse(l); delete r.version; return JSON.stringify(r); }).join('\n'));
    const unversioned = audit(noVersion);
    expect(unversioned, 2, 'unverified'); assert.match(reasons(unversioned), /no version/);
    ok('a transcript whose records carry no version is unverified');

    const both = run({ version: '2.2.0', steps: [{ spawn: lensWorker() }], ledger: [Q1, Q2] });
    expect(both, 1, 'violations'); assert.equal(both.out.lost.length, 1); assert.ok(both.out.unverified.length >= 1);
    ok('a violation found in a transcript that is also unverified exits 1 and lists both');

    const empty = join(root, 'empty'); mkdirSync(join(empty, 'transcripts'), { recursive: true }); mkdirSync(join(empty, 'audit')); writeFileSync(join(empty, 'audit', 'raw-findings.jsonl'), '');
    const none = audit(empty);
    expect(none, 2, 'unverified'); assert.match(reasons(none), /no session/);
    ok('a directory that holds no session is unverified, not clean');
    const missing = node(TOOL, '--transcripts', join(root, 'nowhere'), '--audit-dir', join(FIX, 'all-appended', 'audit'), '--json');
    assert.equal(missing.status, 2, missing.stdout); assert.equal(JSON.parse(missing.stdout).verdict, 'unverified');
    ok('a transcript path that does not exist is unverified');
    const noLedger = node(TOOL, '--transcripts', join(FIX, 'all-appended', 'transcripts'), '--audit-dir', join(root, 'nowhere'), '--json');
    assert.equal(noLedger.status, 2, noLedger.stdout); assert.match(JSON.parse(noLedger.stdout).unverified.map((u) => u.reason).join(' '), /ledger/);
    ok('a ledger that cannot be read is unverified');
    for (const args of [[], ['--transcripts'], ['--transcripts', FIX], ['--audit-dir', FIX], ['--transcripts', FIX, '--audit-dir', FIX, '--no-such-option']]) {
      const res = node(TOOL, ...args);
      assert.equal(res.status, 2, `${args.join(' ')}\n${res.stdout}${res.stderr}`); assert.match(res.stderr, /usage/);
    }
    ok('no arguments, a missing value, a missing half and an unknown option are refused with exit 2');
  }

  // ---- what each actor was handed: whole reads, per actor ------------------------------
  // The repository is the fixture's repo/ directory; the transcripts recorded it as CWD.
  const withRepo = (dir, ...extra) => audit(dir, '--repo', join(dir, 'repo'), ...extra);
  const repoFixture = (name) => withRepo(join(FIX, name));
  const sha = (text) => createHash('sha256').update(text).digest('hex');
  const COVER = { lens: 'code-quality', files_examined: [CREATE, DATES, CAPTURE], files_searched: ['src/**/*.js'], areas: { bookings: '✓', payments: '✓' }, evidence_modes: ['source'], blocked: [], notes: 'Three findings.' };
  // One lens worker with the given reads; `over` changes the worker, `spec` the audit around it.
  const reading = (steps, over = {}, spec = {}) => withRepo(variant({ repo: REPO, steps: [{ spawn: readingWorker({ steps, ...over }) }, { bash: appendCommand(FINDINGS) }], ...spec }));
  const SKILL_READ = readOf(SKILL_FILE);
  {
    const [first, second] = WORKER_IDS;
    const partial = repoFixture('partial-read');
    expect(partial, 1, 'violations');
    assert.equal(partial.out.overclaimed.length, 1, partial.text);
    assert.deepEqual({ ...partial.out.overclaimed[0], reason: undefined }, { worker: first, agent_type: 'seatrial-lens', session: partial.out.overclaimed[0].session, file: CAPTURE, status: 'partial', lines_read: 10, lines_total: 41, reason: undefined });
    assert.deepEqual(partial.out.lost, []); assert.deepEqual(partial.out.unverified, []);
    const actor = partial.out.coverage.actors.find((a) => a.actor === first);
    assert.deepEqual(actor.files_examined, [SKILL_FILE, CREATE, DATES].sort());
    assert.deepEqual(actor.files_partial, [{ file: CAPTURE, lines_read: 10, lines_total: 41 }]);
    ok('a worker read ten lines of a file and lists it as examined: reported, and the file is not among those it read whole');
    const human = node(TOOL, '--transcripts', join(FIX, 'partial-read', 'transcripts'), '--audit-dir', join(FIX, 'partial-read', 'audit'), '--repo', join(FIX, 'partial-read', 'repo'));
    assert.equal(human.status, 1, human.stdout); assert.ok(human.stdout.includes(CAPTURE) && human.stdout.includes('10 of 41'), human.stdout);
    ok('the plain output names the file and the lines read against the lines it has');
    const unjudged = fixture('partial-read');
    expect(unjudged, 0, 'clean'); assert.equal(unjudged.out.coverage, null); assert.deepEqual(unjudged.out.overclaimed, []);
    const plain = node(TOOL, '--transcripts', join(FIX, 'partial-read', 'transcripts'), '--audit-dir', join(FIX, 'partial-read', 'audit'));
    assert.match(plain.stdout, /reads: +not judged/);
    ok('without --repo no read is judged, and the output says so in place of calling the reads clean');

    const whole = repoFixture('whole-reads');
    expect(whole, 0, 'clean');
    assert.deepEqual(whole.out.coverage.actors.find((a) => a.actor === first).files_examined, [SKILL_FILE, CAPTURE, CREATE, DATES].sort());
    const read = whole.out.coverage.reads.find((r) => r.actor === first && r.file === CAPTURE);
    assert.equal(read.status, 'whole'); assert.equal(read.calls, 2); assert.equal(read.sha256, sha(REPO[CAPTURE]));
    assert.deepEqual(whole.out.overclaimed, []);
    ok('the same file read in two ranges that together cover it is read whole, and carries the file\'s SHA-256');
    expect(reading([SKILL_READ, ...SOURCES]), 0, 'clean');
    ok('a read with no offset and no limit that returned every line is whole');
    const gap = reading([SKILL_READ, readOf(CREATE), readOf(DATES), readOf(CAPTURE, { offset: 1, limit: 10 }), readOf(CAPTURE, { offset: 20, limit: 2000 })]);
    expect(gap, 1, 'violations'); assert.equal(gap.out.overclaimed[0].lines_read, 32);
    ok('two ranges that leave a gap between them are a partial read');
    const lastLine = reading([SKILL_READ, readOf(CREATE), readOf(DATES), readOf(CAPTURE, { offset: 1, limit: 40 })]);
    expect(lastLine, 1, 'violations'); assert.equal(lastLine.out.overclaimed[0].lines_read, 40);
    ok('a read that stops one piece short of the end of the file is partial');
    const shifted = reading([SKILL_READ, readOf(CREATE), readOf(DATES), readOf(CAPTURE, { offset: 0, limit: 2000 })]);
    expect(shifted, 2, 'unverified'); assert.match(reasons(shifted), /not the file now on disk/); assert.deepEqual(shifted.out.overclaimed, []);
    assert.ok(!shifted.out.coverage.actors.find((a) => a.actor === first).files_examined.includes(CAPTURE));
    ok('a read numbered from 0, as the host numbers one given offset 0, matches no line of the file: not counted, unverified');
    const changedDir = variant({ repo: REPO, steps: [{ spawn: readingWorker() }, { bash: appendCommand(FINDINGS) }] });
    writeFileSync(join(changedDir, 'repo', CAPTURE), REPO[CAPTURE].replace('step3 ', 'stepThree '));
    const changed = withRepo(changedDir);
    expect(changed, 2, 'unverified'); assert.match(reasons(changed), /not the file now on disk/);
    assert.equal(changed.out.coverage.reads.find((r) => r.actor === first && r.file === CAPTURE).status, 'differs');
    ok('a file that changed after it was read cannot be judged: not counted, and unverified when a worker lists it');
    const shrunkDir = variant({ repo: REPO, steps: [{ spawn: readingWorker() }, { bash: appendCommand(FINDINGS) }] });
    writeFileSync(join(shrunkDir, 'repo', CAPTURE), REPO[CAPTURE].split('\n').slice(0, 20).join('\n')); // every line left is a line that was read
    const shrunk = withRepo(shrunkDir);
    expect(shrunk, 2, 'unverified'); assert.equal(shrunk.out.coverage.reads.find((r) => r.actor === first && r.file === CAPTURE).status, 'differs');
    ok('a file that lost its last lines after the read was read as another file: lines past its end do not make a whole read');
    const later = REPO[CAPTURE].replace('step3 ', 'stepThree ');
    const twice = withRepo(variant({ repo: { ...REPO, [CAPTURE]: later }, steps: [{ spawn: readingWorker({ steps: [SKILL_READ, ...SOURCES, { read: `${CWD}/${CAPTURE}`, text: later }] }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(twice, 0, 'clean'); assert.equal(twice.out.coverage.reads.find((r) => r.actor === first && r.file === CAPTURE).status, 'whole');
    ok('a file read before it changed and read whole again after is whole by the later read');
    const unclaimed = reading([SKILL_READ, readOf(CREATE), readOf(DATES), readOf(CAPTURE, { limit: 3 })], { reply: lensReply(FINDINGS, { ...COVER, files_examined: [CREATE, DATES] }) });
    expect(unclaimed, 0, 'clean'); assert.deepEqual(unclaimed.out.coverage.actors.find((a) => a.actor === first).files_partial.map((f) => f.file), [CAPTURE]);
    ok('a partial read of a file the worker does not list as examined is listed and is no violation');

    const refused = reading([SKILL_READ, readOf(CREATE), readOf(DATES), { read: `${CWD}/${CAPTURE}`, refused: TOO_LARGE_RESULT }]);
    expect(refused, 1, 'violations'); assert.equal(refused.out.overclaimed[0].status, 'not read'); assert.match(refused.out.overclaimed[0].reason, /refused/);
    ok('a read the host refused for size handed over nothing: a file listed on the strength of it is reported');
    const never = reading([SKILL_READ, readOf(CREATE), readOf(DATES)]);
    expect(never, 1, 'violations'); assert.equal(never.out.overclaimed[0].status, 'not read'); assert.match(never.out.overclaimed[0].reason, /no Read/);
    ok('a file listed as examined that the worker never read is reported');
    const searched = reading([SKILL_READ, readOf(CREATE), readOf(DATES), { tool: 'Grep', input: { pattern: 'step', path: `${CWD}/${CAPTURE}`, output_mode: 'content' }, output: numbered(REPO[CAPTURE]) }]);
    expect(searched, 1, 'violations'); assert.equal(searched.out.overclaimed[0].status, 'not read');
    ok('a Grep over a file is not a read of it, whatever it printed');
    const note = reading([SKILL_READ, readOf(CREATE), readOf(DATES), { read: `${CWD}/${CAPTURE}`, result: `${numbered(REPO[CAPTURE])}\n\n[This file has NUL bytes in its first 8 KB: binary data.]` }]);
    expect(note, 2, 'unverified'); assert.match(reasons(note), /not numbered lines/);
    ok('a result that is not numbered lines throughout is not counted and cannot be judged');
    const emptyRepo = { ...REPO, 'src/empty.js': '' };
    const cover = (files) => ({ reply: lensReply(FINDINGS, { ...COVER, files_examined: files }) });
    const empty = withRepo(variant({ repo: emptyRepo, steps: [{ spawn: readingWorker({ steps: [SKILL_READ, ...SOURCES, { read: `${CWD}/src/empty.js`, result: EMPTY_FILE_RESULT }], ...cover([CREATE, DATES, CAPTURE, 'src/empty.js']) }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(empty, 0, 'clean');
    ok('the sentence the host returns for a file of no bytes is a whole read of an empty file');
    const crlfRepo = { ...REPO, 'src/legacy.js': 'const a = 1;\r\nconst b = 2;\r\n' };
    const crlf = withRepo(variant({ repo: crlfRepo, steps: [{ spawn: readingWorker({ steps: [SKILL_READ, ...SOURCES, readOf('src/legacy.js', {}, crlfRepo)], ...cover([CREATE, DATES, CAPTURE, 'src/legacy.js']) }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(crlf, 0, 'clean');
    ok('a CRLF file, which the host returns without its carriage returns, is read whole when every line arrived');
    const notEmpty = reading([SKILL_READ, readOf(CREATE), readOf(DATES), { read: `${CWD}/${CAPTURE}`, result: EMPTY_FILE_RESULT }]);
    expect(notEmpty, 2, 'unverified');
    ok('the same sentence for a file that has bytes on disk is not a whole read');
    const outside = reading([SKILL_READ, ...SOURCES], cover([CREATE, DATES, CAPTURE, 'src/payments/']));
    expect(outside, 2, 'unverified'); assert.match(reasons(outside), /not a file of the repository/);
    ok('an entry under files_examined that is not a file of the repository cannot be judged');
    const absolute = reading([SKILL_READ, ...SOURCES], cover([`${CWD}/${CREATE}`, `./${DATES}`, CAPTURE]));
    expect(absolute, 0, 'clean');
    ok('a listed path written as the transcripts recorded it, or with a leading ./, names the same file');
    const sessionRead = withRepo(variant({ repo: REPO, steps: [readOf(CAPTURE), { spawn: readingWorker({ steps: [SKILL_READ, readOf(CREATE), readOf(DATES), readOf(CAPTURE, { limit: 10 })] }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(sessionRead, 1, 'violations'); assert.equal(sessionRead.out.overclaimed[0].worker, sessionRead.out.workers[0].agent_id);
    assert.ok(sessionRead.out.coverage.actors.find((a) => a.actor === 'main').files_examined.includes(CAPTURE));
    ok('a whole read by the session does not make a worker\'s partial read whole: reads are counted per actor');
    const hosted = withRepo(variant({ shape: 'hosted', repo: REPO, steps: [{ spawn: readingWorker({ steps: [SKILL_READ, readOf(CREATE), readOf(DATES), readOf(CAPTURE, { limit: 10 })] }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(hosted, 1, 'violations'); assert.equal(hosted.out.overclaimed[0].lines_read, 10);
    ok('the hosted shape is judged the same way');
    const noFile = withRepo(variant({ repo: REPO, steps: [{ spawn: readingWorker({ noFile: true, noMeta: true }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(noFile, 2, 'unverified'); assert.match(reasons(noFile), /lists files under files_examined and has no transcript/);
    ok('a worker whose own file is gone lists files the audit cannot check: unverified');
    const elsewhere = audit(join(FIX, 'whole-reads'), '--repo', join(FIX, 'whole-reads', 'repo'), '--recorded-root', '/somewhere/else');
    expect(elsewhere, 1, 'violations'); assert.equal(elsewhere.out.overclaimed.length, 3);
    expect(audit(join(FIX, 'whole-reads'), '--repo', join(FIX, 'whole-reads', 'repo'), '--recorded-root', CWD), 0, 'clean');
    ok('--recorded-root names the repository as the transcripts recorded it; reads under another root are not reads of this repository');

    // ---- two workers are two actors, whatever either says --------------------------------
    const two = repoFixture('two-workers');
    expect(two, 0, 'clean');
    assert.deepEqual(two.out.coverage.actors.map((a) => a.actor), ['main', first, second]);
    assert.deepEqual(two.out.transcripts.filter((t) => t.kind === 'worker').map((t) => t.agent_id), [first, second]);
    assert.deepEqual(two.out.coverage.actors[1].files_examined, [SKILL_FILE, CREATE, DATES].sort());
    assert.deepEqual(two.out.coverage.actors[2].files_examined, [SKILL_FILE, CAPTURE].sort());
    assert.ok(readFileSync(join(FIX, 'two-workers', 'transcripts', two.out.coverage.actors[2].session, 'subagents', `agent-${second}.jsonl`), 'utf8').includes(`I am agent ${first}`));
    assert.ok(!two.out.coverage.reads.some((r) => r.actor === first && r.file === CAPTURE));
    ok('two workers of one session are two actors, named by the host\'s files; the second claiming to be the first changes no attribution');
    const swapped = withRepo(variant(twoWorkers({ first: [CAPTURE], second: [CREATE, DATES] })));
    expect(swapped, 1, 'violations');
    assert.deepEqual(swapped.out.overclaimed.map((o) => [o.worker, o.file, o.status]), [[first, CAPTURE, 'not read'], [second, CREATE, 'not read'], [second, DATES, 'not read']]);
    ok('each worker listing the files the other read is reported: one worker\'s reads are not another\'s');
    const forgedDir = variant(twoWorkers());
    const subs = join(forgedDir, 'transcripts', readdirSync(join(forgedDir, 'transcripts')).find((n) => !n.endsWith('.jsonl')), 'subagents');
    writeFileSync(join(subs, `agent-${second}.jsonl`), readFileSync(join(subs, `agent-${second}.jsonl`), 'utf8').replaceAll(`"agentId":"${second}"`, `"agentId":"${first}"`));
    const forged = withRepo(forgedDir);
    expect(forged, 2, 'unverified'); assert.match(reasons(forged), /another agent id/);
    assert.deepEqual(forged.out.coverage.actors.map((a) => a.actor), ['main', first, second]);
    ok('a worker file whose records carry another agent id than its name is unverified, and still attributed by its name');
  }

  // ---- a lens whose worker never received its SKILL.md -----------------------------------
  {
    const [first] = WORKER_IDS;
    const unread = repoFixture('skill-not-read');
    expect(unread, 1, 'violations');
    assert.equal(unread.out.skills_not_received.length, 1, unread.text);
    assert.deepEqual([unread.out.skills_not_received[0].lens, unread.out.skills_not_received[0].actor, unread.out.skills_not_received[0].agent_type], ['code-quality', first, 'seatrial-lens']);
    assert.match(unread.out.skills_not_received[0].reason, /names the path/);
    assert.deepEqual(unread.out.overclaimed, []); assert.deepEqual(unread.out.lost, []);
    ok('a lens whose worker read every source file and never its SKILL.md is reported; a prompt that names the path is not receipt');
    const human = node(TOOL, '--transcripts', join(FIX, 'skill-not-read', 'transcripts'), '--audit-dir', join(FIX, 'skill-not-read', 'audit'), '--repo', join(FIX, 'skill-not-read', 'repo'));
    assert.equal(human.status, 1, human.stdout); assert.ok(human.stdout.includes('code-quality') && human.stdout.includes('SKILL.md'), human.stdout);
    ok('the plain output names the lens and its SKILL.md');
    const byRead = repoFixture('whole-reads');
    assert.deepEqual(byRead.out.coverage.skills.map((s) => [s.lens, s.actor, s.received, s.route]), [['code-quality', first, true, 'read']]);
    ok('the nearest clean case: the worker read the SKILL.md whole');
    const byPrompt = repoFixture('skill-in-prompt');
    expect(byPrompt, 0, 'clean');
    assert.deepEqual(byPrompt.out.coverage.skills.map((s) => [s.lens, s.received, s.route]), [['code-quality', true, 'prompt']]);
    ok('the nearest clean case by the other route: the spawn prompt holds the skill\'s text');

    const part = reading([readOf(SKILL_FILE, { limit: 5 }), ...SOURCES]);
    expect(part, 1, 'violations'); assert.match(part.out.skills_not_received[0].reason, /5 of 14/);
    ok('a SKILL.md read in part is not received');
    const otherLens = { ...REPO, '.claude/skills/code-audit/SKILL.md': '# code-audit (a stand-in)\n\nAnother invented skill.\n' };
    const wrong = withRepo(variant({ repo: otherLens, steps: [{ spawn: readingWorker({ steps: [readOf('.claude/skills/code-audit/SKILL.md', {}, otherLens), ...SOURCES] }) }, { bash: appendCommand(FINDINGS) }] }));
    expect(wrong, 1, 'violations'); assert.equal(wrong.out.skills_not_received[0].lens, 'code-quality');
    ok('reading another lens\'s SKILL.md is not receipt of this one');
    const cutPrompt = reading(SOURCES, { prompt: `${LENS_PROMPT}\n\n${REPO[SKILL_FILE].slice(0, 200)}` });
    expect(cutPrompt, 1, 'violations');
    ok('a prompt that holds part of the skill\'s text is not receipt');
    const home = reading([{ read: '/home/operator/.claude/skills/code-quality/SKILL.md', text: REPO[SKILL_FILE] }, ...SOURCES]);
    expect(home, 0, 'clean'); assert.equal(home.out.coverage.skills[0].route, 'read');
    ok('the skill read from another directory, with the bytes of the lens\'s SKILL.md, is received: the text decides, not the path');
    const stale = reading([{ read: `${CWD}/${SKILL_FILE}`, text: REPO[SKILL_FILE].replace('Loops', 'Recursion') }, ...SOURCES]);
    expect(stale, 2, 'unverified'); assert.match(reasons(stale), /SKILL\.md now on disk/); assert.deepEqual(stale.out.skills_not_received, []);
    ok('a SKILL.md that differs from the one now on disk cannot be judged');

    const bare = { ...COVER }; delete bare.lens;
    const untold = reading([SKILL_READ, ...SOURCES], { prompt: LENS_PROMPT, reply: lensReply([], bare) }, { ledger: [], report: reportFor([]) });
    expect(untold, 2, 'unverified'); assert.match(reasons(untold), /which lens/);
    ok('a lens worker whose reply and prompt name no lens is unverified, not clean');
    const toldByPrompt = reading(SOURCES, { reply: lensReply([], bare) }, { ledger: [], report: reportFor([]) });
    expect(toldByPrompt, 1, 'violations'); assert.equal(toldByPrompt.out.skills_not_received[0].lens, 'code-quality');
    expect(reading([SKILL_READ, ...SOURCES], { reply: lensReply([], bare) }, { ledger: [], report: reportFor([]) }), 0, 'clean');
    ok('a worker that returned no finding is tied to its lens by the SKILL.md path in its prompt');
    const noRecord = reading([SKILL_READ, ...SOURCES], { reply: `\`\`\`jsonl\n${FINDINGS.map(line).join('\n')}\n\`\`\`\n` });
    expect(noRecord, 2, 'unverified'); assert.match(reasons(noRecord), /no coverage record/);
    ok('a lens reply with no coverage record leaves the files it examined unchecked: unverified');
    const passing = reading(SOURCES, { type: 'general-purpose', reply: 'I did not need the skill at .claude/skills/code-quality/SKILL.md for this.' }, { ledger: [], report: reportFor([]) });
    expect(passing, 2, 'unverified'); assert.deepEqual(passing.out.skills_not_received, []); assert.deepEqual(passing.out.coverage.skills, []);
    ok('a worker of another type is not tied to a lens by a path in its prompt');
    const general = reading(SOURCES, { type: 'general-purpose' });
    expect(general, 1, 'violations'); assert.equal(general.out.skills_not_received[0].agent_type, 'general-purpose');
    ok('a worker of another type that returned a lens\'s findings needed that lens\'s skill too');
    const verdicts = '```json\n[]\n```\n';
    expect(withRepo(variant({ repo: REPO, steps: [{ spawn: readingWorker() }, { bash: appendCommand(FINDINGS) }, { spawn: { type: 'seatrial-verifier', description: 'Verify', prompt: 'Verify these findings.', steps: [readOf(CAPTURE)], reply: verdicts } }] })), 0, 'clean');
    ok('a verifier worker runs no lens and needs no skill');

    const noSkill = { ...REPO }; delete noSkill[SKILL_FILE];
    const missingDir = variant({ repo: noSkill, steps: [{ spawn: readingWorker({ steps: SOURCES }) }, { bash: appendCommand(FINDINGS) }] });
    const missing = withRepo(missingDir);
    expect(missing, 2, 'unverified'); assert.match(reasons(missing), /SKILL\.md is not at/);
    const skillsDir = join(root, 'skills-elsewhere'); mkdirSync(join(skillsDir, 'code-quality'), { recursive: true }); writeFileSync(join(skillsDir, 'code-quality', 'SKILL.md'), REPO[SKILL_FILE]);
    const located = withRepo(missingDir, '--skills', skillsDir);
    expect(located, 1, 'violations'); assert.equal(located.out.skills_not_received.length, 1);
    ok('with no SKILL.md where the lens\'s skill should be, the audit cannot judge; --skills names another directory');

    const inSession = (steps) => withRepo(variant({ repo: REPO, steps: [...steps, { bash: appendCommand(FINDINGS) }] }));
    const alone = inSession(SOURCES);
    expect(alone, 1, 'violations'); assert.deepEqual([alone.out.skills_not_received[0].lens, alone.out.skills_not_received[0].actor], ['code-quality', 'main']);
    expect(inSession([SKILL_READ, ...SOURCES]), 0, 'clean');
    const beside = inSession([...SOURCES, { spawn: { type: 'seatrial-verifier', description: 'Verify', prompt: 'Verify these findings.', steps: [readOf(CAPTURE)], reply: verdicts } }]);
    expect(beside, 1, 'violations'); assert.equal(beside.out.skills_not_received[0].actor, 'main');
    ok('a verifier beside it is no worker whose lens could not be told: the session is still the one reported');
    ok('a lens in the ledger that no worker returned was run by the session, which must have read the skill itself');
  }

  // ---- the output, and what the script touches ------------------------------------------
  {
    const dir = variant(after());
    const snapshot = (d) => readdirSync(d, { recursive: true }).sort().map((n) => { const p = join(d, n); return statSync(p).isDirectory() ? n : `${n}:${createHash('sha256').update(readFileSync(p)).digest('hex')}`; });
    const before = snapshot(dir);
    const out = join(root, 'out.json');
    const session = join(dir, 'transcripts', readdirSync(join(dir, 'transcripts')).find((n) => n.endsWith('.jsonl')));
    const res = node(TOOL, '--transcripts', session, '--ledger', join(dir, 'audit', 'raw-findings.jsonl'), '--report', join(dir, 'audit', 'report.json'), '--out', out, '--json');
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.deepEqual(snapshot(dir), before); ok('the script changes no file under the transcripts or the audit directory');
    const written = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(written, JSON.parse(res.stdout)); ok('--out writes the JSON that --json prints');
    assert.equal(written.tool, 'audit-transcript'); assert.equal(written.format_version, 1);
    assert.equal(written.ledger.sha256, createHash('sha256').update(readFileSync(join(dir, 'audit', 'raw-findings.jsonl'))).digest('hex'));
    assert.equal(written.ledger.lines, 3);
    assert.equal(written.transcripts.length, 2); assert.ok(written.transcripts.every((t) => /^[0-9a-f]{64}$/.test(t.sha256) && t.records > 0));
    ok('the output names the ledger and each transcript it read by SHA-256');
    const blocked = node(TOOL, '--transcripts', session, '--audit-dir', join(dir, 'audit'), '--out', join(root, 'no-such-directory', 'out.json'));
    assert.equal(blocked.status, 2, blocked.stdout + blocked.stderr); assert.match(blocked.stderr, /unverified/);
    ok('an output file that cannot be written ends unverified, exit 2, not as a violation');
    assert.equal(written.workers.length, 1); assert.equal(written.workers[0].agent_type, 'seatrial-lens'); assert.equal(written.workers[0].records, 3);
    ok('a session given as a file is read with the workers beside it');
  }

  // ---- the gate, given the audit's output -------------------------------------------------
  {
    const gate = (name, withAudit = true) => {
      const out = join(root, `gate-${name}.json`);
      node(TOOL, '--transcripts', join(FIX, name, 'transcripts'), '--audit-dir', join(FIX, name, 'audit'), '--out', out);
      return node(GATE, join(FIX, name, 'audit'), ...(withAudit ? ['--transcript-audit', out] : []));
    };
    const alone = gate('lost-finding', false);
    assert.equal(alone.status, 0, alone.stdout); assert.match(alone.stdout, /not audited/);
    ok('the gate without the audit\'s output passes the ledger that lost a finding, and says the transcripts were not audited');
    const lost = gate('lost-finding');
    assert.equal(lost.status, 1, lost.stdout);
    assert.ok(lost.stdout.includes('a lost finding') && lost.stdout.includes('QUAL-003') && lost.stdout.includes('Retry loop has no upper bound'), lost.stdout);
    ok('given the audit\'s output, the gate fails on the lost finding and prints its text');
    const clean = gate('all-appended');
    assert.equal(clean.status, 0, clean.stdout); assert.ok(!clean.stdout.includes('not audited'), clean.stdout);
    ok('given a clean output for this ledger, the gate passes');
    assert.equal(gate('renumbered').status, 0); ok('the gate passes the renumbered append');
    const rewrite = gate('write-over-ledger');
    assert.equal(rewrite.status, 1, rewrite.stdout); assert.match(rewrite.stdout, /not an append/);
    assert.equal(gate('shell-redirect-rewrite').status, 1); assert.equal(gate('write-creates-ledger').status, 0);
    ok('the gate fails on each reported ledger write and passes the write that created the ledger');
    const version = gate('unknown-version');
    assert.equal(version.status, 1, version.stdout); assert.match(version.stdout, /could not judge/);
    ok('the gate fails on an output that is unverified');
    const stale = join(root, 'gate-all-appended.json');
    const moved = node(GATE, join(FIX, 'renumbered', 'audit'), '--transcript-audit', stale);
    assert.equal(moved.status, 1, moved.stdout); assert.match(moved.stdout, /different ledger/);
    ok('the gate fails on an output computed for another ledger');
    const gateRepo = (name) => {
      const out = join(root, `gate-repo-${name}.json`);
      node(TOOL, '--transcripts', join(FIX, name, 'transcripts'), '--audit-dir', join(FIX, name, 'audit'), '--repo', join(FIX, name, 'repo'), '--out', out);
      return node(GATE, join(FIX, name, 'audit'), '--transcript-audit', out);
    };
    const claimed = gateRepo('partial-read');
    assert.equal(claimed.status, 1, claimed.stdout); assert.ok(claimed.stdout.includes('files_examined') && claimed.stdout.includes('10 of 41'), claimed.stdout);
    ok('the gate fails on a file listed as examined that was read in part');
    const skill = gateRepo('skill-not-read');
    assert.equal(skill.status, 1, skill.stdout); assert.match(skill.stdout, /never received its SKILL\.md/);
    ok('the gate fails on a lens whose worker never received its SKILL.md');
    assert.equal(gateRepo('whole-reads').status, 0); assert.equal(gateRepo('skill-in-prompt').status, 0); assert.equal(gateRepo('two-workers').status, 0);
    ok('the gate passes the three clean fixtures with their reads judged');
  }
  console.log(`${count} transcript-audit checks passed`);
} finally { rmSync(root, { recursive: true, force: true }); }
