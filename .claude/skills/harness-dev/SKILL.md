---
name: harness-dev
description: "Use this skill before touching skills/production-audit/scripts/ — audit-check.mjs (the integrity gate), run-tests.mjs (the adversarial regression suite), or render-report.mjs (the renderer). Trigger on 'change the harness', 'add a check to audit-check', 'harness failure', 'add a slop pattern', 'the gate is wrong'. It encodes the attack-first discipline: every behaviour change starts as a bypass case in the test suite, and weakening the harness must flip a test."
---

# Changing the integrity harness

The harness is the audit's trust anchor: `README.md` publicly claims that weakening the harness is meant to flip a test, and `mutate-gate.mjs` measures where it does (see "The mutation check" below). Every change here either honours that claim or breaks it. The failure mode this skill exists to prevent: an agent hits a hard failure while working on something else and "fixes" it by loosening the check that fired. That is not a fix; it is the exact bypass the harness was built to stop.

## The iron rules

1. **Never weaken a check to make a failure go away.** If the harness fails an audit, the audit is wrong until proven otherwise. If you believe the *check* is wrong, prove it: write the legitimate input as a test case, show which existing case documents the behaviour, and argue the change in the PR — explicitly, as a behaviour change.
2. **Attack-first.** Every new or changed behaviour starts as a case in `run-tests.mjs`:
   - write the bypass (a bad audit the harness currently, wrongly, passes) as an `expect: 'fail'` case;
   - run the suite and watch that case fail (the harness passed what it shouldn't — you've proven the gap exists);
   - close the gap in `audit-check.mjs`, minimally;
   - run the suite: everything green. The bypass is now locked forever.
3. **Deleting or loosening an existing case is treated as an attempted bypass** unless the PR argues otherwise in so many words. Cases are a catalogue of real, historical cheats. On a pull request CI holds this: `check-diff.mjs` runs the base branch's suites and fixtures against your scripts and compares the cases each side lists. The words it accepts are a `Case-change:` line naming the case (`release-check`, section 2).
4. **Zero dependencies, Node 16+.** No imports beyond `node:` builtins. The scripts run bare in any target repo (ADR 0002). No package.json, ever.
5. **Pair every FAIL with its nearest legitimate PASS.** The boundary cases are the suite's best content — e.g. design-aesthetic at high fails *and* a high interaction failure via the UX lens passes. A check without its boundary case will over-fire one day and someone will "fix" it by weakening it.

## Map of audit-check.mjs

- **Registration constants** (top of file): `LENSES`, `CATEGORIES`, `SEVERITIES`, `CONFIDENCE`, `VSTATUS`, `LENS_CATEGORIES` (category ownership), `LENS_PREFIXES` (prefix ownership). Adding a lens edits these — see `.claude/skills/add-lens/`.
- **Shape regexes**: `ID_RE` (`/^[A-Z0-9]+-\d{3,}$/`, validates ids), `EVIDENCE_LOC` + `EVIDENCE_CODE` + `hasRealEvidence` (the ≥12-char verified-evidence standard), `FINDING_ID_IN_TEXT` (extracts finding ids from chain *prose*). **`FINDING_ID_IN_TEXT` must extract every *registered* prefix shape that `ID_RE` validates** — the historical bug here was digit-bearing prefixes (`A11Y-001`, `SOC2-001`, `I18N-001`) validating fine in id fields but evading the prose scan. There is a test case locking this now; keep it in mind for any prefix-shape change.
- **Check functions**, one invariant each: `checkSchema`, `checkSeverityVerification`, `checkPostVerification`, `checkReconciliation`, `checkSeverityLaundering`, `checkChains` (components, prose refs, severity_basis, root_cause), `checkRollCall`, `checkComplianceDuty` (+ `REGULATED_CLASS_RE`), `checkDataClassSearches` (+ `REGULATED_FIELD_SEARCHES`: under `assurance_version: 2`, a `data_classes` with no regulated class cites six pinned searches; checker section 19 holds the list to `stack-adaptation.md`), `checkCoverage`, `checkRemediationOrder`, `checkEvidenceFiles` (`--repo` mode), `checkProse` (+ `SLOP_HARD`/`SLOP_WARN`), `checkTranscriptAudit` (`--transcript-audit`: the output of `audit-transcript.mjs`, bound to the ledger by SHA-256; the gate never opens a transcript; it also fails on a file listed as examined and read in part, on a lens whose skill was not received, on a write that landed in the target in report mode, on a `report.md` the renderer did not write and on a benchmark worker's read outside its packet, each list a refusal of its own whatever the verdict says, and hands the derived reads to `checkAssurance`, which checks each receipt against them. It does not read the lists that are reports: `probes`, `fix_mode_writes`, `worker_writes`). Note the invariant numbering in comments is non-monotonic in source order (8 sits before 7); call order at the bottom of the file is what runs.
- **Observation checks** live in `observation.mjs`, not `audit-check.mjs`: `checkObservations` (chain, stored-artefact hashes, search replay, result re-derivation, accounting, basis support, conflicts) and `claimsObservations` (what a legacy report may not say). `audit-check.mjs` calls them after `checkAssurance` and validates `verification.basis` and observation ids in `checkSchema`. Their cases are in `test-observation.mjs` (records and gate, end to end) and the evidence-kind cases at the end of `run-tests.mjs` (legacy path). The gate must never execute a probe: it replays searches and re-hashes stored bytes. On the controller's side `observe()` refuses an execution unless `probeAllow` finds the operator's `SEATRIAL_ALLOW_PROBES` naming the repository or a directory above it; that refusal is a failure site the sweep mutates, and `test-observation.mjs` sets the allow for its own temporary root before its probe checks run.
- **fail() vs warn()**: `fail` blocks (exit 1), `warn` prints. Promoting a warn to a fail is a behaviour change — attack-first, and update the case that documented it as a warn (coverage went through exactly this promotion).
- **Exit codes**: 0 = all hard invariants hold; 1 = ≥1 failure; 2 = bad input. Scripts and CI depend on these — never repurpose them.

## Map of run-tests.mjs

Each case is `{ name, expect: 'pass' | 'fail', ledger: [findings...], report: {...} }` (or `rawReport` for malformed-JSON cases). Builders: `finding(overrides)` — a minimal valid finding (SEC-001, code-audit, security, medium, unverified) — and `report(overrides)`; `GOOD_EVIDENCE` is the canonical passing evidence string. The runner writes each case to a temp dir, spawns the real harness (`spawnSync`), and compares exit codes. No mocks: the suite tests the shipped artifact.

A case's `args` is a list, or a function of the case directory when an option names a file the case's `setup` wrote (the `--transcript-audit` cases).

A case's `verify` exercises `render-report.mjs --verify` (`report-format.md`): once the gate has run, the runner renders the case with `--legacy` onto `report.md`, applies the case's `change` to the directory, and verifies. It passes when the verify's exit is `verify.exit`, its stderr holds each `verify.says`, its stdout is empty and `report.md` is as the verify found it. `expect` stays the gate's verdict.

A failing case may add `failureIncludes` (a string or an array of strings): the gate must exit 1 and print that text among its hard failures. Use it when another check rejects the same input, because deleting the check you mean to lock then moves no exit code. `checkPostVerification` is the standing example: `checkSeverityVerification` fails every input it fails. To prove a case locks its check, delete the check in a scratch copy of `scripts/` and watch that case flip.

Name cases the house way: `<attack>: <what the bad audit did> FAILS` / `<legitimate thing> PASSES`. The name is documentation — a reader should understand the bypass from the name alone.

## The mutation check

`mutate-gate.mjs` tests the claim this skill rests on. In a temporary copy of `scripts/` it removes one refusal at a time from `audit-check.mjs` and `observation.mjs`, then runs `run-tests.mjs`, `test-observation.mjs` and `test-assurance.mjs` against the copy. A mutant is one of two things: a check function that returns on its first line, or one failure site that stops failing (a call to `fail()` or a wrapper around it, a `throw Error(...)`, a `return true` in `claimsObservations`). The site unit exists because a function holding several rules is killed as soon as one of them has a case. `assurance.mjs`, `warn()` sites, conditions and table entries are not mutated.

A removal that no suite notices is a survivor. `mutation-survivors.json` records each known one with a kind and a reason. The run exits 1 on a survivor that is not recorded, on a recorded one that a case now kills, on an entry that names no mutant (the line's text changed) and on a kind the suites contradict. It exits 2, never 0, when it cannot judge: a suite fails on the unchanged copy, a mutant does not parse, a suite never returns.

How to read a survivor:

- `no suite trips it`: no case sends the input the rule rejects. Write the failing case and its nearest pass. Where the record's reason says another refusal rejects the same input, the case needs `failureIncludes`, or it will trip the rule without depending on it.
- `tripped by <suite>, and no result depends on it`: a case reaches the rule and still fails without it. Either the case carries a second defect (several chain cases have no `remediation_order`, and that check rejects them), or another refusal rejects every input this one does. Pin the case to its message with `failureIncludes`, or add a case that breaks this rule alone.

How to record one, when its case is not being written in the same change: add `{ "file", "in", "site", "kind", "reason" }` to `mutation-survivors.json`, copying `in` and `site` from `node skills/production-audit/scripts/mutate-gate.mjs --list`. On a pull request an added entry fails `check-diff.mjs` until the body carries the `Case-change: survivor …` line it prints; a deleted entry needs nothing. The kind is `unlocked` (no suite trips it), `shadowed` (a suite trips it; name the case and what else rejects it) or `unreachable` (no suite trips it, and the reason argues that no input can). The reason says what no case does, in a sentence a reviewer can check against the suite. A recorded survivor is a debt with a name on it: 117 are recorded at 2026-12-01, none of them `unreachable`, and `docs/HANDOVER.md` lists them as follow-up tasks.

When a case locks a recorded survivor, the sweep prints `STALE RECORD`. Delete the entry and move the README's two figures, one more removal that flips a test and one fewer that flips nothing; the consistency checker compares them with the record.

A new refusal should be killed on the day it lands. It also raises the README's mutant counts, which the consistency checker compares with `--list`. Check the refusal alone with `--filter "<text from its failure message>"`, which runs the control, the mutants that match and nothing else. A filter does not shorten the two control runs or the run that records which sites trip, so a filtered run is not quick: 73 s for one site and 95 s for the 15 mutants in `checkReconciliation`, at three jobs. The whole sweep took 209 s in one run and 300 s in another, at four jobs on four cores with Node 22, for the same 242 mutants and 153 suite runs. No hosted runner has been timed. CI runs the sweep as its own job on every push and pull request.

What a clean sweep does not show: a killed mutant means some case depends on the refusal, not that its boundary is tested. A loosened condition, a changed constant and a removed table entry (a slop pattern, a lens) are weakenings this tool does not make.

## Slop-pattern changes

`SLOP_HARD` (hard-fail, unambiguous tells) and `SLOP_WARN` (borderline, warn only) in `audit-check.mjs`. To add a pattern: decide the tier honestly (a word with legitimate technical uses goes in WARN — "robust" is sometimes just the word), add the regex with its `why` string, and add a regression case for HARD additions. Keep the README's counts in sync if it states them.

## render-report.mjs changes

The renderer computes everything from `report.json` — keep it that way: no new hand-written inputs, validate a private snapshot of report and ledger before rendering those same report bytes (ADR 0016); no report output before validation succeeds. Structure changes must be mirrored in `references/report-format.md` (the contract doc; the renderer governs on disagreement, so update the doc, not just the code).

## Validate

```bash
node skills/production-audit/scripts/run-tests.mjs      # every case, expected exit codes, 0 failed
node skills/production-audit/scripts/mutate-gate.mjs    # every refusal removed in turn; 0 new, 0 stale
node skills/production-audit/scripts/test-mutate.mjs    # only if you changed mutate-gate.mjs
node skills/production-audit/scripts/test-transcript.mjs  # if you changed audit-transcript.mjs or the gate's --transcript-audit check
node .claude/skills/release-check/scripts/check-consistency.mjs
node .claude/skills/release-check/scripts/check-diff.mjs --base main   # after committing: main's cases against your gate
```

If your change added an invariant, ask: which docs state this rule? (`finding-schema.md`, `ledger-and-reconciliation.md`, `verification-and-severity.md`, `report-format.md`, the ADRs.) Update them in the same commit — the harness enforces the contract; the references *are* the contract.

## Worked example (from this repo's history)

The chain-prose scanner used `[A-Z]{2,6}` and silently skipped digit-bearing prefixes: a chain step citing a dropped `A11Y-001` sailed through the dangling-reference check. The fix, in order: a new case — *"chain step text references a DROPPED A11Y finding (digit-bearing prefix) FAILS"* — run, observed wrongly passing (proving the gap), then `FINDING_ID_IN_TEXT` broadened to `[A-Z][A-Z0-9]{1,5}`, suite green, case locked. That is the whole discipline in one paragraph.
