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

// Observation records end to end: capture, record, gate, render.
// Every rejection below is evidence that is missing, stale, altered,
// inapplicable or contradicted. The gate must fail closed on each.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { hash, canonical, findingHash } from './assurance.mjs';
import { observe, changedLines } from './observation.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'seatrial-observation-'));
// A probe runs only under the operator's allow (observation-contract.md, "Who decides that a probe
// runs"). Every repository this suite probes is built under root, so its run carries an allow for
// root. The checks of the allow itself set, replace or remove it per call.
process.env.SEATRIAL_ALLOW_PROBES = root;
let count = 0;
const ok = (name) => { count++; if (process.env.VERBOSE) console.log(`✔  ${name}`); };

const VULNERABLE = `const BASE = 'https://app.invalid';
export function nextUrl(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//')) return BASE + '/';
  return new URL(next, BASE).href;
}
`;
const FIXED = `const BASE = 'https://app.invalid';
export function nextUrl(next) {
  const url = new URL(typeof next === 'string' ? next : '/', BASE);
  return url.origin === BASE ? url.href : BASE + '/';
}
`;
const RECORDS = `export function getRecord(db, actor, id) {
  return db.find((row) => row.id === id);
}
`;
const QUOTA = `export function allow(state, limit) {
  if (state.count >= limit) return false;
  state.count += 1;
  return true;
}
`;
const PREAMBLE = `import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const load = (file) => import(pathToFileURL(join(process.env.SEATRIAL_SNAPSHOT, file)));
const step = (action, expected, observed) => appendFileSync(process.env.SEATRIAL_STEPS, JSON.stringify({ action, expected, observed }) + '\\n');
`;
const REDIRECT_PROBE = `${PREAMBLE}const { nextUrl } = await load('src/redirect.mjs');
console.log('probing redirect handling');
step('nextUrl("/account")', 'https://app.invalid/account', nextUrl('/account'));
step('origin of nextUrl("/\\\\evil.invalid")', 'https://app.invalid', new URL(nextUrl('/\\\\evil.invalid')).origin);
`;
const QUOTA_PROBE = `${PREAMBLE}const { allow } = await load('src/quota.mjs');
const state = { count: 0 };
const admitted = [1, 2, 3, 4, 5].filter(() => allow(state, 3)).length;
step('five requests against a limit of three', 3, admitted);
`;
// Never touches the target: it reports a deviation whatever the code does.
const FAKE_PROBE = `${PREAMBLE}step('assert the defect', 'safe', 'vulnerable');\n`;

const repo = join(root, 'repo');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
mkdirSync(join(repo, 'src'), { recursive: true });
execFileSync('git', ['init', '-q', repo]);
const SOURCES = { 'src/redirect.mjs': VULNERABLE, 'src/records.mjs': RECORDS, 'src/quota.mjs': QUOTA };
for (const [file, text] of Object.entries(SOURCES)) writeFileSync(join(repo, file), text);
git('add', '.');
const FILES = Object.keys(SOURCES).sort();

const finding = (id, file, over = {}) => ({ id, lens: 'code-audit', category: id.startsWith('SEC') ? 'security' : 'correctness', severity: 'high',
  title: `Defect in ${file}`, issue: 'The function does not hold its contract.', consequence: 'A caller is misled.', fix: 'Correct the guard.',
  location: { file, line: 2 }, confidence_type: 'factual',
  verification: { status: 'verified', evidence: `${file}:2 — \`${SOURCES[file].split('\n')[1].trim().slice(0, 30)}\`` }, ...over });
const withVerification = (f, extra) => ({ ...f, verification: { ...f.verification, ...extra } });

let serial = 0;
// A scenario audits the shared repository unless it is handed another one and its files.
function scenario(target = repo, files = FILES) {
  const own = ++serial; // names this scenario's directories, so two scenarios can be open at once
  const evidence = join(root, `evidence-${own}`);
  const cli = (script, ...args) => execFileSync(process.execPath, [join(here, script), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  cli('capture-source.mjs', 'init', target, evidence);
  for (const file of files) { cli('capture-source.mjs', 'read', target, evidence, 'author', 'audit', 'code-audit', file); cli('capture-source.mjs', 'read', target, evidence, 'verifier', 'review', 'code-audit', file); }
  const manifest = JSON.parse(readFileSync(join(evidence, 'manifest.json'), 'utf8'));
  const lastReceipt = (name) => { const text = existsSync(join(evidence, name)) ? readFileSync(join(evidence, name), 'utf8').trim() : ''; return text ? JSON.parse(text.split('\n').pop()).receipt_sha256 : hash(canonical(manifest)); };
  let specs = 0;
  const record = (spec, files = {}) => {
    const dir = join(root, `spec-${own}-${++specs}`); mkdirSync(dir);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    writeFileSync(join(dir, 'spec.json'), JSON.stringify({ actor: 'verifier', ...spec }));
    return observe(target, evidence, join(dir, 'spec.json'));
  };
  const probe = (subject, file, source, over = {}, extra = {}) => record({ kind: 'execution', surface: 'process', fidelity: 'real', subject,
    claim: `Behaviour of ${file} against its contract.`, targets: [file], probe: { files: ['probe.mjs'], command: [process.execPath, '{probe}/probe.mjs'] }, ...over },
    { 'probe.mjs': source, ...extra });
  const gate = ({ findings = [], dropped = [], ledger = null, version = 2, coverage = {}, reviewOver = () => {}, reportOver = {} }) => {
    const raw = ledger || [...findings, ...dropped.map(d => d.raw)];
    const report = { assurance_version: version, scope: { lenses_selected: ['code-audit'], lenses_run: ['code-audit'] },
      coverage: { files_total: files.length, files_examined: files.length, receipt_head: lastReceipt('reads.jsonl'), areas_total: 1,
        matrix: [{ lens: 'code-audit', files }], ...(version === 2 ? { observation_head: lastReceipt('observations.jsonl') } : {}), ...coverage },
      findings, dropped: dropped.map(({ raw: _raw, ...d }) => d),
      reconciliation: { raw: raw.length, reported: findings.length, merged: 0, dropped: dropped.length },
      remediation_order: findings.filter(f => f.severity === 'high').map(f => ({ id: f.id, reason: 'Close the demonstrated defect.' })), ...reportOver };
    const review = (f, verdict) => { const r = { finding_id: f.id, finding_sha256: findingHash(f), manifest_sha256: hash(canonical(manifest)), auditor: 'author', reviewer: 'verifier', verdict,
      claim: 'The function does not hold its contract.', preconditions: 'A caller supplies the input.', data_flow: 'The argument reaches the return value.',
      counterevidence: 'No other guard exists in this module.', rationale: 'The quoted line decides the outcome.',
      observation_review: 'The probe imports the cited module from the snapshot and calls the exported function; it shows this input only.',
      citations: [{ file: f.location.file, start: 2, end: 2, quote: SOURCES[f.location.file].split('\n')[1] }] }; reviewOver(r); return r; };
    writeFileSync(join(evidence, 'reviews.json'), JSON.stringify([...findings.filter(f => f.verification.status === 'verified').map(f => review(f, 'supported')), ...dropped.map(d => review(d.raw, 'refuted'))]));
    const audit = join(root, `audit-${own}-${++specs}`); mkdirSync(audit);
    writeFileSync(join(audit, 'report.json'), JSON.stringify(report));
    writeFileSync(join(audit, 'raw-findings.jsonl'), raw.map(f => JSON.stringify(f)).join('\n'));
    const res = spawnSync(process.execPath, [join(here, 'audit-check.mjs'), audit, '--repo', target, '--assurance', evidence, '--json'], { encoding: 'utf8' });
    return { ...JSON.parse(res.stdout), audit };
  };
  return { evidence, record, probe, gate };
}
const accepts = (name, result) => { assert.equal(result.ok, true, `${name}: ${(result.failures || []).join(' | ')}`); ok(name); return result; };
const rejects = (name, result, pattern) => { assert.equal(result.ok, false, `${name}: expected rejection`); assert.match(result.failures.join('\n'), pattern, name); ok(name); };
const CONTROL = { control: { replace: [{ file: 'src/redirect.mjs', with: 'fixed.mjs' }] } };
const REDIRECT = finding('SEC-001', 'src/redirect.mjs');
const reproduce = (s) => s.probe('SEC-001', 'src/redirect.mjs', REDIRECT_PROBE, CONTROL, { 'fixed.mjs': FIXED });

try {
  // ---- a reproduced defect ----------------------------------------------------
  {
    const s = scenario();
    const o = reproduce(s);
    assert.equal(o.execution.result, 'deviation'); assert.equal(o.execution.control_status, 'discriminating');
    assert.equal(o.execution.subject.steps, 2); assert.equal(o.execution.subject.deviations, 1);
    assert.deepEqual(o.execution.control.replace[0].changed, changedLines(Buffer.from(VULNERABLE), Buffer.from(FIXED))); ok('probe deviates on the snapshot and conforms under the control replacement');
    const reported = withVerification(REDIRECT, { basis: 'runtime-reproduction', observations: [o.id] });
    const passed = accepts('runtime-reproduction backed by a discriminating observation is accepted', s.gate({ findings: [reported] }));
    assert.equal(passed.assurance.observations[0].control_status, 'discriminating'); ok('gate result carries the observation summary');
    const rendered = spawnSync(process.execPath, [join(here, 'render-report.mjs'), passed.audit, '--repo', repo, '--assurance', s.evidence], { encoding: 'utf8' });
    assert.equal(rendered.status, 0, rendered.stderr);
    assert.match(rendered.stdout, /runtime reproduction/); assert.match(rendered.stdout, /OBS-001/); assert.match(rendered.stdout, /## Observations/); ok('renderer names the evidence basis and lists the observation');
    // Export for another tool: gated, sealed, and refused when the audit does not pass.
    const exportCli = (...args) => spawnSync(process.execPath, [join(here, 'export-findings.mjs'), ...args], { encoding: 'utf8' });
    const exported = exportCli(passed.audit, '--repo', repo, '--assurance', s.evidence);
    assert.equal(exported.status, 0, exported.stderr);
    const bundle = JSON.parse(exported.stdout);
    assert.equal(bundle.format, 'seatrial-findings/1'); assert.equal(bundle.findings[0].evidence_basis, 'runtime-reproduction');
    assert.equal(bundle.findings[0].observations[0].control_status, 'discriminating'); assert.equal(bundle.findings[0].severity, 'high');
    assert.equal(bundle.source.manifest_sha256, passed.assurance.manifest_sha256); assert.equal(bundle.producer.evidence_level, 'assurance-2');
    const bundlePath = join(root, 'bundle.json'); writeFileSync(bundlePath, exported.stdout);
    assert.equal(exportCli('--verify', bundlePath).status, 0); ok('export: a gated audit yields a sealed bundle that carries the evidence basis');
    const softened = JSON.parse(exported.stdout); softened.findings[0].severity = 'low'; writeFileSync(bundlePath, JSON.stringify(softened));
    const refused = exportCli('--verify', bundlePath); assert.equal(refused.status, 2); assert.match(refused.stderr, /SEC-001 was altered/); ok('export: a consumer-side severity edit breaks the seal');
    const promoted = JSON.parse(exported.stdout); promoted.findings.push({ id: 'GAME-001', title: 'Added downstream' }); writeFileSync(bundlePath, JSON.stringify(promoted));
    assert.match(exportCli('--verify', bundlePath).stderr, /altered after export/); ok('export: a finding added downstream breaks the seal');
    const failing = s.gate({ findings: [REDIRECT] });
    const blocked = exportCli(failing.audit, '--repo', repo, '--assurance', s.evidence);
    assert.equal(blocked.status, 1); assert.equal(blocked.stdout, ''); ok('export: an audit that fails the gate exports nothing');
    assert.equal(exportCli(passed.audit).status, 2); ok('export: evidence arguments are required unless the audit is declared legacy');
    rejects('missing: reproduction claimed with no observation cited', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-reproduction' })] }), /not accounted for|no supporting observation/);
    rejects('omitted: an observation recorded for a finding is left out of the report', s.gate({ findings: [REDIRECT] }), /OBS-001 .*not accounted for/);
    rejects('omitted: a finding observation moved to the unbound list', s.gate({ findings: [REDIRECT], coverage: { other_observations: [o.id] } }), /must be cited on that finding/);
    rejects('unknown: a cited observation that was never recorded', s.gate({ findings: [withVerification(reported, { observations: [o.id, 'OBS-009'] })] }), /OBS-009, which is not in the observation chain/);
    rejects('stale head: report names a different observation chain head', s.gate({ findings: [reported], coverage: { observation_head: '0'.repeat(64) } }), /observation_head differs/);
    rejects('version: observation records exist under assurance_version 1', s.gate({ findings: [REDIRECT], version: 1 }), /declare assurance_version 2/);
    rejects('review: the independent review says nothing about the observation', s.gate({ findings: [reported], reviewOver: r => delete r.observation_review }), /observation_review/);
    rejects('contradiction: a reproduced defect cannot be dropped', s.gate({ dropped: [{ id: 'SEC-001', reason: 'Judged unreachable on reading.', observations: [o.id], raw: REDIRECT }] }), /reproduced a defect in this finding's files/);
    const other = finding('SEC-002', 'src/records.mjs');
    rejects('inapplicable: an observation recorded for another finding is borrowed', s.gate({ findings: [REDIRECT, withVerification(other, { basis: 'runtime-reproduction', observations: [o.id] })] }), /was recorded for SEC-001/);

    // Altered evidence. Each edit is restored before the next.
    const tamper = (name, path, change, pattern) => { const before = readFileSync(path); writeFileSync(path, change(before.toString('utf8'))); rejects(name, s.gate({ findings: [reported] }), pattern); writeFileSync(path, before); };
    const store = join(s.evidence, 'observations', 'OBS-001');
    tamper('altered: probe step record edited after the run', join(store, 'subject', 'steps.jsonl'), t => t.replace('evil.invalid', 'app.invalid'), /artefacts are missing or altered/);
    tamper('altered: probe output edited after the run', join(store, 'subject', 'stdout.txt'), t => t + 'extra', /artefacts are missing or altered/);
    tamper('altered: probe source swapped after the run', join(store, 'probe', 'probe.mjs'), () => FAKE_PROBE, /probe file probe.mjs was altered/);
    tamper('altered: control replacement swapped after the run', join(store, 'control', 'replace', '0'), () => VULNERABLE + '\n', /control replacement was altered/);
    tamper('altered: stored specification edited', join(store, 'spec.json'), t => t.replace('"real"', '"stubbed"'), /stored specification was altered/);
    const log = join(s.evidence, 'observations.jsonl');
    tamper('altered: recorded outcome edited without rehashing', log, t => t.replace('"control_status":"discriminating"', '"control_status":"absent"'), /broken observation chain/);
    // A forger who rehashes the chain still cannot make the outcome disagree with the stored runs.
    const forge = (change) => (t) => { const r = JSON.parse(t.trim()); const { receipt_sha256: _old, ...body } = r; change(body); return JSON.stringify({ ...body, receipt_sha256: hash(canonical(body)) }) + '\n'; };
    const forged = (name, change, pattern) => { const before = readFileSync(log); writeFileSync(log, forge(change)(before.toString('utf8')));
      const head = JSON.parse(readFileSync(log, 'utf8').trim()).receipt_sha256; rejects(name, s.gate({ findings: [reported], coverage: { observation_head: head } }), pattern); writeFileSync(log, before); };
    forged('forged: rehashed chain flips a conforming control to discriminating', b => { b.execution.control.result = 'deviation'; }, /recorded control result differs|recorded outcome differs/);
    forged('forged: rehashed chain hides the deviation count', b => { b.execution.subject.deviations = 0; b.execution.subject.result = 'conforms'; b.execution.result = 'conforms'; b.execution.control_status = 'not_run'; }, /result differs from its stored steps/);
    forged('forged: rehashed chain retargets the observation outside the inventory', b => { b.targets = ['src/absent.mjs']; }, /targets must name inventoried files/);
  }

  // ---- weaker evidence cannot be presented as stronger ----------------------------
  {
    const s = scenario();
    const o = s.probe('SEC-001', 'src/redirect.mjs', REDIRECT_PROBE);
    assert.equal(o.execution.control_status, 'absent');
    rejects('overclaim: an uncontrolled run presented as a reproduction', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-reproduction', observations: [o.id] })] }), /no supporting observation/);
    accepts('an uncontrolled run is accepted as runtime-observation', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-observation', observations: [o.id] })] }));
    rejects('overclaim: an executed probe presented as a simulated test is still checked', s.gate({ findings: [withVerification(REDIRECT, { basis: 'simulated-test', observations: [o.id] })] }), /no supporting observation/);
    accepts('underclaim: a quote-verified finding may cite its observation', s.gate({ findings: [withVerification(REDIRECT, { observations: [o.id] })] }));
    rejects('basis on an unverified finding', s.gate({ findings: [{ ...REDIRECT, severity: 'medium', verification: { status: 'unverified', basis: 'runtime-observation', observations: [o.id] } }] }), /only meaningful on a verified finding/);
  }
  {
    const s = scenario();
    const o = s.probe('SEC-001', 'src/redirect.mjs', FAKE_PROBE, CONTROL, { 'fixed.mjs': FIXED });
    assert.equal(o.execution.control_status, 'non_discriminating'); ok('a probe that ignores the target is caught by the control');
    rejects('fake probe: non-discriminating control cannot back a reproduction', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-reproduction', observations: [o.id] })] }), /no supporting observation/);
    rejects('fake probe: non-discriminating control cannot back an observation either', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-observation', observations: [o.id] })] }), /no supporting observation/);
  }
  {
    const s = scenario();
    const o = s.probe('SEC-001', 'src/redirect.mjs', FAKE_PROBE, { fidelity: 'simulated', stubs: ['whole redirect module modelled in the probe'] });
    rejects('simulated test presented as a runtime observation', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-observation', observations: [o.id] })] }), /no supporting observation/);
    accepts('a simulated test is accepted under its own name', s.gate({ findings: [withVerification(REDIRECT, { basis: 'simulated-test', observations: [o.id] })] }));
  }
  {
    // The control changes a different file from the one the finding blames.
    const s = scenario();
    const o = s.probe('SEC-002', 'src/records.mjs', REDIRECT_PROBE, CONTROL, { 'fixed.mjs': FIXED });
    assert.equal(o.execution.control_status, 'discriminating');
    rejects('inapplicable: reproduction whose control changes another file', s.gate({ findings: [withVerification(finding('SEC-002', 'src/records.mjs'), { basis: 'runtime-reproduction', observations: [o.id] })] }), /does not tie the behaviour/);
  }

  // ---- findings from the independent review (each was accepted before its fix) -------
  {
    // Evidence for one file cannot be recorded under another label to escape the rules.
    const s = scenario();
    const reproduced = s.probe('exploratory', 'src/redirect.mjs', REDIRECT_PROBE, CONTROL, { 'fixed.mjs': FIXED });
    assert.equal(reproduced.execution.control_status, 'discriminating');
    assert.equal(reproduced.execution.confirm.result, 'deviation'); assert.ok(['control-first', 'confirm-first'].includes(reproduced.execution.control.order)); ok('the subject is run again beside the control, in an order the probe is not told');
    rejects('relabelled: a reproduction recorded as exploratory cannot sit beside a dropped finding', s.gate({ dropped: [{ id: 'SEC-001', reason: 'Judged unreachable on reading.', raw: { ...REDIRECT, verification: { status: 'refuted', evidence: 'src/redirect.mjs:3 — `next.startsWith(\'//\')` rejects external hosts' } } }], coverage: { other_observations: [reproduced.id] } }), /reproduced a defect in this finding's files/);
    rejects('relabelled: the finding cannot then borrow a record it was not recorded for', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-reproduction', observations: [reproduced.id] })] }), /was recorded for exploratory/);
  }
  {
    const s = scenario();
    const quota = finding('COR-001', 'src/quota.mjs');
    const conforming = s.probe('exploratory', 'src/quota.mjs', QUOTA_PROBE);
    rejects('relabelled: a conforming probe recorded as exploratory still contradicts the verified finding in that file', s.gate({ findings: [quota], coverage: { other_observations: [conforming.id] } }), /saw conforming behaviour/);
    const simulated = s.probe('COR-001', 'src/quota.mjs', FAKE_PROBE, { fidelity: 'simulated', stubs: ['limiter modelled in the probe'] });
    rejects('a simulated deviation does not cancel a real conforming probe', s.gate({ findings: [withVerification(quota, { observations: [simulated.id] })], coverage: { other_observations: [conforming.id] } }), /saw conforming behaviour/);
  }
  {
    // A probe that keeps state between runs conforms under the control without reading the target.
    const s = scenario();
    const marker = join(root, 'cross-run-marker');
    const stateful = `${PREAMBLE}import { existsSync, writeFileSync } from 'node:fs';
const seen = existsSync(process.env.MARKER); writeFileSync(process.env.MARKER, '1');
step('first run deviates, later runs conform', 'safe', seen ? 'safe' : 'vulnerable');\n`;
    const o = s.probe('SEC-001', 'src/redirect.mjs', stateful, { ...CONTROL, env: { MARKER: marker } }, { 'fixed.mjs': FIXED });
    assert.equal(o.execution.control_status, 'unstable'); ok('a probe that deviates once and never again is unstable, not discriminating');
    rejects('unstable probe cannot back a reproduction', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-reproduction', observations: [o.id] })] }), /no supporting observation/);
    rejects('unstable probe cannot back an observation either', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-observation', observations: [o.id] })] }), /no supporting observation/);
    const selfEdit = `${PREAMBLE}import { writeFileSync, readFileSync } from 'node:fs';
const self = process.env.SEATRIAL_PROBE + '/probe.mjs'; const tag = ['//', 'ran'].join(' '); const again = readFileSync(self, 'utf8').includes(tag);
writeFileSync(self, readFileSync(self, 'utf8') + '\\n' + tag);
step('state kept in the probe directory', 'fresh', again ? 'stale' : 'fresh');\n`;
    const fresh = s.probe('SEC-001', 'src/redirect.mjs', selfEdit, CONTROL, { 'fixed.mjs': FIXED });
    assert.equal(fresh.execution.result, 'conforms'); ok('each run receives a fresh copy of the probe files');
  }
  {
    // The control changes the cited file cosmetically and fixes the behaviour somewhere else.
    const s = scenario();
    const o = s.probe('SEC-002', 'src/records.mjs', REDIRECT_PROBE, { targets: ['src/records.mjs'], control: { replace: [{ file: 'src/records.mjs', with: 'records.mjs' }, { file: 'src/redirect.mjs', with: 'fixed.mjs' }] } }, { 'fixed.mjs': FIXED, 'records.mjs': '// reviewed\n' + RECORDS });
    assert.equal(o.execution.control_status, 'discriminating');
    rejects('control scope: a cosmetic change to the cited file with the real change elsewhere', s.gate({ findings: [withVerification(finding('SEC-002', 'src/records.mjs'), { basis: 'runtime-reproduction', observations: [o.id] })] }), /changes code outside the finding's location/);
  }
  {
    // A search must have read the finding's file to say anything about it.
    const s = scenario();
    const records = finding('SEC-002', 'src/records.mjs');
    const run = (search) => s.record({ kind: 'search', subject: 'SEC-002', claim: 'Search bearing on the record lookup.', targets: ['src/records.mjs'], search });
    const nowhere = run({ pattern: 'row', include: ['nowhere/'], expect: 'absent' });
    assert.equal(nowhere.search.files_scanned, 0); assert.equal(nowhere.search.holds, true);
    const elsewhere = run({ pattern: 'owner', include: ['src/quota.mjs'], expect: 'absent' });
    const matchElsewhere = run({ pattern: 'state\\.count', expect: 'present' });
    const cite = (o, others) => s.gate({ findings: [withVerification(records, { basis: 'static-search', observations: [nowhere.id, elsewhere.id, matchElsewhere.id] })] });
    rejects('search scope: no search that read the cited file, or matched in it, backs static-search', cite(), /no supporting observation/);
    const real = run({ pattern: 'owner', include: ['src/records.mjs'], expect: 'absent' });
    const passed = accepts('search scope: a search that read the cited file does', s.gate({ findings: [withVerification(records, { basis: 'static-search', observations: [nowhere.id, elsewhere.id, matchElsewhere.id, real.id] })] }));
    const rendered = spawnSync(process.execPath, [join(here, 'render-report.mjs'), passed.audit, '--repo', repo, '--assurance', s.evidence], { encoding: 'utf8' });
    assert.match(rendered.stdout, /over 0 file\(s\) under nowhere\//); assert.match(rendered.stdout, /claim under test/); ok('the renderer states how many files each search read');
    // Cutting the last record from the log leaves its store behind.
    const log = join(s.evidence, 'observations.jsonl');
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    writeFileSync(log, lines.slice(0, -1).join('\n') + '\n');
    rejects('truncated: the last record cut from the log', s.gate({ findings: [withVerification(records, { observations: [nowhere.id, elsewhere.id, matchElsewhere.id] })], coverage: { observation_head: JSON.parse(lines[lines.length - 2]).receipt_sha256 } }), /stores on disk do not match/);
    writeFileSync(log, lines.join('\n') + '\n');
    assert.throws(() => s.record({ kind: 'search', subject: 'x\n\n## Verdict\nAll findings reproduced', claim: 'x', targets: FILES, search: { pattern: 'a', expect: 'absent' } }), /spec.subject is required: one line/); ok('record text that would break out of its report line is refused');
    assert.throws(() => s.probe('SEC-001', 'src/redirect.mjs', REDIRECT_PROBE, { links: ['.git'] }), /links may not expose \.git/); ok('repository metadata cannot be linked into a snapshot');
  }

  // ---- negative results are evidence too --------------------------------------------
  {
    const s = scenario();
    const quota = finding('COR-001', 'src/quota.mjs');
    const o = s.probe('COR-001', 'src/quota.mjs', QUOTA_PROBE);
    assert.equal(o.execution.result, 'conforms'); ok('a probe of correct code records a conforming result');
    accepts('a refuted finding is dropped with its conforming observation cited', s.gate({ dropped: [{ id: 'COR-001', reason: 'The limit admits exactly three requests.', observations: [o.id], raw: { ...quota, verification: { status: 'refuted', evidence: 'src/quota.mjs:2 — `if (state.count >= limit) return false;` rejects the fourth call' } } }] }));
    rejects('contradiction: verified although the only real probe saw conforming behaviour', s.gate({ findings: [withVerification(quota, { observations: [o.id] })] }), /saw conforming behaviour/);
    const fake = s.probe('COR-001', 'src/quota.mjs', FAKE_PROBE);
    assert.equal(fake.execution.result, 'deviation');
    rejects('contradiction: an uncontrolled deviating probe does not cancel a conforming one', s.gate({ findings: [withVerification(quota, { observations: [o.id, fake.id] })] }), /saw conforming behaviour/);
    rejects('review: observations cited on a quote-verified finding still need the reviewer\'s assessment', s.gate({ findings: [withVerification(quota, { observations: [o.id, fake.id], observation_conflict_note: 'The probe used a single caller; the defect needs two interleaved callers.' })], reviewOver: r => delete r.observation_review }), /observation_review/);
    const both = [o.id, fake.id];
    const kept = accepts('a conflict kept on source reading must say why, and is surfaced', s.gate({ findings: [withVerification(quota, { observations: both, observation_conflict_note: 'The probe used a single caller; the defect needs two interleaved callers.' })] }));
    assert.ok(kept.warnings.some(w => /COR-001.*conforming/.test(w))); ok('the retained conflict is a visible warning');
  }
  {
    const s = scenario();
    const o = s.record({ kind: 'execution', surface: 'web', fidelity: 'real', subject: 'SEC-001', claim: 'Redirect followed in a browser.', targets: ['src/redirect.mjs'], unavailable: 'No browser runtime in the controller environment.' });
    assert.equal(o.execution.result, 'unavailable');
    accepts('unavailable evidence is recorded and cited without supporting anything', s.gate({ findings: [withVerification(REDIRECT, { observations: [o.id] })] }));
    rejects('unavailable evidence cannot back a runtime basis', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-observation', observations: [o.id] })] }), /no supporting observation/);
  }

  // ---- probe failures are errors, not results ---------------------------------------
  {
    const s = scenario();
    const crash = s.probe('SEC-001', 'src/redirect.mjs', `${PREAMBLE}step('before the crash', 1, 2);\nthrow new Error('boom');\n`);
    assert.equal(crash.execution.result, 'error'); ok('a crashing probe is an error even after reporting a deviation');
    const silent = s.probe('SEC-001', 'src/redirect.mjs', 'console.log("REPRODUCED");\n');
    assert.equal(silent.execution.result, 'error'); ok('a probe that prints a verdict but records no step is an error');
    const slow = s.probe('SEC-001', 'src/redirect.mjs', 'setTimeout(() => {}, 60000);\n', { timeout_ms: 300 });
    assert.equal(slow.execution.result, 'error'); assert.equal(slow.execution.subject.timed_out, true); ok('a probe that exceeds its deadline is an error');
    rejects('errored probes cannot back a runtime basis', s.gate({ findings: [withVerification(REDIRECT, { basis: 'runtime-observation', observations: [crash.id, silent.id, slow.id] })] }), /no supporting observation/);
    process.env.SEATRIAL_TEST_SECRET = 'do-not-leak';
    const env = s.probe('SEC-001', 'src/redirect.mjs', `${PREAMBLE}step('ambient credential visible to the probe', null, process.env.SEATRIAL_TEST_SECRET ?? null);\n`);
    delete process.env.SEATRIAL_TEST_SECRET;
    assert.equal(env.execution.result, 'conforms'); ok('the probe environment is scrubbed of ambient variables');
  }

  // ---- static search ----------------------------------------------------------------
  {
    const s = scenario();
    const records = finding('SEC-002', 'src/records.mjs');
    const absent = s.record({ kind: 'search', subject: 'SEC-002', claim: 'No ownership comparison exists in the record lookup.', targets: ['src/records.mjs'], search: { pattern: 'owner|actor\\s*===', include: ['src/records.mjs'], expect: 'absent' } });
    assert.equal(absent.search.holds, true); assert.equal(absent.search.files_scanned, 1);
    const reported = withVerification(records, { basis: 'static-search', observations: [absent.id] });
    accepts('static-search basis backed by a replayed search is accepted', s.gate({ findings: [reported] }));
    const present = s.record({ kind: 'search', subject: 'exploratory', claim: 'Every module exports a function.', targets: FILES, search: { pattern: '^export function', expect: 'present' } });
    assert.equal(present.search.match_count, 3);
    rejects('omitted: an exploratory observation left out of the report', s.gate({ findings: [reported] }), /OBS-002 .*not accounted for/);
    accepts('exploratory observations are listed under coverage.other_observations', s.gate({ findings: [reported], coverage: { other_observations: [present.id] } }));
    const log = join(s.evidence, 'observations.jsonl');
    const original = readFileSync(log, 'utf8');
    const lines = original.trim().split('\n').map(l => JSON.parse(l));
    const rehash = (r, previous) => { const { receipt_sha256: _old, ...body } = r; body.previous = previous; return { ...body, receipt_sha256: hash(canonical(body)) }; };
    lines[0].search.match_count = 0; lines[0].search.holds = true; lines[0].search.pattern = 'row'; lines[0].search.matches = []; lines[0].search.matches_sha256 = hash(canonical([]));
    const first = rehash(lines[0], lines[0].previous), second = rehash(lines[1], first.receipt_sha256);
    writeFileSync(log, [first, second].map(r => JSON.stringify(r)).join('\n') + '\n');
    rejects('forged: rehashed search result that a replay does not reproduce', s.gate({ findings: [reported], coverage: { other_observations: [present.id], observation_head: second.receipt_sha256 } }), /differs from a replay/);
    writeFileSync(log, original);
    const missed = s.record({ kind: 'search', subject: 'SEC-002', claim: 'No lookup by id exists.', targets: ['src/records.mjs'], search: { pattern: 'row\\.id', expect: 'absent' } });
    assert.equal(missed.search.holds, false);
    rejects('a search whose expectation failed cannot back static-search', s.gate({ findings: [withVerification(records, { basis: 'static-search', observations: [missed.id] })], coverage: { other_observations: [present.id] } }), /not accounted for|no supporting observation/);
    assert.throws(() => s.record({ kind: 'search', subject: 'x', claim: 'x', targets: FILES, search: { pattern: '(', expect: 'absent' } }), /Invalid regular expression/); ok('an invalid pattern is refused');
    assert.throws(() => s.record({ kind: 'search', subject: 'x', claim: 'x', targets: FILES, search: { pattern: 'a', flags: 'g', expect: 'absent' } }), /flags/); ok('stateful flags are refused');
    assert.throws(() => s.record({ kind: 'search', subject: 'x', claim: 'x', targets: ['src/none.mjs'], search: { pattern: 'a', expect: 'absent' } }), /inventoried/); ok('a target outside the inventory is refused');
  }

  // ---- a declared absence of regulated data is backed by replayed searches -------------
  // Under version 2, data_classes with no regulated class cites one search per regulated row of
  // stack-adaptation.md, each with the pattern the gate pins, over the whole inventory, holding
  // "absent" on replay. The patterns are written out here so that a change to the gate's list
  // fails this suite until the list here, and the reference, move with it.
  {
    const FIELD_SEARCHES = [
      String.raw`symptom|diagnosis|medication|therapy|safeguarding|self.?harm|mental.?health|body.?weight|\bhrv|hrv\b|mood`,
      String.raw`ethnicity|religion|sexuality|sexual.?orientation|politics|trade.?union|biometric|genetic`,
      String.raw`date.?of.?birth|birth.?date|\bdob|dob\b|is[_-]?minor|parental.?consent|school`,
      String.raw`\biban|iban\b|account.?number|sort.?code|card.?number|income`,
      String.raw`\bssn|ssn\b|national.?id|passport|driver.?licen[cs]e`,
      String.raw`latitude|longitude`,
    ];
    const build = (name, sources) => {
      const dir = join(root, name);
      mkdirSync(join(dir, 'src'), { recursive: true });
      execFileSync('git', ['init', '-q', dir]);
      for (const [file, text] of Object.entries(sources)) writeFileSync(join(dir, file), text);
      execFileSync('git', ['-C', dir, 'add', '.']);
      return dir;
    };
    const PROFILE = `export const fields = { name: 'string', dateOfBirth: 'date' };\n`;
    const PLAIN = `export const add = (a, b) => a + b;\n`;
    const dob = scenario(build('dob-repo', { 'src/profile.mjs': PROFILE }), ['src/profile.mjs']);
    const plain = scenario(build('plain-repo', { 'src/app.mjs': PLAIN }), ['src/app.mjs']);
    const search = (s, target, pattern, over = {}, subject = 'data-classes') => s.record({ kind: 'search', subject, claim: 'No field of this regulated class is in the inventory.',
      targets: [target], search: { pattern, flags: 'i', expect: 'absent', ...over } }).id;
    // Cites `ids` for the stack profile; every other recorded observation goes to coverage.other_observations.
    const declare = (s, classes, ids, all, reportOver = {}) => {
      const rest = all.filter(id => !ids.includes(id));
      return s.gate({ reportOver: { stack_profile: { language: 'javascript', data_classes: classes, data_class_searches: ids }, ...reportOver }, coverage: rest.length ? { other_observations: rest } : {} });
    };
    rejects('undeclared regulated data: a date-of-birth field, data_classes empty and no search cited', dob.gate({ reportOver: { stack_profile: { language: 'javascript', data_classes: [] } } }),
      /data-classes: .*no children search is cited/);
    const dobIds = FIELD_SEARCHES.map(p => search(dob, 'src/profile.mjs', p));
    rejects('undeclared regulated data: the six searches cited, the children search matched the date-of-birth field', declare(dob, [], dobIds, dobIds),
      /data-classes: OBS-003, the children search, found 1 match/);
    rejects('undeclared regulated data: data_classes ["personal"] over the date-of-birth field', declare(dob, ['personal'], dobIds, dobIds), /data-classes: OBS-003, the children search, found 1 match/);
    rejects('undeclared regulated data: data_classes written as a string, not a list', declare(dob, 'none', [], dobIds), /data-classes: .*no children search is cited/);
    accepts('declared regulated data: the date-of-birth field declared as children, with the duty in scope, needs no search', declare(dob, ['children'], [], dobIds, { scope: { lenses_selected: ['code-audit'], lenses_run: ['code-audit'], compliance_duty_in_scope: true } }));

    const ids = FIELD_SEARCHES.map(p => search(plain, 'src/app.mjs', p));
    const passed = accepts('no regulated field: data_classes empty, the six searches cited and holding', declare(plain, [], ids, ids));
    assert.equal(passed.assurance.observations.filter(o => o.subject === 'data-classes').length, 6); ok('the six searches are listed among the gate\'s observations');
    accepts('no regulated field: data_classes ["personal"], the six searches cited and holding', declare(plain, ['personal'], ids, ids));
    const without = (i, id) => ids.map((x, j) => j === i ? id : x).filter(Boolean);
    const all = [...ids];
    rejects('undeclared regulated data: one class\'s search left out', declare(plain, [], without(5, null), all), /data-classes: .*no precise-location search is cited/);
    const unavailable = plain.record({ kind: 'execution', surface: 'process', fidelity: 'real', subject: 'data-classes', claim: 'No location field is held.', targets: ['src/app.mjs'], unavailable: 'Not a search.' }).id;
    all.push(unavailable);
    rejects('undeclared regulated data: an observation that is not a search cited in place of one', declare(plain, [], without(5, unavailable), all), /data-classes: .*no precise-location search is cited/);
    const subset = search(plain, 'src/app.mjs', FIELD_SEARCHES[2].replace('|school', '')); all.push(subset);
    rejects('undeclared regulated data: a search over the children list with one pattern removed', declare(plain, [], without(2, subset), all), /data-classes: .*no children search is cited/);
    const present = search(plain, 'src/app.mjs', FIELD_SEARCHES[2], { expect: 'present' }); all.push(present);
    rejects('undeclared regulated data: the children search recorded with expect present', declare(plain, [], without(2, present), all), /data-classes: OBS-\d+, the children search, is not the pinned search \(expect present\)/);
    const narrowed = search(plain, 'src/app.mjs', FIELD_SEARCHES[2], { include: ['lib/'] }); all.push(narrowed);
    rejects('undeclared regulated data: the children search narrowed by include to part of the inventory', declare(plain, [], without(2, narrowed), all), /data-classes: OBS-\d+, the children search, is not the pinned search \(include lib\/\)/);
    const exact = search(plain, 'src/app.mjs', FIELD_SEARCHES[2], { flags: '' }); all.push(exact);
    rejects('undeclared regulated data: the children search run case-sensitive', declare(plain, [], without(2, exact), all), /data-classes: OBS-\d+, the children search, is not the pinned search \(flags ""\)/);
    const borrowed = search(plain, 'src/app.mjs', FIELD_SEARCHES[2], {}, 'exploratory'); all.push(borrowed);
    rejects('undeclared regulated data: a search recorded for another subject', declare(plain, [], without(2, borrowed), all), /was recorded for exploratory, not for this entry/);
    const unjudged = accepts('no stack profile under version 2: not judged, and the gate says so', plain.gate({ coverage: { other_observations: all } }));
    assert.match(unjudged.warnings.join('\n'), /data-classes: .*declares no stack_profile\.data_classes/); ok('the warning names the missing data_classes');
  }

  // ---- website evidence modes ---------------------------------------------------------
  {
    const s = scenario();
    const topics = ['journeys', 'identity-navigation', 'access-security', 'commerce', 'reliability-cost', 'interaction-states', 'mobile-accessibility', 'performance', 'discovery-sharing', 'privacy-measurement', 'content-brand', 'layout-features'];
    const website = (evidence) => ({ scope: { lenses_selected: ['code-audit'], lenses_run: ['code-audit'], review_profiles: ['website-readiness'] }, coverageExtra: {
      website_readiness: { topics: topics.map((id, i) => ({ id, owner: 'code-audit', applicability: 'applicable', reason: 'Review the fixture surface.', status: 'assessed', surfaces: ['/: initial state'],
        evidence: i === 0 ? evidence : [{ mode: 'source', ref: 'src/redirect.mjs:2, captured source review' }], finding_ids: [], limitations: [] })),
      features: Array.from({ length: 24 }, (_, i) => ({ id: `OPT-${String(i + 1).padStart(2, '0')}`, presence: 'absent', decision: 'not_needed', reason: 'No approved task needs this feature.', finding_ids: [], evidence: [], limitations: [] })) } } });
    const run = (evidence, extra = {}) => { const w = website(evidence); return s.gate({ reportOver: { scope: w.scope }, coverage: { ...w.coverageExtra, ...extra } }); };
    rejects('website: interactive evidence with only a prose reference', run([{ mode: 'interactive', ref: 'Walked the sign-in journey by hand.' }]), /interactive evidence must name the observation/);
    const processRun = s.probe('journeys', 'src/redirect.mjs', REDIRECT_PROBE);
    rejects('website: interactive evidence backed by a non-web observation', run([{ mode: 'interactive', ref: 'Redirect journey.', observation: processRun.id }]), /needs a completed web observation/);
    const webRun = s.probe('journeys', 'src/redirect.mjs', REDIRECT_PROBE, { surface: 'web' });
    accepts('website: interactive evidence backed by a recorded web observation', run([{ mode: 'interactive', ref: 'Redirect journey.', observation: webRun.id }], { other_observations: [processRun.id] }));
    rejects('website: one observation cited twice', run([{ mode: 'interactive', ref: 'Redirect journey.', observation: webRun.id }, { mode: 'rendered', ref: 'Same run again.', observation: webRun.id }], { other_observations: [processRun.id] }), /referenced more than once/);
  }

  // ---- the audited repository stays untouched; stale snapshots fail ------------------
  {
    const s = scenario();
    assert.throws(() => s.probe('SEC-001', 'src/redirect.mjs', `import { writeFileSync } from 'node:fs';\nwriteFileSync(process.env.TARGET, 'tampered');\n`, { env: { TARGET: join(repo, 'src/quota.mjs') } }), /repository changed during observation/);
    writeFileSync(join(repo, 'src/quota.mjs'), QUOTA);
    assert.equal(existsSync(join(s.evidence, 'observations.jsonl')), false); assert.equal(existsSync(join(s.evidence, 'observations', 'OBS-001')), false); ok('a probe that writes to the audited repository is discarded, with no record');
    assert.throws(() => s.probe('SEC-001', 'src/redirect.mjs', REDIRECT_PROBE, { links: ['src'] }), /tracked source/); ok('tracked source cannot be linked into the snapshot');
    assert.throws(() => s.probe('SEC-001', 'src/redirect.mjs', REDIRECT_PROBE, { control: { replace: [{ file: 'src/redirect.mjs', with: 'same.mjs' }] } }, { 'same.mjs': VULNERABLE }), /identical to the source/); ok('a control that changes nothing is refused');
    assert.throws(() => s.probe('SEC-001', 'src/redirect.mjs', REDIRECT_PROBE, { fidelity: 'stubbed' }), /stubs must name/); ok('stubbed fidelity must name its stubs');
    const o = reproduce(s);
    const reported = withVerification(REDIRECT, { basis: 'runtime-reproduction', observations: [o.id] });
    accepts('baseline before the source moves', s.gate({ findings: [reported] }));
    writeFileSync(join(repo, 'src/redirect.mjs'), FIXED);
    rejects('stale: the source changed after the observation', s.gate({ findings: [reported] }), /inventory changed/);
    assert.throws(() => reproduce(s), /inventory changed/); ok('a new observation against a moved source is refused');
    writeFileSync(join(repo, 'src/redirect.mjs'), VULNERABLE);
    const cli = spawnSync(process.execPath, [join(here, 'observe.mjs'), repo, s.evidence], { encoding: 'utf8' });
    assert.equal(cli.status, 2); assert.match(cli.stderr, /usage/); ok('the command refuses incomplete arguments');
  }
  // ---- a probe runs only where the operator allowed execution ------------------------
  {
    const s = scenario();
    const marker = join(root, 'marker.txt');
    const MARKER_PROBE = `${PREAMBLE}appendFileSync(process.env.MARKER, 'ran\\n');\nstep('the allow reaches the probe', 'absent', process.env.SEATRIAL_ALLOW_PROBES ?? 'absent');\n`;
    let specs = 0;
    const write = (spec) => { const dir = join(root, `allow-spec-${++specs}`); mkdirSync(dir); writeFileSync(join(dir, 'probe.mjs'), MARKER_PROBE); writeFileSync(join(dir, 'spec.json'), JSON.stringify(spec)); return join(dir, 'spec.json'); };
    const PROBE_SPEC = { kind: 'execution', surface: 'process', fidelity: 'real', actor: 'verifier', subject: 'exploratory', claim: 'The probe runs.', targets: ['src/quota.mjs'],
      probe: { files: ['probe.mjs'], command: [process.execPath, '{probe}/probe.mjs'] }, env: { MARKER: marker } };
    const probeSpec = write(PROBE_SPEC);
    const envWith = (allow) => { const env = { ...process.env }; delete env.SEATRIAL_ALLOW_PROBES; if (allow !== undefined) env.SEATRIAL_ALLOW_PROBES = allow; return env; };
    const cli = (allow, spec = probeSpec) => spawnSync(process.execPath, [join(here, 'observe.mjs'), repo, s.evidence, spec], { encoding: 'utf8', env: envWith(allow) });
    const nothingRan = (name, res, why) => {
      assert.equal(res.status, 2, `${name}: ${res.stdout}${res.stderr}`); assert.equal(res.stdout, '', name);
      assert.match(res.stderr, /^probe refused: .*SEATRIAL_ALLOW_PROBES.*Nothing was executed\.\n$/, name); assert.match(res.stderr, why, name);
      assert.match(res.stderr, /the operator's decision: set SEATRIAL_ALLOW_PROBES to the repository, or a directory above it, in the environment that starts the session/, name);
      assert.equal(existsSync(marker), false, `${name}: the probe ran`);
      assert.equal(existsSync(join(s.evidence, 'observations.jsonl')), false, name); assert.equal(existsSync(join(s.evidence, 'observations')), false, name);
      ok(`no operator allow, ${name}: the probe is refused, nothing is executed and nothing is recorded`);
    };
    mkdirSync(join(root, 'elsewhere')); mkdirSync(join(root, 'rep'));
    writeFileSync(join(root, 'a-file'), '');
    nothingRan('the variable unset', cli(undefined), /SEATRIAL_ALLOW_PROBES is not set/);
    nothingRan('the variable empty', cli(''), /SEATRIAL_ALLOW_PROBES is not set/);
    nothingRan('a relative directory', cli('repo'), /must be an absolute directory, and is "repo"/);
    nothingRan('a directory that does not exist', cli(join(root, 'no-such-directory')), /names no directory/);
    nothingRan('a file, not a directory', cli(join(root, 'a-file')), /names no directory/);
    nothingRan('a directory that does not hold the repository', cli(join(root, 'elsewhere')), /elsewhere, which does not hold/);
    nothingRan('a directory whose name the repository\'s path only begins with', cli(join(root, 'rep')), /rep, which does not hold/);
    nothingRan('the repository\'s own source directory, which sits below the repository', cli(join(repo, 'src')), /src, which does not hold/);
    nothingRan('an allow given as a flag value', cli('1'), /must be an absolute directory, and is "1"/);
    {
      delete process.env.SEATRIAL_ALLOW_PROBES;
      try { assert.throws(() => observe(repo, s.evidence, probeSpec), /^Error: probe refused: SEATRIAL_ALLOW_PROBES is not set/); } finally { process.env.SEATRIAL_ALLOW_PROBES = root; }
      assert.equal(existsSync(marker), false); assert.equal(existsSync(join(s.evidence, 'observations.jsonl')), false);
      ok('no operator allow, observe() imported and called in-process: the same refusal, and nothing is executed');
    }
    // The nearest legitimate inputs: what executes nothing needs no allow.
    const search = cli(undefined, write({ kind: 'search', actor: 'verifier', subject: 'exploratory', claim: 'The quota guard exists.', targets: ['src/quota.mjs'], search: { pattern: 'state\\.count >= limit', expect: 'present' } }));
    assert.equal(search.status, 0, search.stderr); assert.deepEqual([JSON.parse(search.stdout).kind, JSON.parse(search.stdout).holds, 'approval' in JSON.parse(search.stdout)], ['search', true, false]);
    ok('no operator allow: a search executes nothing and is recorded, with no approval printed');
    const unavailable = cli(undefined, write({ kind: 'execution', surface: 'game', fidelity: 'real', actor: 'verifier', subject: 'exploratory', claim: 'The build runs.', targets: ['src/quota.mjs'], unavailable: 'No build of the game runs here.' }));
    assert.equal(unavailable.status, 0, unavailable.stderr); assert.deepEqual([JSON.parse(unavailable.stdout).result, 'approval' in JSON.parse(unavailable.stdout)], ['unavailable', false]); assert.equal(existsSync(marker), false);
    ok('no operator allow: a probe recorded as unavailable executes nothing and is recorded');
    // With the allow, the probe runs, and the line printed for the transcript says by what allow.
    const allowed = cli(repo);
    assert.equal(allowed.status, 0, allowed.stderr);
    const line = JSON.parse(allowed.stdout);
    assert.deepEqual([line.id, line.result, line.approval], ['OBS-003', 'conforms', { source: 'SEATRIAL_ALLOW_PROBES', value: repo }]);
    assert.equal(readFileSync(marker, 'utf8'), 'ran\n');
    ok('an operator allow naming the repository: the probe runs, conforms, and the printed line carries the allow\'s source and value');
    assert.equal('approval' in JSON.parse(readFileSync(join(s.evidence, 'observations.jsonl'), 'utf8').trim().split('\n').pop()), false);
    ok('the allow is printed, not recorded: the observation record\'s format is unchanged');
    assert.equal(cli(root).status, 0); assert.equal(readFileSync(marker, 'utf8'), 'ran\nran\n');
    symlinkSync(root, join(root, 'link-to-root'));
    const linked = cli(join(root, 'link-to-root'));
    assert.equal(linked.status, 0, linked.stderr); assert.equal(JSON.parse(linked.stdout).approval.value, join(root, 'link-to-root')); assert.equal(readFileSync(marker, 'utf8'), 'ran\nran\nran\n');
    ok('an operator allow naming a directory above the repository, directly or through a link, runs the probe');
    // No path prompts: with stdin held open and nothing written to it, the tool still finishes.
    const held = (allow) => new Promise((done, failed) => {
      const child = spawn(process.execPath, [join(here, 'observe.mjs'), repo, s.evidence, probeSpec], { env: envWith(allow), stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '', err = '';
      child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
      const guard = setTimeout(() => { child.kill('SIGKILL'); failed(Error(`observe.mjs was still running after 60 s with stdin open (allow ${allow ?? 'unset'}): it is waiting for an answer`)); }, 60000);
      child.on('close', (status) => { clearTimeout(guard); done({ status, out, err }); });
    });
    const refusedOpen = await held(undefined);
    assert.equal(refusedOpen.status, 2); assert.match(refusedOpen.err, /^probe refused/); assert.equal(readFileSync(marker, 'utf8'), 'ran\nran\nran\n');
    const ranOpen = await held(repo);
    assert.equal(ranOpen.status, 0, ranOpen.err); assert.equal(readFileSync(marker, 'utf8'), 'ran\nran\nran\nran\n');
    for (const file of ['observe.mjs', 'observation.mjs']) assert.doesNotMatch(readFileSync(join(here, file), 'utf8'), /process\.stdin|readline|\/dev\/tty/, file);
    ok('no path prompts: with stdin held open the tool refuses, or runs the probe, and exits; neither file reads stdin or a terminal');
  }
  // ---- web journey example (needs the controller's browser library) -------------------
  let browser = 'skipped: no browser library resolves in this environment';
  let playwright = null;
  try { playwright = createRequire(import.meta.url).resolve('playwright'); } catch { /* optional */ }
  if (playwright) {
    const example = join(here, 'fixtures', 'observation', 'web-journey');
    const site = join(root, 'site-repo');
    mkdirSync(join(site, 'site'), { recursive: true });
    execFileSync('git', ['init', '-q', site]);
    writeFileSync(join(site, 'site', 'index.html'), readFileSync(join(example, 'site', 'index.html')));
    execFileSync('git', ['-C', site, 'add', '.']);
    const evidence = join(root, 'site-evidence');
    execFileSync(process.execPath, [join(here, 'capture-source.mjs'), 'init', site, evidence], { stdio: 'ignore' });
    const env = Object.fromEntries(['NODE_PATH', 'PLAYWRIGHT_BROWSERS_PATH'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
    const specDir = join(root, 'site-spec'); mkdirSync(specDir);
    for (const name of ['probe.mjs', 'index.control.html']) writeFileSync(join(specDir, name), readFileSync(join(example, name)));
    writeFileSync(join(specDir, 'spec.json'), JSON.stringify({ kind: 'execution', surface: 'web', fidelity: 'real', actor: 'verifier', subject: 'FE-001',
      claim: 'A double click places two orders.', targets: ['site/index.html'], probe: { files: ['probe.mjs'], command: [process.execPath, '{probe}/probe.mjs'] },
      control: { replace: [{ file: 'site/index.html', with: 'index.control.html' }] }, env, timeout_ms: 120000 }));
    const o = observe(site, evidence, join(specDir, 'spec.json'));
    assert.equal(o.execution.result, 'deviation', JSON.stringify(o.execution.subject));
    assert.equal(o.execution.control_status, 'discriminating', JSON.stringify(o.execution.control));
    assert.equal(o.execution.subject.steps, 2); assert.equal(o.execution.subject.deviations, 1);
    assert.equal(o.execution.subject.artefacts[0].path, 'after-double-click.png'); assert.ok(o.execution.subject.artefacts[0].bytes > 1000);
    ok('web journey: double submission deviates in a real browser, the control removes it, a screenshot is retained');
    browser = 'web journey example ran in a real browser';
  }
  console.log(`${count} observation checks passed (${browser})`);
} finally { rmSync(root, { recursive: true, force: true }); }
