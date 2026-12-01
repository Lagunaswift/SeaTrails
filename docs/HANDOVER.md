# Handover — state of seatrial

Written 2026-07-01 on branch `claude/opus-4.8-documentation-gy6nfh`, after a full read of the repo by a documentation pass; updated 2026-07-02 after two follow-up passes that executed the backlog's top items. This is the orientation document for the next agent or maintainer: what exists, what just changed, what is known-broken or known-odd, and what is worth doing next.

**Reading order for a new session:** `CLAUDE.md` (root — the working rules) → this file → `docs/OPERATORS-GUIDE.md` (if running audits) → `docs/decisions/` (before changing architecture) → `skills/production-audit/ARCHITECTURE.md` (the wiring).

## What this repo is

seatrial (repo name SeaTrails): 34 Claude skills, comprising 21 audit lenses, the production-audit orchestrator and 12 craft skills. The zero-dependency gate, renderer and regression suite remain the execution checks. The core suite contains 159 cases, with 20 evidence integration checks, 88 observation checks (89 when a browser library resolves), 103 corpus/scorer checks and 37 self-checks of the mutation check. The mutation check makes 242 single removals from the gate; 124 flip a test and 118 are recorded survivors. On a pull request the diff check runs the base branch's suites against the change's scripts; it has 58 self-checks of its own. Two worker definitions in `agents/`, installed to a target's `.claude/agents/`, give the lens and verifier subagents `Read`, `Grep` and `Glob` and no other tool.

## Read-only workers (2026-12-01)

**What exists.** `agents/seatrial-lens.md` and `agents/seatrial-verifier.md` are Claude Code subagent definitions with `tools: Read, Grep, Glob`. The orchestrator spawns every Stage 2 lens as `seatrial-lens` and every Stage 4 verification as `seatrial-verifier`, by name. A worker returns text: findings as a `jsonl` block with a coverage record, or verdicts as JSON. The orchestrator does everything that writes or runs. The install is now two copies (`cp -R skills/. …/.claude/skills/` and `cp -R agents/. …/.claude/agents/`). Checker section 16 holds the definitions, the names in the orchestrator's text and the install step. ADR 0020 records the decision and its limits.

**What moved to the orchestrator.** Read before the change, the references already gave it the ledger append, `capture-source.mjs`, `observe.mjs` and `reviews.json`. Four sentences still let a worker write, and each is rewritten: `running-the-lenses.md` ("Whoever appends to the ledger (the subagent if it returns schema JSON …)"), the operators' guide (parallel lenses "only append findings"), and `observation-contract.md` with the guide (workers "write" specifications and probe files). A worker now returns a specification and its probe sources as text and the controller saves them. No lens skill tells a worker to run a command.

**The house rule for frontmatter.** Skills have two keys. A worker definition has exactly three, one line each: `name` (equal to the file name), `description` (one double-quoted string) and `tools`. The checker fails a fourth. `CLAUDE.md` still states the two-key rule without this exception and its repo map does not list `agents/`: this change left that file alone, and follow-up 22 holds the lines.

**What was run.** On this tree before `agents/` existed the new section reported 10 failures. In a scratch copy, 30 planted violations each fail on a line naming the file and the reason; the unplanted copy passes. On Claude Code 2.1.333, in a scratch repository with the suite installed by the two copies: each definition run as the session's agent reports `Read, Grep, Glob` as its whole tool list; a copy with no `tools` key reports 25 tools, `Bash`, `Edit` and `Write` among them, and so does a copy with the key misspelt; a copy with `memory: project` added reports `Read, Write, Edit, Grep, Glob`. Spawned by name from an orchestrating session, twice, the lens worker made 12 and 11 tool calls and the verifier 8 and 8, every one a `Read`, `Grep` or `Glob`; each returned the reply its definition asks for, and `git status` in the target was empty afterwards. The same lens on the same 25 lines returned six findings in one run and seven in the other.

**What it cannot hold.** The host enforces the tool list, so nothing binds on a host that does not load `.claude/agents/`, when the second copy is skipped, when a general-purpose worker is spawned in its place, or when a definition of the same name comes from managed settings or `--agents`. The gate cannot tell: `report.json` does not record which worker ran. The orchestrator keeps a shell and write tools throughout. Reading is unrestricted. The post-run transcript audit is what will confirm that no write landed in the target, and it is not built.

**The seam with the capture protocol.** A worker's own `Read` writes no receipt. `evidence-assurance.md` now says such a file is not a delivery and must not be given a receipt after the fact, and that the controller delivers captured bytes in the prompt or as a saved copy. Neither route has been used in an audit. Receipts derived from transcripts would remove the seam; until then a capture-protocol run with read-only workers costs a larger prompt or a second directory.

**Not run.** An audit of a real repository with these workers. An interactive session, a background spawn, a session with an MCP server connected (the exclusion of MCP tools rests on the documentation), any host but Claude Code 2.1.333 on Linux. For a spawned worker the host printed no tool list; the evidence is the calls it made and its own statement. The session files of the scratch runs hold one `subagents/agent-<id>.jsonl` per worker with an `agent-<id>.meta.json` naming its `agentType`.

The attempt, with expected and observed results, is P15 A4 in `docs/decisions/IMPROVEMENT-MEMORY.md`.

## Diff check and base-branch suites (2026-12-01)

**What exists.** `.claude/skills/release-check/scripts/check-diff.mjs` compares two commits and holds four rules. B1: the base's suites pass against the head's scripts. C1: no case the base held is deleted or loosened, and the survivor record gains no entry. C2: a change to `audit-check.mjs`, `observation.mjs` or `assurance.mjs` adds a case. C3: a change under `skills/production-audit/` touches this file or `docs/decisions/`. `test-diff.mjs` beside it builds scratch Git repositories in a temporary directory and runs 58 self-checks. `tests.yml` runs the self-test in the `harness` job and the check in a job of its own, `diff`, with full history. Checker section 15 requires both steps, the history depth and the two `env` lines, and fails a `run:` command that interpolates a `${{ }}` expression. `release-check` section 2 says how to read a failure.

**Judges and judged.** Each suite finds the script it tests beside itself, so B1 builds a directory: the head's `skills/production-audit/` with the base's judges laid over it. The judges are `scripts/run-tests.mjs`, every `scripts/test-*.mjs` and the whole of `scripts/fixtures/`. A suite or fixture the head deleted is still there, and one the head added is not. Everything else is judged and comes from the head: the gate, the tools, the references, and `scripts/benchmark/`, which `benchmark.mjs` loads and `test-benchmark.mjs` pins by hash. The same split holds for the check's own directory: `test-diff.mjs` is a judge of `check-diff.mjs`. The suites run only when something under one of the two directories differs.

**The survivor record.** `mutation-survivors.json` is judged: the head's copy runs the sweep, because a change that locks a survivor has to delete its entry in the same diff or the sweep reports a stale record. An added entry is the other direction. It says a refusal is no longer locked, and the sweep takes the head's word for it. So C1 compares the two records by file, function and site. A deleted entry needs nothing. An added one needs a `Case-change:` line. A pull request that locks a survivor, deleting an entry and adding a case, passes with no declaration.

**Declarations.** `Case-change: <name>` excuses one B1 or C1 item, named exactly as the failure prints it. `No-record: <reason>` satisfies C3. Either is a line of the pull request body or a trailer of a commit in the range. A declaration is the author's claim, printed for the reviewer; the script checks that it names the right thing and cannot check that it is true.

**Push and pull request.** On a pull request the workflow puts the base sha and the body in the step's `env`, and the step is the bare command. On a push both are empty and the script prints `no base ref given: nothing to compare` and exits 0. The suites and the checker still run on a push. Nothing here judges a push.

**What it found.**

- The audit's line that C1 is "enforced by B1" is wrong for one diff. A head that deletes a case and leaves the gate alone passes B1, because the base's copy of the case still passes against an unchanged gate. After the merge the case is gone and the next change can weaken the check with nothing to judge it. The self-check `deleted case, gate untouched: B1 passes and the case inventory FAILS` holds this; the comparison of listed cases is what C1 needed.
- On this repository's own gate, in a temporary clone: with the late-arrival case deleted from `run-tests.mjs` and the call to `checkPostVerification` deleted beside it, the clone's own suite is green at 158 and the diff check fails all four rules, B1 naming that one case. With a case added and the two stated counts moved, every rule holds. About 97 s each, with six base suites run.
- `Case-change:` can name one case only in `run-tests.mjs`. The other four suites stop at their first failed assertion, so the checks after it never run against the head. For those the only honest name is the suite's file, and it excuses every check after the stop. Follow-up 20.
- This branch against main at `81e5745`, head `b29d0b6`, 32 s: B1 passes (`run-tests.mjs` 155 cases listed, `test-assurance.mjs` 20, `test-benchmark.mjs` 103, `test-observation.mjs` 89 listed). C2 does not apply: the branch has changed no gate file. C3 passes: the branch touches this file and `docs/decisions/`. C1 fails with one item: `the head adds a survivor record and the base has none: 118 refusal(s) recorded as unlocked for the first time`. Main has no record, so the first one is a single item, and the pull request for this branch fails the `diff` job until its body carries `Case-change: mutation-survivors.json`. That line was not written into a commit here. It is the maintainer's to write.
- C3 over the history of main, each commit that is not a merge judged alone: 29 commits, 17 touch `skills/production-audit/`, 9 are flagged, `4bfca83` among them. Four of the nine were made in June 2026, before this file or `docs/decisions/` existed. Four belong to pull request #2, which added this file in a commit of its own. Judged as merged units (`--first-parent`): 17 steps, 10 touch the orchestrator, 5 are flagged: the merge of pull request #12, which is `4bfca83`, and the four commits of June 2026. Since the handover existed, the one merged unit without a record is `4bfca83`.
- One commit message on this branch wrapped a sentence so that a line began with `Case-change:`, and the first build read it as a declaration. A wrapped `No-record:` would have satisfied C3. Commit messages are now read through git's trailer parser only.

**What it cannot hold.** A `pull_request` workflow runs the head's `tests.yml` and the head's copy of `check-diff.mjs`. When the base has a copy of the script that differs from the head's, the base's copy runs first and both must pass, so a change to the rules is judged by the rules it found. A pull request that deletes the `diff` job is not judged by anything it carries. Holding that needs a required status check and review of `.github/`, which are repository settings no file here shows. `pull_request_target` would read the workflow from the base and was not used: it runs with write access on code from a fork. A push straight to main is not judged.

**Not run.** GitHub Actions: the workflow was read, and the script was run in a temporary clone checked out as a merge commit of main and this branch, with the base sha in `SEATRIAL_DIFF_BASE`, and in a clone of depth 1, where it exits 2 for want of the base commit. Node 20, which CI uses; this was Node 22. C2 does not ask that the new case exercise the changed line; the mutation check is what ties a refusal to a case. C2 treats a full-line `//` comment as no change, and a line of that shape inside a multi-line template literal would be code it misses. The base's copy of `check-consistency.mjs` is not run against the head.

The attempts, with expected and observed results, are P09 A6 and P13 A3 in `docs/decisions/IMPROVEMENT-MEMORY.md`.

## Mutation check (2026-12-01)

**What exists.** `scripts/mutate-gate.mjs` copies `scripts/` to a temporary directory, removes one refusal from `audit-check.mjs` or `observation.mjs`, runs `run-tests.mjs`, `test-observation.mjs` and `test-assurance.mjs` against the copy and reports each removal no suite noticed. It has two units. A function mutant makes a check function return on its first line (17 of them). A site mutant makes one failure site stop failing: a `fail()` call or a wrapper around one, a `throw Error(...)`, a `return true` in `claimsObservations` (225 of them). `scripts/mutation-survivors.json` records each known survivor with a kind and a reason. `scripts/test-mutate.mjs` runs the tool on scratch gates with planted survivors. `tests.yml` runs the self-test in the `harness` job and the sweep in a job of its own, `mutation`, on every push and pull request. Checker section 14 requires the sweep's CI step, a record whose every entry still names a mutant, and README figures that equal the mutant count, its split into the two units and the record's length. `harness-dev` says how to read and record a survivor.

**What it found.** Run against a worktree at `4abe977`, the commit before the two case pairs of 2026-11-30, with an empty record: 242 mutants, 121 killed, 121 survived, exit 1. The survivors include `checkPostVerification` as a whole function, its one `fail(` site and the reasoning-note `fail(` site in `checkSeverityVerification`. Those are the two rules found by hand, and only the site unit finds the second. Run on this tree: 124 killed, 118 survived, all 118 recorded, 0 new, 0 stale, exit 0. The difference is those three. By kind, 91 are `unlocked` (no suite trips the refusal) and 27 are `shadowed` (a case trips it and still fails without it); none is recorded as `unreachable`. No whole function survives on this tree: all 118 are failure sites. `--every-suite`, which skips no run, named the same 118 survivors in 483 suite runs as the default mode did in 153.

**How CI treats the record.** A survivor that is not in the record fails the run. So does a recorded survivor that a case now kills, an entry that names no mutant, and an entry whose kind the suites contradict (`shadowed` means a suite trips the refusal; `unlocked` and `unreachable` mean none does). A run that cannot judge exits 2: a suite failing on the unchanged copy before or after the sweep, a mutant that does not parse, a suite that never returns.

**Cost.** Measured in this container, 4 cores, Node 22. The sweep at four jobs took 209 s at `4abe977` and 300 s on this tree, for the same 242 mutants and 153 suite runs; the control runs were slower in the second (`test-observation.mjs` 17.1 s against 12.7 s), and neither figure is offered as the cost. `--every-suite` at three jobs took 1,234 s. A filtered run is not quick, because the two control runs and the trip run are not filtered: 73 s for one site and 95 s for the 15 mutants in `checkReconciliation`, at three jobs. `--list` takes 0.1 s and `test-mutate.mjs` 26 s. The slowest suite run that completed under a mutant took 1.08, 1.06 and 1.04 times as long as the slowest control run in the three sweeps. The tool abandons a run at 10 times and ends "could not judge"; that factor guards against a mutant that never returns and is the one chosen number in the tool. The CI job has no time limit.

**What the sweep showed beyond the task.**

- No case loses a finding. The refusal for a ledger id with no disposition, the one for two dispositions, the stated-count comparison and the sum against raw are tripped by no case in any suite. With all four deleted together from a scratch copy of the gate, the three suites still pass (159, 89 and 20). The four refusals that state ADR 0003's identity are code no case reaches.
- One of the four is the only refusal between a lost finding and a clean gate. A report that leaves a raw finding out and reports an `added_post_verification` finding in its place has counts that balance. Built from `fixtures/pass`, it fails on the lost-finding line alone, and with that one `fail(` removed the gate prints "all hard invariants hold" and exits 0. This corrects the 2026-11-30 section below, which said the arithmetic fails every reported id the ledger lacks: it does only when no ledger finding is lost at the same time.
- The rule that a critical or high must be verified survives. Three cases trip it, and each fails for a second reason: `fixtures/fail` (coverage and remediation order), the JSON failing-gate case (remediation order) and the late-arrival case (pinned to the post-verification message). No case sends an unverified high that is otherwise complete.
- With the refusal for a missing `report.json` removed, or the one for a report that is not JSON, the gate prints "all hard invariants hold" and exits 0 for an audit directory that has no readable report. No case covers either.
- Eight cases named for one attack also fail because their critical or high finding has no `remediation_order`: the capped-at-critical case, the JSON failing-gate case and six chain cases. Each trips the rule it is named for and does not depend on it. The reasons in the record name them.
- An earlier build of the tool forced its exit with `process.exit()` and lost the end of its output when that went to a pipe. It now sets the exit code and lets the output drain. Re-measured with a 4,000-line report piped to a reader: cut short in 54 of 60 runs with the forced exit restored, in 0 of 60 as it is. A self-check holds this. `audit-check.mjs` exits the same forced way after printing. Its output is short (1,570 bytes on `fixtures/fail`, whole in 60 of 60 piped runs), and it was not changed.

**Not run.** The sweep has not run on a hosted CI runner or on Node 20, which CI uses; it was run here on Node 22, and the tool was read for anything Node 20 lacks and nothing was found. A serial sweep was not timed. The record's reasons were checked against the gate source and the suites for 44 of the 118 entries, all 27 shadowed ones among them, and six were corrected. For the other 74 the sweep confirms the kind, that no suite trips the refusal, and the wording of the reason was not checked. `assurance.mjs` is not mutated. No mutant loosens a condition, changes a constant or removes a table entry, so the 50 hard slop patterns and the lens tables are outside it.

The attempt, with expected and observed results, is P09 A5 in `docs/decisions/IMPROVEMENT-MEMORY.md`.

## Two unlocked gate rules (2026-11-30)

**What was found.** Two rules in `audit-check.mjs` had no case behind them. A removal test proved it: with the call to `checkPostVerification` (INVARIANT 3) deleted from a scratch copy of the gate, and separately with the reasoning-note failure deleted from `checkSeverityVerification`, `run-tests.mjs` ended `155 passed, 0 failed` and the three other suites passed unchanged.

**What changed.** Four cases in `run-tests.mjs`, a failing case and its nearest passing case for each rule:

- `late arrival: a high flagged added_post_verification and left unverified FAILS`
- `late arrival: a high flagged added_post_verification and re-verified with evidence PASSES`
- `reasoning high: verified with evidence but an empty verification note FAILS`
- `reasoning high: verified with evidence and a note tracing the inference PASSES`

The runner gained one optional field, `failureIncludes`: the gate must exit 1 and print the given text among its hard failures. The late-arrival case needs it. INVARIANT 2 fails every critical or high that is not verified, so every input INVARIANT 3 rejects is rejected without it, and an exit-code case stayed green with INVARIANT 3 removed. With the field, each new failing case flips when its check is deleted (`158 passed, 1 failed, 159 total` on each mutant). `audit-check.mjs` is byte-identical. No existing case was removed or relaxed. `harness-dev` describes the field.

**What the removal test showed beyond the task.** `added_post_verification` changes no exit code anywhere in the gate. Its first reader, INVARIANT 3, adds a failure line and no rejection. Its second, the reconciliation exemption for a flagged finding absent from the ledger, cannot make a report pass: the arithmetic fails a reported id the ledger lacks, or, where a ledger finding was lost at the same time and the counts balance, the lost-finding refusal does (corrected 2026-12-01; see the mutation check above). Removing the exemption left all four suites green. In practice a late arrival has to be appended to the ledger, which no reference says. Neither reader was changed. The maintainer's choice: keep both as they are, or state the append rule in `ledger-and-reconciliation.md` and remove the exemption attack-first.

**Not run.** No sweep has deleted each check in turn. These two were found by reading case names, so other checks may be unlocked or shadowed in the same way.

The attempts, with expected and observed results, are in `docs/decisions/IMPROVEMENT-MEMORY.md` (P03 A2, P09 A3, P14 A2).

## Hook frame built and reverted (2026-12-01)

A hook entry point (`scripts/hooks/hook.mjs`), its suite of 120 checks and ADR 0019 were built on this branch under the first two revisions of the hooks audit, then reverted when the third revision moved every former hook to a post-run transcript audit, tool restriction, the scripts themselves or filesystem separation. No hook was registered or pushed. The code is recoverable at `4993859` and `f529be2`. The improvement memory keeps the attempt (P15 A1 to A3) and a watch list: a failure class is promoted to a live hook only when it is seen again on the current model and cannot be recovered from the transcript or from Git.

One change from that work stays: checker section 13 fails any suite in `skills/production-audit/scripts/` (`run-tests.mjs` or a `test-*.mjs`) that has no `run: node` step in `tests.yml`.

## Observation records update (2026-11-10)

**What exists.** Verified findings name their evidence basis. `observe.mjs` records a replayable search or an executed probe against the captured snapshot, with an optional control replacement of the cited file. `observation.mjs` holds the recording logic and the gate rules; `audit-check.mjs` calls it after `checkAssurance`. `export-findings.mjs` writes a sealed bundle for another tool. Contracts: `references/observation-contract.md`, `references/findings-interchange.md`. Decision and rejected alternatives: ADR 0018. Reports opt in with `assurance_version: 2`; version 1 and legacy behaviour are unchanged except that a legacy report can no longer cite observation-backed evidence.

**How it was built.** Attack-first: eight evidence-kind cases were added to `run-tests.mjs` and seven were observed passing the gate before INVARIANT 13 and the shape checks closed them. No existing case was removed or relaxed. A separate adversarial review of the new code was commissioned; see "Independent review" below.

**What was measured.** `scripts/benchmark/v2-2026-11-10/` holds twenty blinded runs on corpus v2 across two model tiers (`summary.json` is the scored comparison; `references/evidence-assurance.md` has the protocol).

| Question | Result |
|---|---|
| Does a probe-enabled protocol detect more than reading? | No. Recall and false-positive rate were identical per model: 13/16 and 13/16 on the larger model, 29/32 and 29/32 on the smaller (adjudicated). Token cost rose 6% and 20%. |
| Does it verify a concrete claim more accurately? | No. Every arm scored 24/24. |
| Were the unexpected findings false? | No. All ten disputes were adjudicated for the workers by execution. Four members labelled sound hold real contract violations; 0 of 86 findings were false after adjudication. |
| Do repeated runs agree? | 92–96% of cases read-only and 88% observe on the smaller model (24 cases, 2 repeats). |
| Do independent passes add recall? | Post hoc: the union of all runs located 16/16 defects against 13–14.5 per single run. |
| Is observe-arm evidence checkable? | 43 of 43 findings cited an observation the log confirms as a deviation on that case. 21 of 64 recorded observations were never cited by the worker. |

Read this as: the mechanism's measured value is evidence a gate can check and disputes execution can settle. A detection benefit is unsupported on short single-module code and untested on multi-file, stateful or browser-dependent code. Limits: prompt-level isolation only, model versions unavailable, small counts, one seed per task, workers acted as their own controller.

**Not run.** No audit of a real repository used the new records. The web adapter ran only against the fixture page. No game adapter exists. The benchmark did not exercise controls, searches or the gate's accounting rules; those are covered by `test-observation.mjs` only.

**Open pull requests.** #5's head (`2f942bf`) is an ancestor of main: nothing is left to merge. #4's single commit (`38092ba`) has 500 of its 509 substantive added lines verbatim in main, which integrated that work through #7; the other nine are superseded counts and phrasing. Neither was merged or closed in this pass. Closing both without merging loses nothing.

### Independent review

A reviewer with no part in the design was given the code and the contract and asked for runnable proofs of any report the gate wrongly accepts. It proved nine weaknesses in the first implementation (commit `00fc514`). All nine are closed in the following commit, each with a test in `test-observation.mjs` or `run-tests.mjs`, and each proof script was re-run and now ends in a rejection.

| Weakness proved | Closed by |
|---|---|
| A search that never read the cited file backed `static-search` | Scope check on replay: the finding's file must have been scanned; a `present` result needs a match in the finding's files |
| A control changed the cited file cosmetically and fixed another file | Every control file must be one the finding names, its primary location included |
| A probe kept state between runs and conformed under the control without loading the target | Fresh probe copy per run; the subject is repeated beside the control in a hidden order; new status `unstable` |
| A record relabelled `exploratory` escaped the conflict and drop rules | Both rules read the probe's targets, whatever its subject and wherever it is cited |
| Any deviation, even simulated, cancelled a conforming probe | Only a controlled reproduction outweighs a conforming run |
| A linked `.git` let a probe plant a hook that ran inside the gate | `.git` cannot be linked; the tools run git with `core.fsmonitor` off |
| The last record could be cut from the log | Store directories must match the chain; the remaining limit is stated in the contract |
| Record text injected a section into the report | Record text is one bounded line; the renderer prints search flags and files read |
| A malformed dropped entry passed the gate and crashed the renderer | Shape check in the gate, legacy path included |

The reviewer also listed some twenty attacks the gate already rejected. Limits that remain open are in `observation-contract.md`: a probe that keeps state outside its working directory and counts runs, a probe that pattern-matches source text, writes to linked directories, and forgery by a party who controls the whole evidence directory.

### Follow-up work, sized for a single worker each

Each task names its files and its acceptance. None overlaps another. Harness tasks follow `.claude/skills/harness-dev/`.

1. **Corpus v3: repair the mislabelled pairs.** Never edit `corpus-v2.json`; its runs are bound to its hash. Create `benchmark/corpus-v3.json` and `claims-v3.json`, and let `benchmark.mjs` select a corpus by name. Fix both members of pairs 04, 05, 07 and 10 so each differs only by its intended defect, and extend each oracle to cover the adjudicated inputs. Accept when: every `check` in `adjudications-v2.json` returns false on the corresponding v3 sound member; `test-benchmark.mjs` asserts all v3 labels; a separate adjudicator has tried to break every sound member by execution and its rulings file has no `unlabelled_defect`.
2. **Cases where reading should fail.** New corpus of small multi-file repositories (3–6 files): a guard in another module, state built over a call sequence, a framework default. `prepare-v2` learns directory cases. Write the hypothesis and the stopping rule into the results directory before any run. Accept when: both tasks and both arms are run on two model tiers with two repeats, and the write-up states the result whichever way it falls. If the read-only arm is again at ceiling, say so and stop.
3. **Union of passes, pre-registered.** Add `benchmark.mjs union-v2 <scored...>` reporting located defects and flagged sound cases for the union of k runs, k = 1 to n. Tests in `test-benchmark.mjs`. Then run three read-only repeats per split per model on corpus v3 and record cost per added defect. Accept when: the command is tested and the runs are stored like `v2-2026-11-10/`.
4. **Replay observations on a later snapshot.** `observe.mjs replay <repo> <old-evidence> <new-evidence>` re-runs each stored specification against a new capture and appends records to the new directory with a `replays` field naming the original record. The old directory is never written. A specification whose targets are gone records `unavailable`. Output: a table of result transitions per observation. `checkObservations` validates `replays` when present. Accept when: `test-observation.mjs` covers deviation→conforms after a fix, an unchanged deviation, a missing target, and an untouched old directory.
5. **Entry-point inventory with a checkable denominator.** `coverage.surface_inventory` lists routes, handlers and forms with a disposition each (`examined`, `finding`, `not_applicable`). Each class cites a search observation with `expect: present`; every match of that search must map to an inventory entry. Files: `audit-check.mjs`, `observation.mjs`, `references/coverage-matrix.md`, `run-tests.mjs`, `test-observation.mjs`. Accept when: an inventory that omits a matched line is shown passing today and failing after, with its boundary case.
6. **Game adapter example.** `fixtures/observation/game-loop/`: a deterministic headless loop module, a probe that writes one step per checkpoint, a control. No dependency. Accept when: `test-observation.mjs` runs it everywhere and `observation-contract.md` replaces "No example ships yet".
7. **Tell the lenses when to ask for an observation.** Add one "evidence to request" line to `references/running-the-lenses.md` and to the lenses whose claims are behavioural or about absence: `frontend-robustness`, `code-audit` (correctness and access passes), `accessibility` (keyboard journeys), `scaling-audit` (concurrency), `ai-saas-security` (rate and cost limits). Output contracts do not change. Accept when: the consistency checker is clean and each line names the claim type and the observation kind.
8. **Keep benchmark material out of installs.** The operator guide's install step copies `scripts/benchmark/`, labels and keys included, into target repositories. Document an install that omits it, or move it under a maintainer path, and update the paths in `benchmark.mjs`, the tests and the references. Accept when: all four suites and the consistency checker pass and the operator guide states what is copied.
9. **Diagnostic codes** (existing backlog item 2) now also covers the observation failures in `checkObservations`: stable codes per rule, no change to exit semantics.

Tasks 10 to 18 lock the 118 recorded survivors of the mutation check (2026-12-01). Each adds cases only; none changes `audit-check.mjs` or `observation.mjs`. For every task: a failing case and its nearest passing case per refusal, `failureIncludes` (or, in `test-observation.mjs`, a message pattern) wherever the record's reason says another refusal rejects the same input, the survivor's entry deleted from `mutation-survivors.json`, the README's two figures moved (one more removal flips a test, one fewer flips nothing) along with the counts in this file's first paragraph, `CLAUDE.md` and `harness-dev`, and `mutate-gate.mjs` ending with 0 new and 0 stale. An existing case may gain `failureIncludes`; its name and `expect` stay. The count after each title is the number of entries it clears.

10. **The reconciliation identity (11).** `checkReconciliation`: a lost finding, two dispositions, a reported or dropped id absent from the ledger, an entry without an id, a stated count that disagrees, a sum that does not equal raw, and the four shadowed drop and merge refusals. Start here: this is ADR 0003's rule. The lost-finding case can be an exit-code case: lose one raw finding and report an `added_post_verification` finding in its place, so the counts balance. File: `run-tests.mjs`.
11. **Severity against verification, and the finding schema (15).** The unverified-high and capped-high refusals in `checkSeverityVerification`, and thirteen in `checkSchema`: each enum, each required field, the basis check. File: `run-tests.mjs`.
12. **Inputs the gate must refuse to read (13).** Four argument errors in `parseArgs`, a missing ledger, a ledger line that is not JSON, a missing report, a report that is not JSON, four report-shape refusals and the catch-all for a check that throws. File: `run-tests.mjs`.
13. **Chains (13).** `checkChains`: eight refusals whose only case also fails remediation order or a neighbouring chain refusal, and five that no case trips (a chain on a non-attack-path finding, a self-reference, a dangling component, a non-string root cause, a root cause naming the chain). File: `run-tests.mjs`.
14. **Roll-call, compliance duty, coverage and remediation order (5).** A repeated lens, an unknown lens pinned to its message, a regulated class with no coverage on the non-excluded branch, an unregistered matrix row beside a complete matrix, a remediation entry without an id. File: `run-tests.mjs`.
15. **Website readiness (17).** `checkWebsiteReadiness`: nine shadowed refusals to pin and eight no case trips. File: `run-tests.mjs`.
16. **Evidence files (6).** `checkEvidenceFiles` under `--repo`: a path that is not a directory, a citation with no file, an absolute path, line 0 of a real file, a line past the end of a file, a non-string in `location.others`. File: `run-tests.mjs`.
17. **The observation recorder (22).** `validateSearch`, `validateExecution`, `parseSteps`, `materialise`, `runArm`, `runSearch` and `observe`: refusals of malformed specifications and of a source that moved. File: `test-observation.mjs`. The search-timeout refusal needs a pattern that runs past the 30 s limit; decide whether that cost belongs in a suite or the entry stays recorded.
18. **The observation gate (16).** `checkObservations`: refusals of a record whose content was rewritten with its receipt recomputed, and of stores with a file removed. The suite needs a helper that rewrites a record and rebuilds the chain. File: `test-observation.mjs`.
19. **Extend the sweep.** Add `assurance.mjs` to the files `mutate-gate.mjs` mutates and record or lock what survives. Then add a third unit that removes one entry from a table (`SLOP_HARD`, `LENS_CATEGORIES`, `LENS_PREFIXES`). Accept when: the self-test plants and finds a survivor of each new kind, and the README's figures and the checker follow.
20. **Let the four assertion suites list their failures.** `test-assurance.mjs`, `test-observation.mjs`, `test-benchmark.mjs` and `test-mutate.mjs` stop at the first failed assertion, so `check-diff.mjs` can excuse them only whole, by file name. Run each check under a wrapper that records a failure and continues, print `✖  <name>` per failure and end with `P passed, F failed, T total`, as `run-tests.mjs` and `test-diff.mjs` do. No check's assertion changes. Accept when: with one assertion made to fail in a scratch copy, the suite still runs every other check, and `check-diff.mjs` accepts a `Case-change:` line naming that check and refuses one naming another.
21. **Make the `diff` job a required check.** A repository setting, not a file: require the `diff`, `harness` and `mutation` jobs on main and require review for `.github/`. Until then a pull request can delete the job that judges it, and a direct push is not judged.
22. **State the worker definitions in `CLAUDE.md`.** Its repo map does not list `agents/`, its path trap does not say the definitions live in `agents/` and install to `.claude/agents/`, and its house style says "Frontmatter is exactly two keys" with no exception for a definition's three. The change that added the definitions did not edit that file. Accept when: the three places say what checker section 16 enforces.
23. **Record which worker ran.** Nothing in `report.json` says whether a lens was run by `seatrial-lens` or by an unrestricted worker, and the instruction to add a `limitations` entry is unchecked. The transcript audit can read each worker's `agentType` from the session files. Files: the transcript audit, `references/report-format.md`. Accept when: a run whose lens worker was not `seatrial-lens` is reported, with a nearest clean fixture.
24. **Settle how a read-only worker receives captured source.** `evidence-assurance.md` offers the prompt or a saved copy and neither has been used. Decide with the transcript-derived receipts: if a worker's own `Read` can be receipted from its transcript, delivery through the prompt is no longer needed. Files: `references/evidence-assurance.md`, `assurance.mjs`, `test-assurance.mjs`. Accept when: one route is stated, exercised by a check, and the other removed.
25. **Judge the checker by the base branch.** `check-diff.mjs` does not run the base's `check-consistency.mjs` against the head, and C3 covers `skills/production-audit/` only, so a pull request can widen a definition's `tools` and loosen section 16 in one diff with no record. Files: `check-diff.mjs`, `test-diff.mjs`. Accept when: such a pull request fails, and one that adds a registered definition with read tools passes.

## Website readiness update

On 9 November 2026, added an active Nielsen usability review under ux-ui-patterns, called by code-audit's UI/UX pass and the website profile. Its ten review labels map to the existing controls and coverage evidence. The review covers complete tasks, including memory between screens, useful help and truthful cancellation/recovery. Existing undo, cancellation, offline and routed-overlay guidance now distinguishes the product's actual commitments. The 119 controls, twelve profile topics, skill/lens counts and report schema remain unchanged.

The website-readiness profile routes twelve review topics and twenty-four optional-feature decisions through existing lenses. All 119 controls in the supplied website brief map to native ownership in `website-readiness-coverage.md`. New coverage records stay inside report.json; findings, ledger and severity contracts remain unchanged. The gate rejects missing/contradictory profile records, hidden gaps and dangling finding references. The renderer exposes all decisions and limitations. It validates declared integrity, not visual truth or detection completeness.

Added focused website/commercial completeness and direct security boundary references. Corrected rendering/SEO, consent, WCAG 2.2, cache, payment, spend-cap and restore guidance. Design audits, copy review and fix-phase frontend-design now share keep/rewrite/restyle/remove decisions based on purpose and observed consequences. Familiar words, fonts and patterns are not defects by themselves. Report mode remains the default.

The integration branch retains the earlier pending design/evidence work through a merge, alongside main's anti-slop-writing v2. It does not install a second detector or change the skill/lens count. ADR 0017 records the profile decision. New invariant cases were demonstrated failing before their gate changes; all original cases remain.

## Evidence assurance update

The renderer now gates a private snapshot itself and requires captured evidence for new reports. `capture-source.mjs` records full-file deliveries against a tracked-file manifest; `assurance.mjs` validates coverage and independent review records with exact source quotations. Controller isolation is required for provenance; the scripts do not provision a sandbox or prove semantic truth. `benchmark.mjs` prepares and scores a separate eight-case detection corpus. ADR 0016 and `references/evidence-assurance.md` specify the contracts and limits.

## Current integration

Added `impeccable-audit` and `taste-audit` with shared design context, upstream provenance, audit-only execution and explicit surface boundaries. Every registration point includes both lenses. No upstream CLI or detector is installed.

Closed reproduced gate bypasses: invalid `--repo` skipping checks; traversal/symlink evidence escapes; ignored secondary and refutation citations; duplicate dispositions; absent reconciliation counts; negative/fractional/impossible coverage; substring matrix matching; unknown or ambiguously deferred lenses. Added strict argument handling, `--json` output and validated `limitations` that survive report rendering. No original regression case was removed or relaxed.

Validation:

```bash
node skills/production-audit/scripts/run-tests.mjs
node skills/production-audit/scripts/test-assurance.mjs
node skills/production-audit/scripts/test-benchmark.mjs
node .claude/skills/release-check/scripts/check-consistency.mjs
```

Expected at that date: 147 core cases, 20 assurance checks and 17 corpus/scorer checks; the current counts are in "What this repo is" above, and `test-observation.mjs` is the fourth suite. 0 consistency failures and warnings. ADRs 0015 and 0016 record the preceding design/evidence additions. Earlier pass descriptions below are historical, not the current inventory.

## History

| When | What | Effect |
|---|---|---|
| 2026-06-13 | Initial release (`045ec71`) | 28 skills, the harness, the suite's whole shape, in one drop (+16.8k lines) |
| 2026-06-15 | Three lenses added (`e663ae7`…`4258a21`) | code-quality (+ yellow/orange adversary passes, deferred-implementation detection), dependency-audit, infrastructure-config; wired into harness + registry → 31 skills |
| 2026-06-25 | `ui-ux-pro-max` (`c8cfb3e`) | vendored design-intelligence toolkit: 3 Python scripts + 32 CSVs (+9.3k lines) → 32 skills |
| 2026-07-01 | this branch | documentation layer + drift repairs + one harness gap closed (below) |
| 2026-07-02 | this branch | backlog items 1–3 executed: coverage-matrix enforcement, runnable fixtures, inline lens contracts (below) |
| 2026-07-02 | this branch | next three backlog items executed: the accessibility category grant, both name mismatches, ui-ux-pro-max intake debt (below) |
| 2026-07-03 | this branch | anti-slop-writing gains a discourse-level "Shape of the Piece" layer from the StoryScope research (below) |
| 2026-11-07 | `anti-slop-writing-v2` | anti-slop-writing moves to version 2.0: the Root Problem tests (provenance, asymmetry, friction), the stop rule, the anti-forgery guard and late-2026 current-model tells replace the shape layer; frontmatter and the lens contract unchanged |
| 2026-11-10 | `claude/new-session-qljzjh` | observation records, named evidence kinds, findings export, corpus v2 with split packets, two tasks, two arms and adjudication; twenty blinded runs recorded (ADR 0018) |
| 2026-11-10 | `claude/new-session-qljzjh` | licence changed from MIT to Apache-2.0: `LICENSE`, `NOTICE` (LagunaForge), a header on every project-owned `.mjs` file; the vendored Python in `ui-ux-pro-max` carries no header because its origin and terms are unrecorded |

## What this branch changed

**New documentation layer** (all tracked via targeted `.gitignore` negations — see the trap note below):

- `CLAUDE.md` — working rules for agents in this repo.
- `docs/decisions/` — 14 ADRs + index, retrospective records of the load-bearing decisions.
- `docs/OPERATORS-GUIDE.md` — running the suite against a target repo: install, subagent orchestration, staging, gate-failure table.
- `docs/HANDOVER.md` — this file.
- `.claude/skills/add-lens/` — the complete lens/check registration procedure (all nine registration points).
- `.claude/skills/harness-dev/` — the attack-first discipline for touching the harness, with a map of both scripts.
- `.claude/skills/release-check/` — pre-merge validation: skill doc + `scripts/check-consistency.mjs`, a zero-dependency checker that cross-references the harness enums, schema, registry, directories, and README/ARCHITECTURE counts.
- `.github/workflows/tests.yml` — CI running the regression suite + consistency check on every push/PR. Until now nothing ran the tests automatically; "weakening the harness flips a test" only binds if the tests run.

**One harness integrity gap found and closed (test-first):** `FINDING_ID_IN_TEXT` used `[A-Z]{2,6}` and could not extract digit-bearing prefixes (`A11Y-…`, `SOC2-…`, `I18N-…`) from chain prose — so a chain step citing a dropped A11Y finding evaded the dangling-reference check. Case 43 ("chain step text references a DROPPED A11Y finding") was written first and observed wrongly passing, then the regex was broadened to `[A-Z][A-Z0-9]{1,5}`. While writing that case it emerged that the neighbouring original case (dropped `SEC-002` in chain text) lacks a `remediation_order`, so it fails via the remediation check rather than pinning the prose check specifically; the new case supplies the order so the prose reference is its only possible failure. Tightening the older case the same way is a small open task.

**Drift repaired** (each found by cross-reading, now guarded by the consistency checker):

- `skills/production-audit/references/report-format.md` **created** — it was referenced from 8+ places (SKILL.md, ARCHITECTURE.md, four references, the harness header) but never existed. Reconstructed from `render-report.mjs`, which the file itself names as authoritative on any disagreement.
- `ARCHITECTURE.md`: "all 31 skills" → 32; `ui-ux-pro-max` added to the skill-inventory table (it appeared in no production-audit doc).
- `running-the-lenses.md`: "the 14 atomic lenses" → 17, with the three 06-15 lenses added to the list.
- `lens-registry.md`: code-quality pass list was missing "Deferred implementations" (the skill defines 12 passes; the registry said 11).
- `README.md`: adversarial-case count 42 → 43.
- `skills/UX-UI/SKILL.md`: its reading list pointed at `references/*.md`, a subdirectory that doesn't exist (the seven files sit flat in the skill root); paths corrected.
- `skills/analytics-and-instrumentation/SKILL.md`: removed the dangling reference to `belief-shift-engine`, a skill that exists nowhere in the repo.

**`.gitignore` note (trap for future doc work):** `docs/` and `.claude/` were fully ignored (the author keeps private packaging notes and machine-local config there). They are now `docs/*` and `.claude/*` with explicit negations for exactly the tracked assets (`!docs/decisions/`, `!docs/HANDOVER.md`, `!docs/OPERATORS-GUIDE.md`, `!.claude/skills/`). A new file elsewhere under `docs/` will be **silently untracked** until you add its negation. This was a deliberate trade: the author's private local files stay ignored; the durable docs are versioned.

The trap bit twice during this very pass: the protective `*report*.md` ignore (meant for real audit output) caught the new `references/report-format.md` at commit time, and then caught `docs/decisions/0013-report-rendered-from-gated-data.md` — a directory negation does not override a file-glob match, so `!docs/decisions/*.md` had to be explicit. Both fixed with targeted negations, and the consistency checker now runs `git check-ignore` over every tree that is meant to be tracked (`skills/`, `docs/decisions/`, `.claude/skills/`, `.github/`, the tracked root docs) so a repo file caught by an ignore pattern is a hard failure, not a silent omission.

## What the second pass changed (2026-07-02)

The top three backlog items, each done under the harness-dev discipline:

- **Coverage matrix enforced** (was backlog #1). Four bypasses were written and observed wrongly passing, then `checkCoverage` was extended: when lenses ran, `coverage.matrix` must exist with a row per run lens, `areas_total` must be a positive number, and a row naming a lens that neither ran nor was deferred fails (coverage padding). A boundary case locks the legitimate pattern — a deferred lens's empty row. The suite's `report()` helper now derives a conforming default matrix from each case's own `lenses_run`, and the two pre-existing coverage cases carry explicit matrices so each still pins its original attack.
- **Fixtures are runnable worked examples** (was backlog #2). Both fixture dirs gained their paired `report.json`; the runner gained `fixtureDir` (spawn the harness against a committed directory) and `expectExit` (assert exit 1, a gate failure, not exit 2, an input error); the last two suite cases now run the fixtures end-to-end, so they cannot rot. `fixtures/README.md` explains what each demonstrates — the pass fixture shows merge, verification, a re-narrated chain, the compliance duty, the polish cap, and a full coverage block; the fail fixture is rejected for exactly four named reasons, including the "keeping as high pending verification" tell. The `*report*.json` ignore gained a fixtures negation.
- **Every lens declares its contract inline** (was backlog #3). All 14 Family A lenses now carry a `## What to produce under a production-audit` block naming their prefix, primary category, consequence-routed secondaries, and the ledger-append duty — including `anti-slop-writing` (COPY, `content`, the medium cap, the copy-vs-consequence boundary, and its second role governing the report's own prose) and `seo-discoverability` (which now states in-file that the `lens` enum value is the directory name, not its frontmatter name). The consistency checker verifies every lens's declared prefix set and primary category against the harness maps, so the blocks cannot drift.
- Also: the original chain-prose test case gained a `remediation_order` so the dropped-id-in-prose reference is its only possible failure (was backlog #6).

## What the third pass changed (2026-07-02)

- **code-audit granted the `accessibility` category** (was backlog #1). The registry had promised consequence routing ("a keyboard trap … is categorised `frontend` … or `accessibility`") that `LENS_CATEGORIES` did not permit. Resolved in the direction of the promise — the same grant `frontend-robustness` and `mobile-and-responsive` already carry. Test-first: a legitimate keyboard-trap case was observed failing under the old map, then the grant made (appended, so code-audit's primary category stays `security`), plus a guard case locking that the grant is per-lens (a performance finding under `accessibility` still fails). code-audit's What-to-produce block now states the direct routing instead of the `also_seen_by_lenses` workaround.
- **Both name mismatches resolved** (was backlog #2). `seo-discoverability`'s frontmatter aligned to its directory and enum (the registry's mismatch note removed; its What-to-produce block simplified). The `UX-UI` directory renamed to `ux-ui-patterns` to match its frontmatter, with every reference swept (code-audit, lens-registry, ARCHITECTURE, README, CLAUDE.md, the maintenance skills). The checker's name-mismatch allowlist is now empty — a clean run reports zero warnings, and any future mismatch is a failure.
- **ui-ux-pro-max intake debt cleared** (was backlog #3). The two orphaned CSVs (`design.csv`, `draft.csv` — unreferenced by any script or doc; one self-described, in a Chinese header note, as a backup the CLI never reads) deleted (~208K; recoverable at `c8cfb3e`). `INTAKE.md` added recording provenance, the vendored-voice decision, the removal, and the refresh checklist. The consistency checker now smoke-tests the toolkit end-to-end (`search.py "saas dashboard" --design-system` must exit 0 and emit a design system; warn-skip when python3 is absent; run with `-B` so the check drops no bytecode into the tree — the gitignore sweep also learned to skip build artifacts).

## What the fourth pass changed (2026-07-03)

**anti-slop-writing now covers shape, not just sentences.** The skill was entirely surface-level (banned words, sentence patterns, formatting). StoryScope (Russell et al., 2026, arXiv:2604.03136 — UMD/DeepMind; 10,272 human stories mirrored by five LLMs, 304 narrative features) showed the surface layer is the *transient* one: discourse-level structure alone separates human from AI at 93.2% macro-F1, artifact-removal editing moves that by only 1.6 points, and the five models cluster in one narrative region while human work disperses. The skill gains a "The Shape of the Piece" section — over-explanation (spelling out what the reader already inferred), forced tidiness (no tangents, total closure), performed feeling (bodily metaphor over plain naming), sensory quota, vague allusion vs named specifics, audience-and-world emptiness, convergent sameness, the fiction-specific tells, and per-model signatures (Claude restraint, GPT gossip, Gemini bleakness, DeepSeek front-loading, Kimi genericity). The revision pass opens with a shape sweep; the lens contract now audits long-form copy surfaces for shape findings even when no banned word appears; CLAUDE.md's house style and release-check's prose judgement reference both depths. The harness's regex gate is deliberately unchanged — shape tells are not regex-able, which the skill now says outright (the numbers are fiction-corpus findings; the section labels its generalisation honestly).

## Known oddities — understood, deliberately not "fixed"

- **Install-location paths**: every path inside the product docs assumes `.claude/skills/` (the installed location in a *target* repo). In this repo the files live under `skills/`. This is correct, not drift — do not "fix" product docs to point at `skills/`.
- **Family A vs Family B lenses.** 14 lenses are standalone prose specialists (Family A) whose primary output is a prose report; 5 are audit-native (Family B). Since the second pass, both families carry the output contract in-file (`## What to produce under a production-audit` for A, bare `## What to produce` for B) and the checker verifies the declarations. The registry's override instruction still applies when Family A runs as lenses: the schema beats their "How to report" prose. The remaining reliable family discriminator is the description phrase "or when a production-audit selects this lens" (Family B only).
- **The suite's own prose vs its own rules.** The lens files use bolded-bullet lead-ins and em-dashes densely — patterns `anti-slop-writing` flags. The slop gate applies to audit *reports*, not repo prose; still, an irony to be aware of when editing.
- **`audit-check.mjs` invariant comments** are numbered non-monotonically in source (INVARIANT 8 sits above 7). Call order at the bottom of the file is what runs. Cosmetic.

## Improvement backlog, ranked

Each entry: why it matters, then the sketch. Ordered by value-to-effort for an agent picking up the repo. (From the 2026-07-01 list: items 1, 2, 3 and 6 were executed in the second pass; the next three in the third pass — see above.)

1. **Reshape `ai-saas-security` into lens form.** It is registered as a priority-1 lens but written as a build guide (implementation checklists, no numbered passes); the registry's pass list re-labels its sections. Its new What-to-produce block covers the output contract, but the body still reads build-first. Rewrite into detection-oriented passes without losing its content, or accept and document the genre exception.
2. **Structured-output follow-through.** `--json` is implemented and tested. Future work: stable per-invariant diagnostic codes and optional CI annotations, without changing the existing gate exit semantics.
3. **Distribution.** Installation is "copy skills/ into .claude/skills/ and agents/ into .claude/agents/" (both in the operator guide), but there is no install script, no versioning, no update path. Options: a `schema_version` field in `report.json` (gate warns on mismatch), a tagged-release convention, or packaging as a Claude Code plugin. Decide when there are external users to serve.
4. **`stripe-best-practices` staleness.** Vendored with a pinned API version string ("2026-04-22.dahlia"). Add a check-against-current-docs note in the skill, or a refresh cadence.
5. **Naming.** The product calls itself seatrial; the repo is SeaTrails. Cosmetic, author's call — but pick one before external users cite it.

## Working agreements

The rules live in `CLAUDE.md`; the procedures live in `.claude/skills/{add-lens,harness-dev,release-check}`. The one-sentence versions: run both checks before any commit; change the harness attack-first or not at all; register a lens in all nine places; write like the repo — British, direct, slop-free.
