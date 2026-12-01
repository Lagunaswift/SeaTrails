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

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkAssurance, hash, canonical, findingHash } from './assurance.mjs';
const here = fileURLToPath(new URL('.', import.meta.url));
let count = 0;
const dir = mkdtempSync(join(tmpdir(), 'seatrial-assurance-'));
try {
  execFileSync('git', ['init', '-q', dir]);
  writeFileSync(join(dir, 'a.js'), 'export const get = (db, id) => db.get(id);\n');
  execFileSync('git', ['-C', dir, 'add', 'a.js']);
  const evidence = join(dir, 'evidence');
  const capture = (...args) => execFileSync(process.execPath, [join(here, 'capture-source.mjs'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  capture('init', dir, evidence);
  capture('read', dir, evidence, 'author', 'audit', 'code-audit', 'a.js');
  capture('read', dir, evidence, 'verifier', 'review', 'code-audit', 'a.js');
  const manifest = JSON.parse(readFileSync(join(evidence, 'manifest.json')));
  const logs = readFileSync(join(evidence, 'reads.jsonl'), 'utf8');
  const head = JSON.parse(logs.trim().split('\n').pop()).receipt_sha256;
  const finding = { id: 'SEC-001', lens: 'code-audit', category: 'security', severity: 'high',
    title: 'Object access lacks ownership check', issue: 'A user can request another owner’s record.', consequence: 'Private records disclosed.', fix: 'Check owner before returning the record.',
    location: { file: 'a.js', line: 1 }, confidence_type: 'factual', verification: { status: 'verified', evidence: 'a.js:1 — `db.get(id)` is not owner scoped.' } };
  const report = { assurance_version: 1, scope: { lenses_selected: ['code-audit'], lenses_run: ['code-audit'] },
    coverage: { files_total: 1, files_examined: 1, receipt_head: head, areas_total: 1, matrix: [{ lens: 'code-audit', files: ['a.js'] }] },
    findings: [finding], dropped: [], reconciliation: { raw: 1, reported: 1, dropped: 0, merged: 0 }, remediation_order: [{ id: finding.id, reason: 'Prevent record disclosure.' }] };
  const review = { finding_id: finding.id, finding_sha256: findingHash(finding), manifest_sha256: hash(canonical(manifest)),
    auditor: 'author', reviewer: 'verifier', verdict: 'supported', claim: 'Record access is not owner scoped.', preconditions: 'Caller can choose an id.',
    data_flow: 'id goes directly to db.get.', counterevidence: 'No caller identity is accepted by this function; upstream restrictions require a separate check.',
    rationale: 'At this function boundary the supplied id is unrestricted.', citations: [{ file: 'a.js', start: 1, end: 1, quote: 'export const get = (db, id) => db.get(id);' }] };
  const save = reviews => writeFileSync(join(evidence, 'reviews.json'), JSON.stringify(reviews));
  save([review]);
  const check = (r = report) => checkAssurance(r, [finding], dir, evidence);
  assert.equal(check().files_delivered, 1); count++;
  const rejectReview = (name, change, pattern) => { const r = JSON.parse(JSON.stringify(review)); change(r); save([r]); assert.throws(() => check(), pattern, name); count++; save([review]); };
  rejectReview('fabricated quote', r => r.citations[0].quote = 'auth.requireOwner(id)', /quotation does not match/);
  rejectReview('stale finding', r => r.finding_sha256 = '0'.repeat(64), /stale review/);
  rejectReview('same reviewer', r => r.reviewer = r.auditor, /separate reviewer/);
  rejectReview('unobserved reviewer', r => r.reviewer = 'invented', /no delivery/);
  rejectReview('contradicted verdict', r => r.verdict = 'refuted', /verdict conflicts/);
  rejectReview('no counterevidence', r => r.counterevidence = '', /missing counterevidence/);
  rejectReview('escape', r => r.citations[0].file = '../a.js', /finding location/);
  rejectReview('invalid line', r => r.citations[0].start = 0, /quotation range/);
  save([]); assert.throws(() => check(), /missing semantic review/); count++; save([review]);
  save([review, review]); assert.throws(() => check(), /duplicate/); count++; save([review]);
  const changed = JSON.parse(JSON.stringify(report)); changed.coverage.files_examined = 0;
  assert.throws(() => check(changed), /counts differ/); count++;
  changed.coverage.files_examined = 1; changed.coverage.matrix[0].files = [];
  assert.throws(() => check(changed), /coverage files differ/); count++;
  writeFileSync(join(evidence, 'reads.jsonl'), logs.split('\n').slice(1).join('\n'));
  assert.throws(() => check(), /broken read receipt chain/); count++;
  writeFileSync(join(evidence, 'reads.jsonl'), logs);
  writeFileSync(join(dir, 'a.js'), 'changed'); assert.throws(() => check(), /inventory changed/); count++;
  writeFileSync(join(dir, 'a.js'), 'export const get = (db, id) => db.get(id);\n');
  writeFileSync(join(dir, 'new.js'), 'new file'); execFileSync('git', ['-C', dir, 'add', 'new.js']);
  assert.throws(() => check(), /inventory changed/); count++;
  execFileSync('git', ['-C', dir, 'rm', '--cached', 'new.js']);
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  writeFileSync(join(dir, 'raw-findings.jsonl'), JSON.stringify(finding));
  const rendered = spawnSync(process.execPath, [join(here, 'render-report.mjs'), dir, '--repo', dir, '--assurance', evidence], { encoding: 'utf8' });
  assert.equal(rendered.status, 0, rendered.stderr); assert.match(rendered.stdout, /source quotes/); count++;
  const missing = spawnSync(process.execPath, [join(here, 'render-report.mjs'), dir], { encoding: 'utf8' });
  assert.equal(missing.status, 2); assert.equal(missing.stdout, ''); count++;
  // Dropped findings also need a source-bound refutation, not an unexamined dismissal.
  const dropped = JSON.parse(JSON.stringify(report)); dropped.findings = []; dropped.dropped = [{ id: finding.id }];
  save([{ ...review, verdict: 'refuted' }]); assert.equal(check(dropped).reviews, 1); count++;
  save([]); assert.throws(() => check(dropped), /missing semantic review/); count++;
  // ---- receipts for a worker's own read, checked against the host's transcripts -------
  // A read-only worker cannot call capture: it reads the file with its own Read, and
  // the controller registers `capture-source.mjs receipt` under the id the host gave
  // that worker. The gate counts such a receipt only when audit-transcript.mjs, run
  // with --repo over the session transcripts, shows that actor reading the file whole.
  const T = await import('./fixtures/transcript/build.mjs');
  const text = 'export const get = (db, id) => db.get(id);\n';
  const skills = join(dir, 'skills-elsewhere', 'code-audit'); mkdirSync(skills, { recursive: true }); writeFileSync(join(skills, 'SKILL.md'), '# code-audit (a stand-in for this suite)\n');
  const skillRead = { read: '/work/skills/code-audit/SKILL.md', text: '# code-audit (a stand-in for this suite)\n' };
  const fileRead = (range = {}) => ({ read: `${T.CWD}/a.js`, text, ...range });
  // One session: a lens worker and a verifier, each with its own file. `auditorReads` is what the lens worker read.
  let sessions = 0;
  const hostRecord = (auditorReads, verifierReads = [fileRead()]) => {
    const where = join(dir, `session-${++sessions}`);
    // The verifier is spawned first so that the id the builder gives each worker does not move with what the lens worker read.
    T.write(where, T.build({ steps: [
      { spawn: { type: 'seatrial-verifier', description: 'Verify SEC-001', prompt: 'Verify SEC-001.', steps: verifierReads, reply: '```json\n[]\n```\n' } },
      { spawn: T.lensWorker({ prompt: 'Run the code-audit lens over a.js.', steps: [skillRead, ...auditorReads], reply: T.lensReply([finding], { lens: 'code-audit', files_examined: [] }) }) }] }));
    const out = join(where, 'transcript-audit.json');
    const res = spawnSync(process.execPath, [join(here, 'audit-transcript.mjs'), '--transcripts', join(where, 'transcripts'), '--ledger', join(dir, 'raw-findings.jsonl'), '--report', join(dir, 'report.json'),
      '--repo', dir, '--recorded-root', T.CWD, '--skills', join(dir, 'skills-elsewhere'), '--out', out, '--json'], { encoding: 'utf8' });
    return { out, status: res.status, audit: JSON.parse(res.stdout) };
  };
  const host = hostRecord([fileRead()]);
  assert.equal(host.status, 0, JSON.stringify(host.audit.unverified)); assert.equal(host.audit.verdict, 'clean');
  const idOf = (audit, type) => audit.workers.find(w => w.agent_type === type).agent_id;
  const auditorId = idOf(host.audit, 'seatrial-lens'), verifierId = idOf(host.audit, 'seatrial-verifier');
  assert.notEqual(auditorId, verifierId); count++;
  // A second evidence directory whose receipts are for the workers' own reads.
  const own = join(dir, 'evidence-own');
  capture('init', dir, own);
  const silent = capture('receipt', dir, own, auditorId, 'audit', 'code-audit', 'a.js');
  capture('receipt', dir, own, verifierId, 'review', 'code-audit', 'a.js');
  const ownLog = readFileSync(join(own, 'reads.jsonl'), 'utf8');
  const ownReceipts = ownLog.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(silent.length, 0); assert.deepEqual(ownReceipts.map(r => [r.actor, r.role, r.route]), [[auditorId, 'audit', 'worker-read'], [verifierId, 'review', 'worker-read']]); count++;
  const ownManifest = JSON.parse(readFileSync(join(own, 'manifest.json')));
  const ownReport = JSON.parse(JSON.stringify(report)); ownReport.coverage.receipt_head = ownReceipts[1].receipt_sha256;
  const ownReview = { ...review, manifest_sha256: hash(canonical(ownManifest)), auditor: auditorId, reviewer: verifierId };
  const saveOwn = reviews => writeFileSync(join(own, 'reviews.json'), JSON.stringify(reviews));
  saveOwn([ownReview]);
  const checkOwn = (reads, r = ownReport) => checkAssurance(r, [finding], dir, own, reads);
  assert.throws(() => checkOwn(undefined), /worker's own read and no transcript audit/); count++;
  assert.equal(checkOwn(host.audit.coverage).files_delivered, 1); assert.equal(checkOwn(host.audit.coverage).receipts_backed, 2); count++;
  // The acceptance line: a partial read does not count toward files_examined.
  const partial = hostRecord([fileRead({ limit: 1 })]);
  assert.deepEqual(partial.audit.coverage.actors.find(a => a.actor === auditorId).files_examined, []);
  assert.throws(() => checkOwn(partial.audit.coverage), new RegExp(`not backed by the host's record: no transcript shows ${auditorId} reading a.js whole`)); count++;
  const inTwo = hostRecord([fileRead({ limit: 1 }), fileRead({ offset: 2, limit: 5 })]);
  assert.equal(idOf(inTwo.audit, 'seatrial-lens'), auditorId); assert.equal(idOf(partial.audit, 'seatrial-verifier'), verifierId);
  assert.equal(checkOwn(inTwo.audit.coverage).files_delivered, 1); count++;
  // Identities come from the host: the names a controller types are no actor the transcripts hold.
  save([review]);
  assert.throws(() => checkAssurance(report, [finding], dir, evidence, host.audit.coverage), /no transcript shows author reading a\.js whole/); count++;
  assert.equal(check().files_delivered, 1); count++;
  // One worker registered as auditor and reviewer is one actor, whatever the controller would call it.
  const lone = join(dir, 'evidence-lone');
  capture('init', dir, lone);
  capture('receipt', dir, lone, auditorId, 'audit', 'code-audit', 'a.js'); capture('receipt', dir, lone, auditorId, 'review', 'code-audit', 'a.js');
  const loneHead = JSON.parse(readFileSync(join(lone, 'reads.jsonl'), 'utf8').trim().split('\n').pop()).receipt_sha256;
  const loneReport = JSON.parse(JSON.stringify(report)); loneReport.coverage.receipt_head = loneHead;
  writeFileSync(join(lone, 'reviews.json'), JSON.stringify([{ ...review, manifest_sha256: hash(canonical(JSON.parse(readFileSync(join(lone, 'manifest.json'))))), auditor: auditorId, reviewer: auditorId }]));
  assert.throws(() => checkAssurance(loneReport, [finding], dir, lone, host.audit.coverage), /separate reviewer/); count++;
  // A whole read of other bytes backs nothing, and an audit that judged no read backs nothing.
  const otherBytes = JSON.parse(JSON.stringify(host.audit.coverage)); for (const r of otherBytes.reads) r.sha256 = '0'.repeat(64);
  assert.throws(() => checkOwn(otherBytes), /not backed/); count++;
  assert.throws(() => checkOwn(null), /holds no reads/); count++;
  // A route the gate does not know is refused, with the chain intact.
  const rechain = records => { let previous = hash(canonical(ownManifest)); return records.map(r => { const { receipt_sha256, ...body } = r; body.previous = previous; previous = hash(canonical(body)); return { ...body, receipt_sha256: previous }; }); };
  const odd = rechain(ownReceipts.map(r => ({ ...r, route: 'prompt' })));
  writeFileSync(join(own, 'reads.jsonl'), odd.map(r => JSON.stringify(r)).join('\n') + '\n');
  const oddReport = JSON.parse(JSON.stringify(ownReport)); oddReport.coverage.receipt_head = odd[1].receipt_sha256;
  assert.throws(() => checkOwn(host.audit.coverage, oddReport), /invalid source delivery receipt/); count++;
  writeFileSync(join(own, 'reads.jsonl'), ownLog);
  // End to end through the gate: the same receipts pass with the host's record, and fail without it or beside a partial read.
  writeFileSync(join(dir, 'report-own.json'), JSON.stringify(ownReport));
  const gate = (...extra) => { const res = spawnSync(process.execPath, [join(here, 'audit-check.mjs'), '--ledger', join(dir, 'raw-findings.jsonl'), '--report', join(dir, 'report-own.json'), '--repo', dir, '--assurance', own, '--json', ...extra], { encoding: 'utf8' }); return { status: res.status, out: JSON.parse(res.stdout) }; };
  const backed = gate('--transcript-audit', host.out);
  assert.equal(backed.status, 0, JSON.stringify(backed.out.failures)); assert.equal(backed.out.assurance.receipts_backed, 2); count++;
  const unbacked = gate();
  assert.equal(unbacked.status, 1); assert.match(unbacked.out.failures.join('\n'), /no transcript audit/); count++;
  const short = gate('--transcript-audit', partial.out);
  assert.equal(short.status, 1); assert.match(short.out.failures.join('\n'), /not backed by the host's record/); count++;
  console.log(`${count} assurance integration checks passed`);
} finally { rmSync(dir, { recursive: true, force: true }); }
