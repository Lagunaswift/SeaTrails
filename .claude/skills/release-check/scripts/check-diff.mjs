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
// check-diff.mjs — what a change may not do to the checks that judge it
// -----------------------------------------------------------------------------
// The suites lock the gate, and a pull request brings its own copy of the
// suites. A change that weakens a check can delete or flip the case that locked
// it in the same diff, and its own CI stays green. This script judges a change
// by the base's cases. It compares two commits, never the working tree: commit
// first.
//
//   node .claude/skills/release-check/scripts/check-diff.mjs --base <ref> [--head <ref>] [--json]
//   node .claude/skills/release-check/scripts/check-diff.mjs --history [<ref>] [--first-parent]
//
// With no base ref it prints "no base ref given: nothing to compare" and exits
// 0, so the bare command is safe to run anywhere. The base ref may also arrive
// in SEATRIAL_DIFF_BASE, which is how the workflow passes it. "Base" below is
// the merge base of that ref and the head: the commit the change started from.
// In a pull request checked out as GitHub's merge commit, that is the tip of
// the base branch.
//
// THE FOUR RULES
//
// B1  The base's suites pass against the head's scripts. Each suite finds the
//     script it tests beside itself, so the run needs a constructed directory:
//     the head's skills/production-audit/ with the base's judges laid over it.
//
//       judges (from the base)   scripts/run-tests.mjs and every
//                                scripts/test-*.mjs, and the whole of
//                                scripts/fixtures/. They decide pass and fail
//                                and no shipped script reads them. A suite or a
//                                fixture the head deleted is still there; one
//                                the head added is not.
//       judged (from the head)   everything else under skills/production-audit/:
//                                the gate and the tools, the references, and
//                                scripts/benchmark/, which benchmark.mjs loads
//                                and test-benchmark.mjs exists to check.
//
//     The same split holds for this file's own directory: a test-*.mjs beside
//     it is a judge, and this file is judged. A helper module that a suite
//     imports would be judged, not a judge, until it is added to the list in
//     this file. None exists today. The suites run only when something under
//     one of the two directories differs.
//
// C1  No case the base held is deleted or loosened. B1 holds this only while
//     the base's copy of the case fails. A head that deletes a case and leaves
//     the gate alone passes B1, and the check it locked can go in the next
//     change. So C1 also compares what the suites list: every case a base suite
//     prints must be printed by the head's copy with the same expectation, and
//     a suite that prints only a count must not count fewer. And it holds the
//     survivor record in one direction (below).
//
// C2  A change to audit-check.mjs, observation.mjs or assurance.mjs adds a
//     case: some suite lists more cases at the head than at the base. A renamed
//     case is not an addition. A gate file that differs only in full-line //
//     comments, blank lines and trailing whitespace has not changed. Indentation
//     counts, because it cannot be told from code without a parser. The rule
//     does not ask that the new case exercise the changed line; the mutation
//     check is what ties a refusal to a case that depends on it.
//
// C3  A change under skills/production-audit/ touches docs/HANDOVER.md or
//     docs/decisions/, or says why it leaves no record.
//
// THE TWO DECLARATIONS
//
// A line of the pull request body (SEATRIAL_PR_BODY), on its own line and
// optionally a list item, or a trailer of a commit message in the range, beside
// Co-Authored-By. Only trailers are read from a commit message: its prose is
// wrapped, and a wrapped sentence can start a line with either word.
//
//   Case-change: <name>    excuses one B1 or C1 failure, named exactly as the
//                          failure prints it. A case is named by its full name.
//                          A suite that stopped at a failed assertion ran none
//                          of its later checks, so only its file name excuses
//                          it (test-observation.mjs), and that excuses all of
//                          them. A survivor entry is named
//                          "survivor <file> <in>: <site>".
//   No-record: <reason>    satisfies C3. The reason must hold a letter or digit.
//
// A declaration is the author's claim, printed here for the reviewer. It is
// what harness-dev rule 3 means by arguing a case change "in so many words".
// This script checks that the claim was made and names the right thing. It does
// not check that the claim is true. Text inside an HTML comment is ignored, so
// a template may describe both lines.
//
// THE SURVIVOR RECORD
//
// mutation-survivors.json is judged: the head's copy runs the mutation sweep,
// because a change that locks a survivor must delete its entry in the same diff
// or the sweep reports a stale record. But an added entry says a refusal is no
// longer locked, and the sweep accepts it from the head's own record. So C1
// compares the two records by (file, in, site). The head may delete entries.
// An entry the base lacks needs a Case-change line. A pull request that locks a
// survivor deletes its entry and adds its case, and passes with no declaration.
// Where the base has no record at all, the head's first record is one item,
// declared as "Case-change: mutation-survivors.json".
//
// PUSH AND PULL REQUEST
//
// On a pull request the workflow sets SEATRIAL_DIFF_BASE and SEATRIAL_PR_BODY
// in the step's env. Neither reaches a shell command line: the body is text an
// outsider controls. On a push there is no pull request, both are empty, and
// this script says there is nothing to compare. A push is judged by the suites
// and the consistency check and by nothing here.
//
// WHAT THIS CANNOT HOLD
//
// A pull_request workflow runs the head's tests.yml and the head's copy of this
// file. When the base has a copy of this file that differs from the head's, the
// base's copy runs first and both must pass, so a change to these rules is
// judged by the rules it found. That stops there: a pull request that removes
// the step from tests.yml, or the delegation from this file, switches the check
// off, and nothing run from the head can prevent it. Holding it needs a
// required status check and a reviewer for .github/, which are repository
// settings no file here shows. pull_request_target would read the workflow from
// the base, and it runs with write access on a stranger's code; it is not used.
// A direct push to the default branch is not judged at all.
//
// --history applies C3 to each commit that is not a merge, against its parent,
// with the commit's trailers as the only declaration. --first-parent judges each
// step of the first-parent line instead, so a merged pull request is one diff.
// It exits 1 when it flags a commit.
//
// Exit codes: 0 = every rule holds or nothing to compare, 1 = a rule failed,
// 2 = could not judge (a ref that names no commit here, a base suite that fails
// against the base's own scripts, bad arguments). Never 0 when it cannot judge.
// Pure Node and git, zero dependencies.
// =============================================================================

import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, chmodSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import process from 'node:process';

const PA = 'skills/production-audit';
const SCRIPTS = `${PA}/scripts`;
const FIXTURES = `${SCRIPTS}/fixtures/`;
const GATE_FILES = ['audit-check.mjs', 'observation.mjs', 'assurance.mjs'].map((f) => `${SCRIPTS}/${f}`);
const SURVIVORS = `${SCRIPTS}/mutation-survivors.json`;
const OWN = '.claude/skills/release-check/scripts';
const SELF = `${OWN}/check-diff.mjs`;
const JUDGED_TREES = [PA, OWN];
const inJudgedTree = (p) => JUDGED_TREES.some((t) => p.startsWith(`${t}/`));

// A suite in the orchestrator's scripts/ is what check-consistency.mjs section
// 13 calls one. A test-*.mjs beside this file is this file's own judge.
const isSuite = (p) => (p.startsWith(`${SCRIPTS}/`) && /^(run-tests\.mjs|test-[^/]+\.mjs)$/.test(p.slice(SCRIPTS.length + 1)))
  || (p.startsWith(`${OWN}/`) && /^test-[^/]+\.mjs$/.test(p.slice(OWN.length + 1)));
const isJudge = (p) => isSuite(p) || p.startsWith(FIXTURES);
const label = (p) => p.slice(p.lastIndexOf('/') + 1);
const isRecord = (p) => p === 'docs/HANDOVER.md' || p.startsWith('docs/decisions/');

class CannotJudge extends Error {}
const cannot = (m) => { throw new CannotJudge(m); };

// ---- arguments ----------------------------------------------------------------
const opts = { base: '', head: 'HEAD', json: false, history: null, firstParent: false };
try {
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--json') opts.json = true;
    else if (a[i] === '--first-parent') opts.firstParent = true;
    else if (a[i] === '--base' || a[i] === '--head') { if (a[i + 1] == null) cannot(`${a[i]} requires a ref`); opts[a[i].slice(2)] = a[++i]; }
    else if (a[i] === '--history') opts.history = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : 'HEAD';
    else cannot(`unknown argument ${a[i]}`);
  }
  if (opts.firstParent && !opts.history) cannot('--first-parent belongs to --history');
} catch (e) {
  console.error(`check-diff: cannot judge: ${e.message}`);
  process.exit(2);
}
if (!opts.base) opts.base = String(process.env.SEATRIAL_DIFF_BASE || '').trim();

// ---- git ----------------------------------------------------------------------
let ROOT = process.cwd();
function git(args, { buffer = false, allowFail = false } = {}) {
  const r = spawnSync('git', ['-C', ROOT, ...args], { encoding: buffer ? 'buffer' : 'utf8', maxBuffer: 1 << 28 });
  if (r.error) cannot(`git did not run: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) cannot(`git ${args.slice(0, 2).join(' ')} failed: ${String(r.stderr).trim().split('\n')[0]}`);
  return r;
}
const commitOf = (ref) => {
  // "--end-of-options" keeps a ref that begins with a dash from being read as an option.
  const r = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { allowFail: true });
  return r.status === 0 ? r.stdout.trim() : null;
};
const tree = (commit, prefixes) => {
  const map = new Map();
  for (const rec of git(['ls-tree', '-r', '-z', commit, '--', ...prefixes]).stdout.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, type, sha] = rec.slice(0, tab).split(' ');
    if (type === 'blob') map.set(rec.slice(tab + 1), { mode, sha });
  }
  return map;
};
const blob = (sha) => git(['cat-file', 'blob', sha], { buffer: true }).stdout;
const textAt = (commit, path) => {
  const r = git(['show', `${commit}:${path}`], { allowFail: true });
  return r.status === 0 ? r.stdout : null;
};
function writeEntry(dest, path, { mode, sha }) {
  const out = join(dest, path);
  mkdirSync(dirname(out), { recursive: true });
  if (mode === '120000') symlinkSync(blob(sha).toString('utf8'), out);
  else { writeFileSync(out, blob(sha)); if (mode === '100755') chmodSync(out, 0o755); }
}
const names = (args) => git(args).stdout.split('\0').filter(Boolean);
// The two declarations as git reads them from the trailer block of each commit.
const trailers = (range) => git(['log', '--format=%(trailers:key=Case-change,key=No-record,unfold)', ...range]).stdout;

// ---- declarations ---------------------------------------------------------------
function declarations(text) {
  const caseChange = new Map(), reasons = []; // accepted name -> the value as written
  let emptyNoRecord = false;
  for (const line of String(text).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-*+]\s+)?(Case-change|No-record):[ \t]*(.*?)\s*$/i);
    if (!m) continue;
    const value = m[2];
    if (m[1].toLowerCase() === 'case-change') {
      if (!value) continue;
      caseChange.set(value, value);
      // A name wrapped in one pair of backticks, as Markdown would set it.
      if (value.length > 2 && value.startsWith('`') && value.endsWith('`') && !caseChange.has(value.slice(1, -1))) caseChange.set(value.slice(1, -1), value);
    } else if (/[\p{L}\p{N}]/u.test(value)) reasons.push(value);
    else emptyNoRecord = true;
  }
  return { caseChange, reasons, emptyNoRecord };
}

// ---- C3 on a list of changed paths ---------------------------------------------
function judgeRecord(paths, declared) {
  const under = paths.filter((p) => p.startsWith(`${PA}/`));
  const records = paths.filter(isRecord);
  if (!under.length) return { ok: true, status: 'not applicable', under: [], records };
  if (records.length) return { ok: true, status: 'pass', under, records };
  if (declared.reasons.length) return { ok: true, status: 'pass', under, records, no_record: declared.reasons };
  return { ok: false, status: 'fail', under, records, detail: declared.emptyNoRecord ? 'a No-record: line is present with no reason after it' : 'no record and no No-record: line' };
}

// ---- --history -------------------------------------------------------------------
function history() {
  const tip = commitOf(opts.history) || cannot(`${opts.history} does not name a commit here`);
  const revs = git(['rev-list', opts.firstParent ? '--first-parent' : '--no-merges', tip]).stdout.split('\n').filter(Boolean);
  let touching = 0, declared = 0;
  const flagged = [];
  for (const c of revs) {
    const parent = commitOf(`${c}^1`);
    const paths = parent
      ? names(['diff', '--name-only', '-z', '--no-renames', parent, c])
      : names(['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', c]);
    const verdict = judgeRecord(paths, declarations(trailers(opts.firstParent && parent ? [`${parent}..${c}`] : ['-1', c])));
    if (verdict.status === 'not applicable') continue;
    touching++;
    if (verdict.no_record) declared++;
    if (!verdict.ok) flagged.push({ commit: c, under: verdict.under.length, line: git(['log', '-1', '--date=short', '--format=%h %ad %s', c]).stdout.trim() });
  }
  const unit = opts.firstParent ? 'first-parent step(s)' : 'commit(s) that are not merges';
  const out = flagged.map((f) => `C3 FLAGGED ${f.line} — ${f.under} file(s) under ${PA}/, no record`);
  out.push(`C3 over ${revs.length} ${unit} reachable from ${tip.slice(0, 7)}: ${touching} touch ${PA}/, ${flagged.length} flagged, ${declared} carry No-record:`);
  if (opts.json) console.log(JSON.stringify({ ok: !flagged.length, unit, commits: revs.length, touching, declared, flagged }, null, 2));
  else console.log(out.join('\n'));
  return flagged.length ? 1 : 0;
}

// ---- running a suite and reading what it lists ----------------------------------
function runSuite(dir, path) {
  const env = { ...process.env, VERBOSE: '1' };
  for (const k of ['SEATRIAL_DIFF_BASE', 'SEATRIAL_PR_BODY', 'SEATRIAL_DIFF_DELEGATED']) delete env[k];
  const r = spawnSync(process.execPath, [join(dir, path)], { cwd: dir, env, encoding: 'utf8', maxBuffer: 1 << 28 });
  const stdout = String(r.stdout || ''), stderr = String(r.stderr || '');
  const cases = new Map(); // name -> { n, expect, failed }
  let ticks = 0, crosses = 0;
  for (const line of stdout.split('\n')) {
    const m = line.match(/^(✔|✖) {2}(.*)$/);
    if (!m) continue;
    const failedLine = m[1] === '✖';
    const e = failedLine ? m[2].match(/^(.*?) {2}— expected (pass|fail)\b/) : m[2].match(/^(.*?) {2}\(expected (pass|fail)\b[^)]*\)$/);
    const name = (e ? e[1] : m[2]).trim();
    const seen = cases.get(name) || { n: 0, expect: e ? e[2] : null, failed: false };
    seen.n++; if (failedLine) { seen.failed = true; crosses++; } else ticks++;
    cases.set(name, seen);
  }
  const lines = stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  const tally = last.match(/^(\d+) passed, (\d+) failed, (\d+) total$/);
  // A run finished when it exited 0, or when it listed every failure and its
  // tally agrees with the lines above it. Anything else stopped part-way.
  const finished = r.status === 0 || (!!tally && crosses > 0 && Number(tally[1]) === ticks && Number(tally[2]) === crosses && Number(tally[3]) === ticks + crosses);
  const lead = last.match(/^(\d+)\b/);
  const count = cases.size ? ticks + crosses : (r.status === 0 && lead ? Number(lead[1]) : null);
  const errorLine = (stderr.split('\n').find((l) => /Error/.test(l)) || stderr.split('\n').find((l) => l.trim()) || last || `exit ${r.status}`).trim().slice(0, 300);
  return { file: label(path), exit: r.status, finished, cases, count, last, error: finished ? null : errorLine };
}

// ---- C2: has a gate file changed? ------------------------------------------------
// Full-line // comments, blank lines and trailing whitespace are dropped before
// the comparison. A comment line that holds a backtick or "*/" is kept: it could
// be the inside of a template literal or the end of a block comment.
const codeLines = (text) => (text == null ? null : text.split(/\r?\n/).map((l) => l.replace(/\s+$/, ''))
  .filter((l) => l && !(/^\s*\/\//.test(l) && !l.includes('`') && !l.includes('*/'))).join('\n'));

// ---- the comparison ----------------------------------------------------------------
function compare() {
  const head = commitOf(opts.head) || cannot(`head ref ${opts.head} does not name a commit here`);
  const given = commitOf(opts.base) || cannot(`base ref ${opts.base} does not name a commit here (a shallow clone lacks it: the workflow needs fetch-depth: 0)`);
  const mb = git(['merge-base', given, head], { allowFail: true });
  if (mb.status !== 0) cannot(`${given.slice(0, 7)} and ${head.slice(0, 7)} share no history`);
  const base = mb.stdout.trim();

  const changed = names(['diff', '--name-only', '-z', '--no-renames', base, head]);
  const body = String(process.env.SEATRIAL_PR_BODY || '');
  const messages = base === head ? '' : trailers([`${base}..${head}`]);
  const declared = declarations(`${body}\n${messages}`);
  const used = new Set();
  const excuse = (name) => { if (declared.caseChange.has(name)) { used.add(declared.caseChange.get(name)); return true; } return false; };

  const out = [];
  const say = (l = '') => out.push(l);
  const result = { ok: true, base, head, changed: changed.length, rules: {} };
  say(`check-diff: ${changed.length} file(s) differ between base ${base.slice(0, 7)} and head ${head.slice(0, 7)}`);

  // The base's copy of this file judges first when the head has changed it.
  if (!process.env.SEATRIAL_DIFF_DELEGATED) {
    const mine = textAt(base, SELF);
    if (mine != null && mine !== textAt(head, SELF)) {
      const dir = mkdtempSync(join(tmpdir(), 'seatrial-diff-base-'));
      try {
        writeFileSync(join(dir, 'check-diff.mjs'), mine);
        const r = spawnSync(process.execPath, [join(dir, 'check-diff.mjs'), '--base', base, '--head', head], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, SEATRIAL_DIFF_DELEGATED: '1' } });
        result.base_copy = { exit: r.status, output: String(r.stdout || '') + String(r.stderr || '') };
        if (r.status !== 0) result.ok = false;
        say(`this change edits ${SELF}: the base's copy judged it first and exited ${r.status}`);
        for (const l of result.base_copy.output.trimEnd().split('\n')) say(`  | ${l}`);
        say(`the head's copy follows; both must pass`);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }

  // ---- B1 and C1 ----
  const b1 = { ok: true, status: 'pass', suites: [], items: [] };
  const c1 = { ok: true, status: 'pass', items: [] };
  const c2 = { ok: true, status: 'not applicable', gate_files: [], comment_only: [], rose: [] };
  const item = (rule, kind, name, text) => { const it = { kind, name, text, declared: excuse(name) }; rule.items.push(it); return it; };
  const counts = []; // { file, base, head } for C2

  for (const f of GATE_FILES) {
    const before = textAt(base, f), after = textAt(head, f);
    if (before === after) continue;
    if (codeLines(before) === codeLines(after)) c2.comment_only.push(label(f));
    else c2.gate_files.push(label(f));
  }

  if (!changed.some(inJudgedTree)) {
    b1.status = c1.status = 'not run';
    b1.detail = c1.detail = `nothing under ${JUDGED_TREES.join('/ or ')}/ differs`;
  } else {
    const baseTree = tree(base, JUDGED_TREES), headTree = tree(head, JUDGED_TREES);
    const tmp = mkdtempSync(join(tmpdir(), 'seatrial-diff-'));
    try {
      const built = join(tmp, 'b1'), headDir = join(tmp, 'head'), baseDir = join(tmp, 'base');
      for (const [p, e] of headTree) { writeEntry(headDir, p, e); if (!isJudge(p)) writeEntry(built, p, e); }
      for (const [p, e] of baseTree) {
        if (!isJudge(p)) continue;
        // A head that puts a symbolic link where a judge's directory was would have
        // the base's files written through it. Git stores no file beneath a link,
        // so this can only be a replacement of the directory itself.
        const parts = p.split('/');
        for (let i = 1; i < parts.length; i++) {
          let st = null;
          try { st = lstatSync(join(built, ...parts.slice(0, i))); } catch { break; }
          if (st.isSymbolicLink()) cannot(`the head replaces ${parts.slice(0, i).join('/')} with a symbolic link, and the base's suites and fixtures cannot be laid over it`);
        }
        writeEntry(built, p, e);
      }
      let baseWritten = false;
      const sameBlob = (p) => baseTree.has(p) && headTree.has(p) && baseTree.get(p).sha === headTree.get(p).sha;
      const fixturePaths = new Set([...baseTree.keys(), ...headTree.keys()].filter((p) => p.startsWith(FIXTURES)));
      const fixturesSame = [...fixturePaths].every(sameBlob);
      const baseSuites = [...baseTree.keys()].filter(isSuite).sort(), headSuites = [...headTree.keys()].filter(isSuite).sort();
      if (!baseSuites.length) b1.detail = 'the base has no suite';

      for (const path of baseSuites) {
        const run = runSuite(built, path);
        const failedCases = [...run.cases].filter(([, c]) => c.failed).map(([n]) => n);
        b1.suites.push({ file: run.file, exit: run.exit, finished: run.finished, listed: run.cases.size, count: run.count, failed: failedCases, error: run.error });
        let listing = run;
        if (run.finished) {
          for (const n of failedCases) item(b1, 'case', n, `${run.file}: the base's case no longer passes: ${n}`);
        } else {
          item(b1, 'suite', run.file, `${run.file}: the base's copy stopped against the head's scripts, and the checks after this one judged nothing: ${run.error}`);
          // What the base's copy lists is learnt from a run against the base's own scripts.
          if (!baseWritten) { for (const [p, e] of baseTree) writeEntry(baseDir, p, e); baseWritten = true; }
          listing = runSuite(baseDir, path);
          if (listing.exit !== 0) cannot(`the base's ${run.file} fails against the base's own scripts (exit ${listing.exit}: ${listing.error || listing.last}); the base is red, and nothing can be compared with it`);
        }
        // What the head's copy lists.
        let theirs = listing;
        if (!headTree.has(path)) theirs = { cases: new Map(), count: 0, finished: true, gone: true };
        else if (!(sameBlob(path) && fixturesSame && run.exit === 0)) {
          theirs = runSuite(headDir, path);
          if (!theirs.finished) { c1.items.push({ kind: 'head-suite', name: run.file, text: `${run.file}: the head's copy does not finish against the head's own scripts, so what it lists cannot be compared: ${theirs.error}`, declared: false }); continue; }
        }
        if (theirs.gone) {
          item(c1, 'suite', run.file, `${run.file}: the head deletes this suite and the ${listing.count == null ? '' : `${listing.count} `}case(s) it held`);
        } else if (listing.cases.size) {
          for (const [n, c] of listing.cases) {
            const t = theirs.cases.get(n);
            if (!t || t.n < c.n) item(c1, 'case', n, `${run.file}: a case the base lists is gone: ${n}`);
            else if (c.expect && t.expect && c.expect !== t.expect) item(c1, 'case', n, `${run.file}: expectation changed from ${c.expect} to ${t.expect}: ${n}`);
          }
        } else if (listing.count != null && (theirs.count == null || theirs.count < listing.count)) {
          item(c1, 'suite', run.file, `${run.file}: the base's copy counts ${listing.count} and the head's counts ${theirs.count}`);
        }
        counts.push({ file: run.file, base: listing.count, head: theirs.count });
      }
      // Suites only the head has matter to C2 alone: their cases are additions.
      if (c2.gate_files.length) for (const path of headSuites.filter((p) => !baseTree.has(p))) {
        const run = runSuite(headDir, path);
        counts.push({ file: run.file, base: 0, head: run.exit === 0 ? run.count : null });
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }

    // The survivor record: entries may go, and an entry may not arrive undeclared.
    const keys = (text) => {
      if (text == null) return new Set();
      try { return new Set(JSON.parse(text).survivors.map((s) => `survivor ${s.file} ${s.in}: ${s.site}`)); }
      catch { return null; }
    };
    const baseRecord = textAt(base, SURVIVORS);
    const was = keys(baseRecord), now = keys(textAt(head, SURVIVORS));
    if (now == null) c1.items.push({ kind: 'unreadable', name: SURVIVORS, text: `${SURVIVORS} at the head is not the survivor record's JSON`, declared: false });
    // A base with no record never said what was locked. The first record is one
    // declaration, by the file's name; that name excuses nothing once a record exists.
    else if (baseRecord == null) { if (now.size) item(c1, 'survivor', 'mutation-survivors.json', `the head adds a survivor record and the base has none: ${now.size} refusal(s) recorded as unlocked for the first time`); }
    else for (const k of now) if (!was || !was.has(k)) item(c1, 'survivor', k, `mutation-survivors.json records a refusal as unlocked that the base's record does not: ${k}`);
  }
  for (const rule of [b1, c1]) if (rule.items.some((i) => !i.declared)) { rule.ok = false; rule.status = 'fail'; }

  // ---- C2 ----
  if (c2.gate_files.length) {
    c2.rose = counts.filter((c) => c.base != null && c.head != null && c.head > c.base);
    c2.ok = c2.rose.length > 0;
    c2.status = c2.ok ? 'pass' : 'fail';
  }
  // ---- C3 ----
  const c3 = judgeRecord(changed, declared);
  result.rules = { B1: b1, C1: c1, C2: c2, C3: c3 };
  const written = [...new Set(declared.caseChange.values())];
  result.declared = { case_change: written, unused: written.filter((v) => !used.has(v)), no_record: declared.reasons };
  if (![b1, c1, c2, c3].every((r) => r.ok)) result.ok = false;

  // ---- the report ----
  const mark = (r) => (r.status === 'fail' ? '✖ FAIL' : r.status === 'pass' ? '✔ pass' : `– ${r.status}`);
  const listItems = (rule) => {
    for (const it of rule.items) {
      say(`      ${it.declared ? 'declared' : '✖'}  ${it.text}`);
      if (!it.declared && it.kind !== 'head-suite' && it.kind !== 'unreadable') say(`           to declare it: Case-change: ${it.name}`);
    }
  };
  say(`${mark(b1)}  B1  the base's suites against the head's scripts${b1.detail ? ` (${b1.detail})` : ''}`);
  for (const s of b1.suites) say(`      ${s.file}: ${s.finished ? (s.failed.length ? `${s.failed.length} of ${s.listed} listed case(s) fail` : `passes${s.listed ? `, ${s.listed} case(s) listed` : s.count != null ? `, counts ${s.count}` : ''}`) : `stopped (exit ${s.exit})`}`);
  listItems(b1);
  say(`${mark(c1)}  C1  no case the base held is deleted or loosened, and no survivor is added${c1.detail ? ` (${c1.detail})` : ''}`);
  listItems(c1);
  say(`${mark(c2)}  C2  a gate change adds a case${c2.gate_files.length ? `: ${c2.gate_files.join(', ')} changed` : ''}`);
  for (const f of c2.comment_only) say(`      ${f} differs only in comment lines, blank lines or trailing whitespace: not a gate change`);
  if (c2.gate_files.length) say(c2.ok ? `      ${c2.rose.map((c) => `${c.file} lists ${c.head}, up from ${c.base}`).join('; ')}` : `      ✖  no suite lists more cases at the head than at the base (${counts.map((c) => `${c.file} ${c.base} → ${c.head}`).join(', ') || 'no suite ran'})`);
  say(`${mark(c3)}  C3  a change under ${PA}/ leaves a record`);
  if (c3.status === 'pass') say(c3.records.length ? `      touches ${c3.records.slice(0, 4).join(', ')}${c3.records.length > 4 ? ` and ${c3.records.length - 4} more` : ''}` : `      declared  No-record: ${c3.no_record.join(' | ')}`);
  if (c3.status === 'fail') {
    say(`      ✖  ${c3.under.length} file(s) under ${PA}/ changed (${c3.under.slice(0, 3).join(', ')}${c3.under.length > 3 ? ', …' : ''}) and neither docs/HANDOVER.md nor docs/decisions/ did: ${c3.detail}`);
    say(`           update the handover or add a decision record, or say why not: No-record: <reason>`);
  }
  for (const n of result.declared.unused) say(`note: Case-change: ${n} — declared, and nothing by that name changed`);
  say(result.ok ? 'check-diff: every rule holds' : 'check-diff: FAILED');
  console.log(opts.json ? JSON.stringify(result, null, 2) : out.join('\n'));
  return result.ok ? 0 : 1;
}

// ---- main -----------------------------------------------------------------------
try {
  if (!opts.history && !opts.base) {
    console.log('check-diff: no base ref given: nothing to compare (pass --base <ref>, or set SEATRIAL_DIFF_BASE as the pull-request workflow does)');
  } else {
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
    if (top.error || top.status !== 0) cannot('not inside a Git repository, or git is not installed');
    ROOT = top.stdout.trim();
    process.exitCode = opts.history ? history() : compare();
  }
} catch (e) {
  if (!(e instanceof CannotJudge)) throw e;
  console.error(`check-diff: cannot judge: ${e.message}`);
  process.exitCode = 2;
}
