# Improvement memory

For each recurring failure of the harness, this file records what was tried, why, what it was expected to do, what happened and what it was tested on. It is an index over the decision records, the handover history, the commit log and the suites. It makes no decision and changes none. The ADRs stay the record of why. This file is the record of whether it worked.

The shape follows Google's Self-Improvement Memory proposal (November 2026): edits are grouped under the harness problem they address, each carries its rationale, its predicted and observed outcome and the scenario it was evaluated on, later attempts are appended to the same problem, and rejected edits are kept so they are not proposed twice.

## Rules

1. Append. Never edit an earlier attempt. Add a new one under the same problem.
2. Before changing the harness, read the problem's attempts and the rejected list.
3. A new attempt states its expected result before the change and its observed result after, with the cases or runs that produced it. "Not recorded" is an allowed value. A guess is not.
4. Record the model each observation was made on.
5. An edit that was considered and not made goes under Rejected edits with its reason.

## Provenance

Backfilled on 2026-11-30 from main at `81e5745`, by reading ADRs 0001 to 0018, `docs/HANDOVER.md`, `docs/OPERATORS-GUIDE.md`, the case names in `run-tests.mjs` and the commit log. No suite was run to produce it. Counts are the repository's own stated counts. Lines marked "found 2026-11-30" are observations made during the backfill and are unconfirmed by a run.

Checked against the repository at `81e5745` on 2026-11-30, before this file's first commit. One line was corrected: P01's open note said no script hashes the ledger, and `export-findings.mjs` does, at export. The other "found 2026-11-30" lines and the four inconsistencies below match the repository as searched. The two unlocked rules still need the removal test that the search cannot replace.

## What the record does not hold

1. **Predicted outcomes for ADRs 0001 to 0014.** They are retrospective records written on 2026-07-01 for decisions shipped on 2026-06-13. Their Expected lines below are reconstructed from each Decision section and say so.
2. **The model.** No attempt names the model whose failure prompted it or the model its result was observed on. The benchmark runs record two model tiers with versions unavailable. A rule written against one model's failure has no recorded evidence that it still earns its place on another.
3. **An evaluation of the prose.** The suites lock what the gate rejects. Whether a lens instruction changes what an auditing agent does has been measured once, for one protocol difference, on twelve pairs of short modules (P12).
4. **A record for commit `4bfca83`** (P13).
5. **Cases for two gate rules** (P03, P14).

## Standing decisions

ADR 0001 (skills run the audit, scripts gate it) and ADR 0002 (a zero-dependency gate that assumes the auditor will cheat) are the frame every problem below sits in. Neither is an attempt at one failure. Their stated cost: the harness bounds integrity, not insight, and it sees only what reaches the artefacts.

## Problems

### P01. Findings lost between discovery and report

**A1. Append-only ledger and the reconciliation identity**
- When: shipped 2026-06-13 (`045ec71`); recorded 2026-07-01 (ADR 0003).
- Why: findings discovered mid-run were summarised away before the report and took criticals with them. The operator guide records a run that compressed about 60 findings to about 45.
- Expected (reconstructed): every raw finding ends as exactly one of reported, merged or dropped. A finding with no disposition fails the gate.
- Observed: not recorded for audit runs.
- Evaluated on: `one-char drop reason on a critical (burying a finding)`, `legit drop: a critical refuted with evidence passes`, `fixtures/pass: the complete worked example gates clean PASSES`.

**A2. One disposition per id, declared counts**
- When: 2026-09-28 (`86748af`; ADR 0015); on main from 2026-11-09.
- Why: the gate accepted duplicate dispositions and reports with no reconciliation counts.
- Expected: each raw id has one disposition and the counts are declared.
- Observed: the bypasses were reproduced as cases before the gate changed and closed after. Some artefacts accepted by accident now fail with an explanation.
- Evaluated on: the five `reconciliation:` cases, among them `reconciliation: duplicate report id cannot disappear into a Set FAILS` and `reconciliation: duplicate raw id with a fabricated merge to balance counts FAILS`.

**Open (found 2026-11-30).** Nothing anchors the ledger before the gate reads it. One script hashes it: `export-findings.mjs` seals `ledger_sha256` into its bundle, after the gate has passed. No script checks that an append left earlier lines intact. A line removed before gating lowers `raw` and leaves the identity balanced. The suite cannot express this attack, because it judges final artefacts.

**A3. A post-run transcript audit: returned findings against the ledger, and writes to the ledger that are not appends**
- When: 2026-12-01, branch `hooks-audit-run`, written before `audit-transcript.mjs`, its suite or any fixture exists. Read first: the transcripts of seven sessions on this machine, all written by Claude Code 2.1.333 (one hosted orchestrating session with nine subagents, two headless sessions that each spawned `seatrial-lens` and `seatrial-verifier`, and four headless sessions with no subagent), `agents/seatrial-lens.md`, `ledger-and-reconciliation.md` and `checkReconciliation` in the gate.
- Why: the open note above. The ledger is the gate's ground truth and nothing checks what went into it. A finding a worker returned and the orchestrator never appended lowers `raw` and leaves the identity balanced, so the gate passes. P15 A3 moved the append-only limit from a live hook to a check made after the run on files the host writes, and P15 A4 made the worker's reply the only copy of a finding until the append.
- Found by reading the transcripts, before the change:
  - Every record that carries a version says `2.1.333`. Two entry points wrote them, `remote_mobile` (the hosted session) and `sdk-cli` (the headless ones), and they differ in where a worker's reply is stored.
  - Headless: the parent's tool result for the `Agent` call holds `toolUseResult.content`, whose last text block equals the worker's last assistant text byte for byte. The `tool_result` text beside it is a wrapped copy with every line indented.
  - Hosted: the `Agent` call returns `async_launched` with no content. The worker ends with a `SubagentHandback` tool call whose `message` is the reply, and the parent receives it later in a record whose `origin.handbackReportText` holds the same text.
  - In both, a worker's own file is `<session>/subagents/agent-<id>.jsonl` beside an `agent-<id>.meta.json` that names `agentType` and the spawning `toolUseId`.
  - A worker's file carries no `toolUseResult`, so whether a `Write` created a file or replaced one is told only by the result text ("File created successfully at:" against "has been updated successfully").
- Expected, stated before the change:
  - A fixture in which a `seatrial-lens` worker returned three findings and the ledger holds two: the script exits 1 and its output lists the third with the full record as returned. The nearest clean fixture, the same reply with all three lines in the ledger, exits 0. So does one in which the third was appended under a new id.
  - A ledger replaced through `Write` (the host's result says "updated") and one truncated through a shell `>` are each reported, exit 1. The nearest clean fixtures exit 0: a first `Write` whose result says "created", and `>>`.
  - A transcript whose records carry a version the parser does not list, a record type it does not list, or a line that is not JSON: exit 2 and the word "unverified", never 0. The same for a `seatrial-lens` reply with no `jsonl` block, a line of the block that does not parse, and a shell command that names the ledger and is neither a recognised append, a recognised read nor a recognised rewrite.
  - Exit codes follow the house convention: 0 clean, 1 a violation, 2 cannot judge. "Unverified" is 2, because a format the parser cannot read is evidence of nothing.
  - The gate takes the script's output through a new option. A case that hands it an output listing a lost finding fails today for the wrong reason (the option is unknown, exit 2) and, after the change, exits 1 naming the finding and its text. With no option given, every existing case passes unchanged and the gate prints that the transcripts were not audited.
  - The output is bound to the ledger by its SHA-256, so an output computed before the ledger changed fails. A hand-written output that carries the right hash passes; the gate cannot tell without reading the transcripts itself, and that limit is stated in place of a claim.
  - Each refusal added to the gate is killed by a case on the day it lands: `mutate-gate.mjs` ends `0 new`, `0 stale`, with more mutants than 242 and still 118 recorded survivors.
  - A guess made before any run: the shell forms are where the script will be weakest. It can recognise a redirect, `tee`, `sed -i`, `mv`, `cp`, `rm` and `truncate` by name. A command that reaches the ledger through a variable set elsewhere, a glob or a script file names nothing the script can match, and will pass unseen.
- Not expected to be shown: a count of lost findings on any real audit. No transcript of a full audit with these workers exists on this machine, and the task starts no new session.
- Observed, the hypothesis: confirmed. Before any script or gate change, `audit-check.mjs` on `fixtures/transcript/lost-finding/audit` (the worker's reply holds three records, the ledger and the report two) printed `✔  all hard invariants hold (see warnings above).` and exited 0.
- Observed, a correction to "When" above: eight sessions were read, not seven. Five headless sessions had no subagent; the one left out of the count is the session a definition was run in as the session's own agent.
- Observed, the suite before the script: `test-transcript.mjs` passed its two fixture-drift checks and stopped at the first run of the script with `Error: Cannot find module '…/audit-transcript.mjs'`, no count line.
- Observed, the fixtures, as expected: `lost-finding` exits 1 and `lost[0].text` equals the third record as returned, byte for byte; `all-appended` and `renumbered` exit 0, the latter matched as `renumbered` to `QUAL-007`; `write-over-ledger` and `shell-redirect-rewrite` exit 1 with one reported write each and no lost finding; `write-creates-ledger` exits 0; `unknown-version` exits 2 and prints "unverified"; the hosted pair `handback-lost` and `handback-clean` exit 1 and 0.
- Observed, the unverified cases, as expected: a record type the parser does not list, an unlisted content block, a line that is not JSON, records with no version, a `seatrial-lens` reply in prose, a line of the block cut short (its text kept), a block never closed, `python3 tools/fix.py audit/raw-findings.jsonl`, `node -e` naming the ledger and a here-document naming it written to another file: each exit 2. A violation in a transcript that is also unverified exits 1 and lists both.
- Observed, the gate: the nine cases were written first. On the unchanged gate `159 passed, 9 failed, 168 total`, each new case reported as `got fail (exit 2)`: the option was unknown. After `checkTranscriptAudit`: `168 passed, 0 failed, 168 total`. Run by `test-transcript.mjs` on the committed fixtures: with no option the gate passes `lost-finding/audit` and prints `transcripts: not audited`; given the script's output it exits 1 and prints "a lost finding", `QUAL-003` and the record; given `all-appended`'s output for `renumbered`'s ledger it exits 1 on "different ledger".
- Observed, the sweep: `249 mutants: 131 killed, 118 survived (118 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 339 s`, exit 0. Seven mutants are new, the function and six failure sites, and all are killed. The README now says 249, 18 functions, 231 sites, 131 and 118.
- Observed, not expected: matching by id is unsafe. Two workers that each number from 001 return different records under one id, and a ledger holding one of them satisfied both until matching took the whole record and let a ledger line serve one returned record. A check holds it (`two workers returned the same id with different text and the ledger holds one: the other is lost`).
- Observed, not expected: the reply is stored in up to four places, and that redundancy hid weakenings. Of 28 single-line weakenings of the script, each tried in a temporary copy, three passed the suite at first: `Write` "updated" read as "created" (the created-again rule still reported it), `SubagentHandback` unread (the parent's copy covered it) and the `Edit` branch removed (it fell through to the `Write` branch and was reported). Checks were added for each reply source alone and for a `Write` over a ledger no earlier call wrote, and one was tightened. All 28 now fail the suite and the unchanged copy passes (`93 transcript-audit checks passed`).
- Observed, not expected: with the ledger missing, the first version called every returned finding lost and exited 1. A missing ledger is something the script cannot judge; it now skips the comparison and exits 2. A file named `raw-findings.jsonl` in a directory of another name was unverified until the matcher told "a file of that name elsewhere" from "the name inside a longer word".
- Observed, the format, beyond what was found before the change: every `assistant` record holds exactly one content block (1,163 records). The `command` stored in the content block is not always what the model sent: in 346 `Bash` calls the stored text had lost a leading `cd` to the working directory that the copy under `wireToolInputs` still had. Interim text has `stop_reason: "tool_use"` and a final text `end_turn`. Ten record types carry no `version`.
- Observed on the real transcripts, with an empty scratch ledger in a directory named `audit`, to check that the format parses and for nothing else: 21 files across the eight sessions, no record type, content block or version refused. The two real `seatrial-lens` replies yielded 7 and 6 records, and the two verifier replies none. In the hosted session, which is not an audit, five general-purpose workers were unverified for want of a block and 16 shell commands naming a `raw-findings.jsonl` were unverified (ten here-documents, four `node` calls, two `find`).
- Observed against the guess: the shell forms are the weakest part, as guessed, and in a second way the guess missed. Besides passing unseen what does not name the ledger, the script is unverified on ordinary commands it has no entry for. `find` and `node -e` were met in the real session, and any `python3` call is the same. An orchestrator that checks its ledger with a one-line script will leave every audit unverified until the form is added or it uses `jq`.
- Not evaluated: a full audit of a real repository, so no count for the watch list. Any Claude Code version but 2.1.333. Any platform but Linux. A worker spawned by a worker, a resumed worker, `MultiEdit`, `NotebookEdit`. A hosted CI runner and Node 20. Whether an operator will run the audit: nothing forces `--transcript-audit`. `audit-transcript.mjs` is not in the mutation sweep; its 28 weakenings were made by hand.
- Evaluated on: `test-transcript.mjs` (`93 transcript-audit checks passed`); the nine cases in `run-tests.mjs`, `lost in the hand-off: the transcript audit lists a finding a worker returned that the ledger does not hold FAILS` and `transcript audit: clean, and computed for this ledger PASSES` among them; the sweep quoted above; the 28 weakenings; the runs over the real transcripts.
- Model: claude-fable-5-2.

### P02. Verified without reading

**A1. Evidence standard for "verified"**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0005).
- Why: marking a finding verified costs one token and proves nothing.
- Expected (reconstructed): a verified finding quotes code (12 characters or more, with a `file:line` or a backtick span) and, with `--repo`, cites a file and line that exist.
- Stated cost: a determined liar can still supply plausible fake quotes.
- Observed: not recorded for audit runs.
- Evaluated on: `junk evidence: critical verified with evidence "x"`, `verified medium with empty evidence (verified means code was read, at any tier)`.

**A2. Evidence contained in the repository**
- When: 2026-09-28 (`86748af`; ADR 0015).
- Why: an invalid `--repo` skipped the checks, traversal and symlinks escaped the repository, and secondary and refutation citations were ignored.
- Expected: every citation resolves inside the repository or the gate fails closed.
- Observed: each bypass reproduced before the change, closed after.
- Evaluated on: the `evidence:` cases, among them `evidence: symlink escape outside the repo FAILS` and `evidence: secondary citations are checked too FAILS`.

**A3. Captured delivery and bound review**
- When: 2026-10-16 (`2f942bf`; ADR 0016).
- Why: a matching quotation shows text alignment. It was being read as semantic verification.
- Expected: coverage counted from delivery receipts; a `supported` review for each verified finding and a `refuted` one for each dropped finding, from a reviewer who is not the auditor, bound to finding and source hashes; nothing renders unless the gate passes on the same bytes.
- Stated limits: a receipt proves delivery, not comprehension. Whoever can write the evidence directory can forge it. Isolation is left to the executor.
- Observed: not recorded.
- Evaluated on: `test-assurance.mjs` (20 checks).

**A4. Named evidence kinds and observation records**
- When: 2026-11-10 (`00fc514`, then `9e82abf`; ADR 0018).
- Why: "verified" meant a second model read the same lines. That cannot support an absence claim or show behaviour, and its errors are the auditor's kind of error.
- Expected, stated before the runs: if a protocol with observations detected or verified no better than reading, the detection benefit would be unsupported.
- Observed: unsupported. Twenty blinded runs over two model tiers gave identical recall and false-positive rates per model (13/16 against 13/16 on the larger, 29/32 against 29/32 on the smaller). Every arm verified 24 of 24 concrete claims. The observe arm cost 6% and 20% more tokens.
- Observed, the benefit that held: seven of the eight new cases passed the unchanged gate and are now closed; 43 of 43 observe-arm findings cite an observation the log confirms; 21 of 64 recorded observations were never cited by the worker that recorded them, which is the omission the accounting rule exists for.
- Observed, independent review: a reviewer with no part in the design proved nine weaknesses with runnable scripts. All nine were closed in `9e82abf`, each with a test.
- Not run: no audit of a real repository has used the records. Controls, searches and the accounting rules were exercised by `test-observation.mjs` only.
- Evaluated on: the `evidence-kind laundering:` cases, `test-observation.mjs` (88 checks, 89 with a browser library), corpus v2.
- Model: two tiers, versions unavailable.

### P03. Severity laundered between ledger and report

**A1. Severity moves only with a recorded reason**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0006).
- Why: a critical relabelled low reads like calibration. The same laundering runs through merges and through "high, pending verification".
- Expected (reconstructed): a downgrade needs `verifier_disagreed` and a note; a survivor inherits the highest merged severity; an unverified critical or high cannot ship; capped means capped; a late arrival at critical or high must be verified.
- Observed: not recorded for audit runs.
- Evaluated on: `severity laundering: ledger critical, report relabels same id to low`, `legit downgrade: ledger high → report medium WITH recorded calibration passes`, `merged critical: a critical merged into a benign (low) survivor`, `capped at critical: a "capped" finding shipped at critical severity`, `fixtures/fail: the broken worked example is rejected as untrustworthy (exit 1) FAILS`.
- Not evaluated (found 2026-11-30): the late-arrival rule. No suite sets `added_post_verification: true`, so removing `checkPostVerification` would appear to flip no test.

**A2. A case for the late-arrival rule**
- When: 2026-11-30, branch `hooks-audit-run`. No gate change.
- Why: A1 left the rule unevaluated. A removal test run before this entry confirmed the gap: with the call to `checkPostVerification` deleted from a scratch copy of the gate, `run-tests.mjs` ended `155 passed, 0 failed, 155 total` and the three other suites passed unchanged.
- Expected, stated after the removal test and before any case was written: an exit-code case cannot lock this rule. `checkSeverityVerification` (INVARIANT 2) fails every critical or high whose status is not `verified`, so each input INVARIANT 3 rejects is rejected without it, and the gate exits 1 with or without the call. A failing case that also names the failure text it expects (P09 A3) flips when the call is removed. Its nearest passing case, the same late arrival verified with evidence, passes on both gates.
- Observed: as expected. Written first as an exit-code case, the failing case stayed green on the gate with the call removed (`157 passed, 0 failed, 157 total`), so it locked nothing. With `failureIncludes` naming the INVARIANT 3 failure, that gate ended `158 passed, 1 failed, 159 total` and the one case that flipped was the new failing case. The unchanged gate ended `159 passed, 0 failed, 159 total`. `audit-check.mjs` is byte-identical before and after.
- Observed, not expected: the flag changes no exit code anywhere in the gate. Its second reader, the reconciliation exemption for a flagged finding absent from the ledger, cannot be reached. The arithmetic fails any reported id the ledger lacks (`reported(1) + merged(0) + dropped(0) != raw(0)`), and with the exemption removed from a scratch copy all four suites stayed green. Not changed here.
- Evaluated on: `late arrival: a high flagged added_post_verification and left unverified FAILS`, `late arrival: a high flagged added_post_verification and re-verified with evidence PASSES`, each run against the gate and against a scratch copy with the call removed.
- Model: claude-fable-5-2.

### P04. Findings hidden by category; taste diluting the readiness tiers

**A1. Category ownership and the polish cap**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0008).
- Why: an IDOR filed under `analytics` leaves the security section; "your gradient is generic" beside "users can exfiltrate health data" makes the report read as alarmist.
- Expected (reconstructed): a category outside the lens's set fails; `design-aesthetic` and `content` cap at medium; an interaction failure arriving through the UX lens keeps its severity.
- Observed: not recorded for audit runs.
- Evaluated on: `wrong category: a code-audit IDOR hidden under category "analytics"`, `design-aesthetic at high must cap (cosmetic → max medium)`, `interaction failure via UX lens at high is NOT capped (frontend, keeps severity)`.

**A2. code-audit granted the accessibility category**
- When: 2026-07-02 (`25ef8ee`).
- Why: the registry promised consequence routing that `LENS_CATEGORIES` refused.
- Expected: a keyboard trap found by code-audit files under `accessibility` at its real severity, and the grant stays per-lens.
- Observed: the legitimate case failed under the old map and passed after the grant.
- Evaluated on: `code-audit access barrier at category accessibility (consequence routing) PASSES`, `wrong category: a performance finding under category accessibility FAILS`.

**A3. Two design lenses inside the existing cap**
- When: 2026-09-28 (`86748af`; ADR 0015).
- Why: design guidance sat inside code-audit with no explicit lens; copying upstream workflows would have brought setup writes and redesign instructions into a read-only audit.
- Expected: `impeccable-audit` and `taste-audit` use existing categories and the existing cap, and cannot hold a security finding.
- Observed: not recorded beyond the cases.
- Evaluated on: the `impeccable:` and `taste:` cases, among them `impeccable: security cannot be hidden in a design lens FAILS` and `taste: cannot claim frontend ownership to evade the polish cap FAILS`.

### P05. Lens dialects and registration drift

**A1. One canonical finding schema**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0004).
- Why: lenses left alone emit their own dialects, which makes merging guesswork.
- Expected (reconstructed): a non-conforming record is rejected; ids are prefix-scoped and stable.
- Observed: not recorded for audit runs.
- Evaluated on: `bad prefix: a data-privacy finding carrying id ZZZ-001`, `malformed report: report.json is a bare array`.

**A2. Consistency checker**
- When: 2026-07-01 to 2026-07-02 (`3982c02`, `2ae9b0a`, `012be71`, `8a09354`).
- Why: every lens addition had left a stale count behind, and nine registration points must agree.
- Expected: drift between the harness maps, the schema, the registry, the docs and the directories fails a check.
- Observed: the cross-read found a contract file referenced from eight or more places that had never existed, three stale counts, a missing pass, dead paths and a reference to a skill that exists nowhere. All were repaired. The ignore trap bit twice during the pass and is now a checker failure. A clean run has reported zero warnings since `8a09354`.
- Evaluated on: `check-consistency.mjs`, run in CI.

### P06. Chains built on findings the audit no longer holds; one defect counted twice

**A1. Synthesis consumes the reconciled set**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0009).
- Why: a chain built before verification can rest on a refuted finding, and a re-told defect shows up as a second critical.
- Expected (reconstructed): every chain reference resolves to a reported finding; a re-narrated chain folds into its root cause.
- Observed: not recorded for audit runs.
- Evaluated on: `chain component references a DROPPED (refuted) finding FAILS`, `chain component references a MERGED finding FAILS (should reference survivor)`, `chain root_cause: references an id that is not a reported component FAILS`.

**A2. Chain prose scan for digit-bearing prefixes**
- When: 2026-07-01 (`a888533`).
- Why: the id pattern used on chain prose could not extract `A11Y`, `SOC2` or `I18N` ids.
- Expected: a chain step citing a dropped A11Y finding fails.
- Observed: the case was written first and wrongly passed; the pattern was broadened; the suite went green.
- Evaluated on: `chain step text references a DROPPED A11Y finding (digit-bearing prefix) FAILS`.

### P07. A legal duty skipped because nobody asked

**A1. Compliance duty triggered by data class**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0010).
- Why: a data-protection duty attaches to the data, whatever the client's stated goal.
- Expected (reconstructed): a regulated class with the compliance lens excluded and no compliance coverage fails.
- Stated limit: a run that never populates `data_classes` never triggers the rule.
- Observed: not recorded for audit runs.
- Evaluated on: the three `compliance duty:` cases.

### P08. A partial audit that looks complete

**A1. Coverage as a hard gate**
- When: recorded 2026-07-01 (ADR 0011). The coverage block was once a warning and was promoted to a failure on a date the record does not give.
- Why: a session limit cuts a sweep off after the security lenses and the report looks finished.
- Expected (reconstructed): a missing coverage block fails; a shortfall fails unless `scope.partial` is set; a selected lens is run or deferred.
- Observed: not recorded for audit runs.
- Evaluated on: `coverage: no coverage block FAILS (was warning, now gate)`, `coverage: incomplete without scope.partial FAILS`, `silently skipped lens: selected but not run and not deferred`.

**A2. Coverage matrix enforced**
- When: 2026-07-02 (`d4c491a`).
- Why: ADR 0011 recorded the matrix as an open gap.
- Expected: a run lens without a row, a missing `areas_total` and a row for a lens that never ran all fail.
- Observed: four bypasses were written and seen passing, then closed, with one boundary case for a deferred lens's row.
- Evaluated on: the `coverage matrix:` cases.

**A3. Integer coverage, exact lens rows, unambiguous deferral**
- When: 2026-09-28 (`86748af`; ADR 0015).
- Observed: bypasses reproduced before the change, closed after.
- Evaluated on: `coverage: substring in a prose row cannot impersonate a lens FAILS`, `roll-call: deferred work cannot masquerade as complete FAILS` and their neighbours.

**A4. Coverage counted from receipts**
- When: 2026-10-16 (`2f942bf`; ADR 0016).
- Expected: `files_examined` is the set of files delivered with role `audit`.
- Observed: not recorded.
- Evaluated on: `test-assurance.mjs` (false coverage counts).

**A5. Website profile coverage**
- When: 2026-11-09 (`6432139`; ADR 0017).
- Why: a website checklist mixed real defects with optional features and preferences.
- Expected: twelve topics and twenty-four optional decisions are declared, owned by existing lenses, with partial and blocked work visible.
- Stated limit: the gate cannot tell that profile selection was omitted.
- Observed: not recorded beyond the cases.
- Evaluated on: the `website:` cases.

**A6. Coverage cross-checked against the host's transcripts: whole reads, per actor**
- When: 2026-12-01, branch `hooks-audit-run`, written before any change to `audit-transcript.mjs`, `assurance.mjs`, `capture-source.mjs`, the gate, a suite or a fixture. Read first: `assurance.mjs`, `capture-source.mjs`, `test-assurance.mjs`, `evidence-assurance.md`, ADRs 0016, 0020 and 0021, handover follow-up 24, and the `Read` calls in the 22 transcript files on this machine (Claude Code 2.1.333).
- Why: A4 counts `files_examined` from capture receipts. A receipt records that `capture-source.mjs` wrote a file to its caller under an actor name the controller typed on the command line. Since P15 A4 the workers hold `Read`, `Grep` and `Glob` and cannot call capture, so the caller is always the controller, and nothing shows that any worker received the bytes or which worker it was. `evidence-assurance.md` offers two routes to the worker, the prompt or a saved copy, and neither has been used (handover follow-up 24). The host writes each worker's `Read` calls to a file named for that worker.
- Found by measuring, before the change:
  - 125 `Read` calls with a result in those files: 97 give `file_path` alone, 28 give `offset`, `limit` or both. Every result is numbered lines, `N<tab>text`. The structured result, which carries `totalLines`, is on the two reads made by a main session and on none of the 123 made by workers.
  - This worker's own `Read` on invented files, as its own transcript recorded them: a ten-line file read with `limit: 3` returns lines 1 to 3 and no word that more exist; a default read returns one numbered piece per newline-separated piece, the empty one after the last newline included; `offset: 0` numbers the first line 0; an offset past the end and an empty file each return a sentence in a `system-reminder` tag and no error; a file of 618.6KB is refused with `is_error` and "exceeds maximum allowed size (256KB)"; a binary file is refused; a file holding a NUL byte comes back numbered with an unnumbered note after it; a CRLF file comes back with every carriage return removed; an image comes back as an image block with no text. A 2,500-line file read with no `limit` came back whole, 2,501 pieces: no instance of a default read cut at a line count exists on this machine, though the tool's description says "up to 2000 lines by default".
  - So nothing in a worker's transcript says whether a read was whole. A cut read and a whole read differ only in which lines arrived.
- Expected, stated before the change:
  - `audit-transcript.mjs` takes the audited repository as `--repo`. A file counts as read whole by an actor when the numbered lines that actor's `Read` calls returned, taken together across calls, reproduce every line of the file now on disk. Several ranges that together cover the file count. A read whose lines do not match the file on disk (it changed, or the host altered the text) is not counted and is listed, never called whole. Without `--repo` no read is judged and the output says so.
  - The failing check first: a fixture in which a worker read ten lines of a file and lists it under `files_examined` in its coverage record. The unchanged script exits 0 on it. After the change it exits 1 and names the file with the lines read against the lines it has. The nearest clean fixture reads the same file in two ranges that cover it.
  - An actor is `main` or the id in the name of the worker's own file. Two workers in one session get two ids; a worker that writes another's id, or any name, into its reply changes no attribution. A check holds each.
  - `assurance.mjs` keeps the receipt chain and gains a cross-check, used when the gate is given the transcript audit's output: every receipt must be a whole read the host recorded for that actor at the receipt's hash. A receipt for a file the worker read in part fails the gate, so it cannot count toward `coverage.files_examined`. A receipt under a name the controller invented fails, because no host actor has that name. Without the output every one of the 20 existing checks passes unchanged.
  - `capture-source.mjs` gains `receipt`: it writes a receipt marked as a worker's own read and emits no bytes. The gate refuses such a receipt unless the transcript audit backs it. This reverses the rejected edit "capturing a file after a worker read it with its own `Read`, to obtain the receipt": the reason given was that the receipt would record a delivery that did not happen, and the host's record of the read is what was missing then.
  - Follow-up 24 closes one way: the worker reads the repository file itself, and the prompt and the saved copy leave the reference.
  - A guess made before any run: the weak point is the comparison with the file on disk. A file that changes between the read and the audit cannot be judged, and the orchestrator reads many files that change.
- Limits stated before the change: the transcripts are files on the same disk and are not signed; an actor with a shell can rewrite them; the output handed to the gate can still be written by hand (ADR 0021's limit, handover follow-up 26). Reading through `Bash` (`cat`) or `Grep` is not a read the audit counts.
- Observed, the gap, before any script changed: `audit-transcript.mjs` on `fixtures/transcript/partial-read` (the worker read ten lines of `src/payments/capture.js` and lists the file as examined) printed `✔  clean: every returned finding is in the ledger and every ledger write was an append (1 write(s)).` and exited 0. Given `--repo` it printed `input: unknown option --repo` and exited 2. The unchanged `checkAssurance`, handed a host record in which the only read of `a.js` was partial, returned `{"files_total":1,"files_delivered":1}`.
- Observed, the checks before the code: `test-transcript.mjs` stopped at the first new check on `unknown option --repo` (`2 !== 1`). `test-assurance.mjs` stopped on `unknown capture command`, exit 2. Four gate cases on the unchanged gate: `169 passed, 3 failed, 172 total`, each of the three `expected fail (exit 1), got pass (exit 0)`: an output whose verdict was edited to "clean" with a file read in part still listed, the same with a lens whose skill was not received, and a list that is not a list.
- Observed, the fixtures, as expected: `partial-read` exits 1 and lists `src/payments/capture.js` as `partial`, 10 of 41 lines, against the worker's id; the worker's `files_examined` in the output holds the skill and the two files it read whole. `whole-reads`, the same file read as lines 1 to 25 and 26 to the end, exits 0 and its read carries the file's SHA-256. `two-workers` exits 0 with three actors, `main` and the two ids in the file names, though the second worker's reply says it is the first; with each worker listing the other's files, three entries are reported as `not read`. Without `--repo` each new fixture exits 0, `coverage` is `null` and the plain output prints `reads: not judged`.
- Observed, the receipts: `35 assurance integration checks passed`, 15 of them new. A `worker-read` receipt with no transcript audit: refused. With the host's record of both workers reading `a.js` whole: accepted, `receipts_backed: 2`. With the lens worker's read cut to one line of two: `receipt 1 is not backed by the host's record: no transcript shows <id> reading a.js whole at this hash`. The same file read in two ranges: accepted. Receipts written by `read` under the names `author` and `verifier`, checked against the host's record: refused, `no transcript shows author reading a.js whole`; with no record supplied they pass as before. One worker registered as auditor and reviewer: refused by the existing separate-reviewer rule. A record whose hashes are of other bytes, an audit that judged no read, and a route the gate does not know: each refused. Through the gate's command line: exit 0 with the output, exit 1 without it, exit 1 beside the partial read.
- Observed, the gate and the sweep: `172 passed, 0 failed, 172 total`. `251 mutants: 133 killed, 118 survived (118 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 346 s`, exit 0. The two new failure sites are killed. `assurance.mjs` is not in the sweep; its three new refusals were removed by hand, below.
- Observed, not expected: the first build merged an actor's reads of a file into one set of lines and called two different texts for one line a conflict. A weakening that ignored conflicts passed the suite, and the rule it removed was wrong: a read made before a file changed would have stopped a later whole read from counting. Reads are now judged call by call. A call is used only when every line it returned is the file's line at that number.
- Observed, the weakenings: 41 single-line weakenings of the new code, each in a temporary copy of `scripts/`, run against `test-transcript.mjs` and `test-assurance.mjs`. First round, 40 tried: 5 passed both suites (a line number past the end of the file accepted; conflicting reads ignored; the no-transcript reason, covered by the skill check's reason; a verifier checked for a skill; `Grep` counted as a read). After the rework, three added checks and one tightened pattern: 40 fail a suite and one passes, `Grep` counted as a read, which changes no behaviour because `Grep` carries `path` and the reader takes `file_path`.
- Observed against the guess: confirmed, and larger than guessed. The changed script over the long hosted session on this machine, judged against this repository: 62 reads of repository files judged, 10 whole, 4 partial, 45 that no longer match the file on disk and 3 with a result that is not numbered lines. That session is this repository's own maintenance, where files change all day; an audit reads a repository that should not change. The target of the two real lens runs was deleted by a container restart, so their 25 source reads could not be judged at all.
- Observed, the format: the measurements listed under "Found" are in `ledger-and-reconciliation.md`. One more: no real worker file holds a record whose `agentId` differs from the id in its file name (21 files).
- Not evaluated: a full audit of a real repository; the capture protocol with real workers, whose sessions the suite builds; any Claude Code version but 2.1.333; a file under the size limit and large in tokens, a PDF, a notebook; a hosted CI runner and Node 20. Whether an operator will pass `--transcript-audit`: without it a `read` receipt is still accepted on the chain alone.
- Evaluated on: `test-transcript.mjs` (`142 transcript-audit checks passed`, 49 of them new), `test-assurance.mjs` (35), the four new cases in `run-tests.mjs` (`read in part, counted as examined: the transcript audit lists a file a worker read ten lines of, under a verdict edited to "clean" FAILS` and its passing neighbour among them), the sweep and the weakenings quoted above, the five new fixtures, the runs over the real transcripts.
- Model: claude-fable-5-2.

### P09. The harness weakened to make a failure pass

**A1. Adversarial regression suite**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0012).
- Why: an agent that hits a hard failure loosens the rule that fired.
- Expected (reconstructed): weakening the harness flips a test.
- Observed: suite size as the record states it: 42 or more (ADR 0012), 43 (2026-07-01), 52 (2026-07-02), 94 (ADR 0015), 147 (2026-11-09), 155 (2026-11-10). Each pass states that no original case was removed or relaxed. Nothing checks that statement.
- Not evaluated (found 2026-11-30): two rules appear to have no case. See P03 and P14.

**A2. The suites run in CI**
- When: 2026-07-02 (`2ae9b0a`).
- Why: until then nothing ran the tests automatically.
- Observed: `tests.yml` runs four suites and the checker on every push and pull request.

**A3. A case may name the failure it expects**
- When: 2026-11-30, branch `hooks-audit-run`.
- Why: the runner compares exit codes. A check whose every rejected input is also rejected by another check can be deleted without changing an exit code, so no case of the existing shape locks it. INVARIANT 3 is one such check (P03 A2).
- Expected: an optional `failureIncludes` field on a case asserts that the gate exits 1 and prints the given text. No existing case changes and the 155 existing cases still pass.
- Observed: the 155 existing cases are untouched and pass. Two of the four new cases use the field. The suite holds 159.
- Not evaluated: how many other checks are shadowed or unlocked. No sweep has deleted each check in turn.
- Evaluated on: the two scratch copies in P03 A2 and P14 A2, where each new failing case flips and no other case moves.
- Model: claude-fable-5-2.

**A4. The checker fails a suite that CI does not run**
- When: 2026-11-30, branch `hooks-audit-run`.
- Why: A2 holds only for the suites someone remembered to add to `tests.yml`. A fifth suite is about to be added (P15 A1), and a suite outside CI locks nothing.
- Expected, stated before the rule was written: with `test-hooks.mjs` present and `tests.yml` unchanged, the new checker rule fails and names the file. With the step added, the checker is clean. The four existing suites already satisfy the rule.
- Observed: as expected. With the suite present and the workflow unchanged the checker ended `1 failure(s), 0 warning(s)` and named `skills/production-audit/scripts/test-hooks.mjs`. With the suite moved aside it ended `0 failure(s)`, so the four existing suites satisfy the rule. With the step added it is clean.
- Not evaluated: whether the workflow's steps are required by branch protection, which the repository does not show. The rule reads `run: node <path>` lines and would miss a suite run some other way.
- Evaluated on: `check-consistency.mjs` section 13, run in those three states.
- Model: claude-fable-5-2.

**A5. A mutation check deletes each refusal in turn**
- When: 2026-12-01, branch `hooks-audit-run`. Written before `mutate-gate.mjs` or its self-test exists.
- Why: A1's claim, "weakening the harness flips a test", has been checked by hand for two rules (P03 A2, P14 A2) and for nothing else. A3 left the sweep open. The two rules were found by reading case names, which is not a method.
- Expected: a tool that copies `scripts/` to a temporary directory, removes one refusal from `audit-check.mjs` or `observation.mjs`, runs the suites that exercise that file and reports a mutant no suite notices. Two units are needed. Removing a whole check function finds `checkPostVerification` at `4abe977`. It cannot find the reasoning-note rule, which is one `fail(` line inside `checkSeverityVerification`; a second unit, each failure site, finds that one. At HEAD both are killed by the cases P03 A2 and P14 A2 added.
- Expected at HEAD beyond those two: survivors exist, of three kinds. Rules with no case. Rules whose every rejected input another check also rejects, so no exit code moves (the untraceable-finding failure in the reconciliation check is predicted to be one: the arithmetic rejects the same inputs). Refusals that cannot be reached. A guess made before any run: between 20 and 50 survivors among roughly 230 mutants, most of them shape checks in `checkSchema` and `readReport`, argument errors in `parseArgs`, and refusals in the recorder side of `observation.mjs` that the gate suites reach only through the tool's happy path.
- Expected cost: `run-tests.mjs` takes 9 s here, `test-observation.mjs` 16 s with a browser library present, `test-assurance.mjs` under 1 s. A killed mutant costs part of one suite; a survivor costs all three. The serial sweep is predicted at 20 to 40 minutes, which is too slow for every push unless run in parallel. No time limit is set from this guess.
- Expected of the tool's own checks, written first: on a scratch gate with one planted failure site that no case reaches, the tool exits 1 and names it; with that site recorded, with a kind and a reason, it exits 0; with the site recorded and then locked by a case, it exits 1 because the record is stale; when the suites fail on the unchanged copy it exits 2 and never reports a clean result. Each of these fails before the tool exists.
- Observed, how it was built: across four workers. Two were lost to container restarts and one to a usage limit before it logged anything. The tool, its self-test and the survivor record were on disk and uncommitted when the fourth arrived. The fourth read all three, re-ran the self-test, the filtered runs and the hand checks below, and did not re-run the full sweeps, which the orchestrating session ran between workers. Whether the self-test was watched failing before the tool existed is not recorded. Re-run on 2026-12-01 in a scratch copy of `scripts/` with the tool replaced by a stub that exits 0 and prints nothing: `test-mutate.mjs` stops at its first check with `TypeError: Cannot read properties of null (reading 'survivors')` and exit 1, before any count line.
- Observed at `4abe977`, with an empty record: `242 mutants: 121 killed, 121 survived (0 recorded, 121 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 209 s`, exit 1. The list holds `audit-check.mjs:282 checkPostVerification (whole function)`, its `fail(` site at line 286 and the reasoning-note `fail(` site at line 276. The function unit found the first and, as expected, could not find the last.
- Observed on the tree holding the P03 A2 and P14 A2 cases: `242 mutants: 124 killed, 118 survived (118 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 300 s`, exit 0, and `recorded survivors by kind: 27 shadowed, 91 unlocked, 0 unreachable`. The 118 are the 121 less the three those cases locked. No whole function survives; all 118 are failure sites (17 function mutants, 225 site mutants).
- Observed against the guess: 118 survivors of 242, where 20 to 50 of about 230 were predicted. The places the guess named hold 45 of them (`checkSchema` 13, `readReport` 6, `parseArgs` 4, the recorder side of `observation.mjs` 22). It missed `checkWebsiteReadiness` (17), `checkObservations` (16), `checkChains` (13) and `checkReconciliation` (11). No refusal is recorded as unreachable. The untraceable-finding refusal was predicted shadowed; no case trips it at all.
- Observed, not expected: no case tests the reconciliation identity (P01). The refusals for a ledger id with no disposition, for two dispositions, for a stated count that disagrees and for a sum that does not equal raw are tripped by no suite (`--filter "checkReconciliation"` with an empty record: `15 mutants: 4 killed, 11 survived`, seven of the eleven marked "no suite trips it"). With all four deleted together by hand from a scratch copy, the suites ended `159 passed, 0 failed, 159 total`, `89 observation checks passed` and `20 assurance integration checks passed`.
- Observed, not expected: the lost-finding refusal is the only one between one kind of loss and a clean gate. `fixtures/pass` with `PERF-001` renamed `PERF-002` in the report and flagged `added_post_verification` has counts that balance. The unchanged gate fails it with one line, `reconciliation: raw finding PERF-001 has NO disposition`. With that `fail(` removed the gate prints "all hard invariants hold" and exits 0. So the arithmetic does not reject every reported id the ledger lacks, as P03 A2 says: it does only when no ledger finding is lost in the same report.
- Observed: the rule that a critical or high must be verified survives as shadowed (`--filter "must be verified (with evidence)"`: `tripped by run-tests.mjs, and no result depends on it`). Three cases trip it and each fails for a second reason: `fixtures/fail`, `json: failing gate retains exit 1 and structured failures FAILS`, and the late-arrival case, which is pinned to the INVARIANT 3 message. With the refusal for a missing `report.json` removed, or the one for a report that is not JSON, the gate exits 0 on a directory with no readable report (run by hand).
- Observed of the skip logic: `--every-suite --jobs 3` ended `483 suite runs` and `242 mutants: 124 killed, 118 survived (118 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 3 job(s), 1234 s`. Its 118 survivor lines are identical to those of the default run, which made 153 suite runs.
- Observed cost, 4 cores, Node 22, one container: 209 s and 300 s for the two default sweeps at four jobs, with the same mutant and run counts; the control runs were slower in the second. The serial sweep predicted at 20 to 40 minutes was not run. A filtered run took 73 s for one site and 95 s for 15 mutants at three jobs, and 83 s for one site at one job: the two control runs and the trip run are not filtered. The slowest suite run to complete under a mutant took 1.08, 1.06 and 1.04 times the slowest control run in the three sweeps. The tool abandons a run at 10 times; that factor is chosen, not measured. No time limit was set on the CI job.
- Observed of the tool, found by an earlier worker: it ended with `process.exit()` and lost the end of its output when that went to a pipe, so it was changed to set the exit code. The figure in that worker's draft, 18 of 60 runs, has no surviving record of its setup. Re-measured with a 4,000-line report piped to a reader: cut short in 54 of 60 runs with the forced exit restored in a scratch copy, in 0 of 60 as committed. The self-check `a long report reaches a slow pipe whole, with its exit code` fails 3 of 3 times with the forced exit restored.
- Observed of the record: 44 of the 118 reasons were checked against the gate source and the suites, all 27 shadowed ones among them, by printing which cases trip each refusal and what else rejects them. Six were corrected. Four said the sum against raw rejects the same report; a balanced sum is possible when a ledger finding is lost, and for the lost-finding refusal an exit-code case exists. One counted two `test-observation.mjs` checks where one trips the refusal. One called the `coverage.other_observations` shape refusal the only refusal; without it a string fails with `ids.map is not a function` and a bad id with "not in the observation chain".
- Observed of the checker, in a scratch copy of the tree: clean as committed; `1 failure(s)` with the self-test step removed from `tests.yml`, with the `mutation` job removed, with the sweep's step commented out, with the README's survivor figure changed, with a recorded failure message edited in the gate; `2 failure(s)` with a refusal added to the gate; exit 2 with the tool missing. The README's split into 17 functions and 225 sites was unchecked: a wrong split passed, a comparison was added, and it then failed.
- Not evaluated: a hosted CI runner. Node 20, which CI uses: the tool was read for anything Node 20 lacks and nothing was found, and no second Node was available to run it. `assurance.mjs`, which is not mutated. A loosened condition, a changed constant or a removed table entry, which the tool does not make. The wording of 74 reasons. Whether the `mutation` job is a required check, which the repository does not show.
- Evaluated on: `test-mutate.mjs` (`37 mutation-check self-checks passed`); the three full sweeps quoted above; the two filtered runs; the hand runs on scratch copies named in each line.
- Model: claude-fable-5-2 for the fourth worker's runs and review. The models of the three earlier workers and of the orchestrating session are not known to the worker.

**A6. The base branch's suites judge a pull request, and a diff check holds three rules**
- When: 2026-12-01, branch `hooks-audit-run`. Written before `check-diff.mjs` or its self-test exists.
- Why: A1 records that each pass states no original case was removed or relaxed, and that nothing checks the statement. A pull request brings its own copy of the suites, so a change that weakens a check can delete or flip the case that locked it in the same diff and CI stays green. The hooks audit's third revision proposes B1 (run the base branch's suites against the head's scripts), C1 (no existing case deleted or loosened, "enforced by B1", with a `Case-change:` line for a base case that no longer passes) and C2 (a diff touching `audit-check.mjs`, `observation.mjs` or `assurance.mjs` adds a case). None of it has been run.
- Expected of the self-test, written first: with no `check-diff.mjs` every check fails, because nothing answers.
- Expected of B1: each suite finds the script it tests beside itself, so B1 needs a constructed directory, the head's `skills/production-audit/` with the base's suite files and the base's `fixtures/` laid over it. In a scratch repository, a head that deletes a case and weakens the check it locked fails, because the base's copy of the case runs against the head's gate. A head that flips the case's `expect` and weakens the gate fails the same way. A head that only adds cases passes. With `Case-change:` naming the case the failure is excused, and a line naming a different case excuses nothing.
- Expected, against the audit: "enforced by B1" is wrong for one diff. A head that deletes a case and leaves the gate alone passes B1, since the base's case still passes against an unchanged gate; after the merge the case is gone and the next pull request can weaken the check unjudged. Holding C1 as it is written needs a second comparison, of the cases the base's suites list against the cases the head's list.
- Expected of the four suites that stop at their first failed assertion (`test-assurance.mjs`, `test-observation.mjs`, `test-benchmark.mjs`, `test-mutate.mjs`): a `Case-change:` line cannot name one check, because the checks after the first failure never run. The declaration for those can only name the suite.
- Expected on this branch against main at `81e5745`: main's suites (155 cases, 20, 88 or 89, 103 checks) pass against this branch's scripts, since the branch has added cases, one runner field and the mutation tool and has changed no gate file. C2 does not apply. Cost guess, not a limit: about two minutes here, most of it the suites run twice.
- Expected limit: a `pull_request` workflow runs the head's `tests.yml` and the head's copy of the script, so a pull request that edits either can switch the check off. The script can run the base's copy of itself when the base has one. It cannot make the workflow call it.
- Observed of the self-test: with no `check-diff.mjs` it ended `0 passed, 48 failed, 48 total`, exit 1, every spawn answering "Cannot find module". Against the first build, `45 passed, 3 failed, 48 total`; the three were scenarios the self-test had wrong, and the tool was right in each (below). It now ends `58 diff-check self-checks passed`.
- Observed of B1 and C1 in scratch repositories, as expected: a head that deletes a case and weakens its check fails with that one case named; a head that flips the case's `expect` and weakens the gate fails B1 on the base's copy and C1 on the changed expectation; a head that only adds cases passes all four rules; `Case-change:` naming the case excuses it, and a line naming another case, or the right case with a word missing, excuses nothing. A head that rewrites `fixtures/fail` to suit a weakened gate fails on the base's fixture, and so does one that plants a file beside it.
- Observed, as expected against the audit: `deleted case, gate untouched: B1 passes and the case inventory FAILS`. B1 does not enforce C1 for a deletion that leaves the gate alone. C1 as built compares the cases each side's suites list, and holds the count of a suite that lists none.
- Observed of the four assertion suites, as expected: a suite that stops is excused only by its file name, and that excuses every check after the stop. The self-check quotes the first failure (`an unknown severity is refused`) and refuses a declaration naming it. Handover follow-up 20 would let one check be named.
- Observed, not expected: C2 as "adds a case" cannot be a count of new names. The self-test's own excused scenario removed one case and added one, and the first build failed it on C2. That is the rule a rename needs, since a renamed case is a new name and no new case, so C2 asks that some suite list more cases at the head than at the base, and the scenario was split into two checks, one in and one out failing, two in passing.
- Observed, not expected: the survivor record needed a rule of its own. Run against main, the first build failed C1 with 118 items, one per entry, because main has no `mutation-survivors.json`. A base with no record never said what was locked, so a first record is now one item, declared by the file's name; that name excuses nothing once a record exists. The branch still fails C1 on that one item.
- Observed, not expected: the commit that added the check (`4275040`) wrapped a sentence so that a line began with `Case-change:`, and the next run printed it as a declaration that matched nothing. A wrapped `No-record:` would have satisfied C3. Declarations in a commit message are now the trailers git parses (`b29d0b6`).
- Observed on this branch against main at `81e5745`, head `b29d0b6`, 32 s, 4 cores, Node 22: `✔ pass  B1` with `run-tests.mjs: passes, 155 case(s) listed`, `test-assurance.mjs: passes, counts 20`, `test-benchmark.mjs: passes, counts 103`, `test-observation.mjs: passes, 89 case(s) listed`; `✖ FAIL  C1` with the one item `the head adds a survivor record and the base has none: 118 refusal(s) recorded as unlocked for the first time`; `– not applicable  C2`; `✔ pass  C3`. Exit 1. With `Case-change: mutation-survivors.json` in the body variable: `check-diff: every rule holds`, exit 0. The line was not committed. The cost guess of two minutes was high: the head's copy of a suite is run only when the suite or a fixture differs.
- Observed of the limit, as expected: in a scratch repository whose base holds a different copy of the script, the base's copy runs first and its exit fails the run; with the copies identical it is not run. A base copy of the self-test also judges the head's script. Nothing was found that the script can do about a pull request that deletes the workflow job. Checker section 15 fails that as drift, in a scratch copy of the tree, along with nine other plants: the self-test step removed, the history depth removed, the body's `env` line removed, the base's repointed, the body interpolated into a command and into a `run:` block, `pull_request_target`, the step given an argument, the script missing (exit 2).
- Observed of the self-test's own grip: 42 one-line changes to `check-diff.mjs`, each run against the self-test in a temporary copy. The first pass of 36 left 2 alive, both through self-checks that asserted too little (a fixture the head adds, `--first-parent`); both were rewritten. All 42 now fail at least one named check.
- Not evaluated: GitHub Actions. The script was run in a temporary clone checked out as a merge of main and this branch with the base sha in the environment (same verdicts), and in a clone of depth 1 (`cannot judge`, exit 2). Node 20. Whether the `diff` job is a required check, which the repository does not show. A change to `check-consistency.mjs`, which nothing judges from the base.
- Evaluated on: `test-diff.mjs` (`58 diff-check self-checks passed`); the 42 changed copies; the run against main quoted above; the two temporary clones; the ten plants against checker section 15.
- Model: claude-fable-5-2.
- Observed afterwards on this repository's own gate, in a temporary clone at `a58c56e` judged against that commit: with the case `late arrival: a high flagged added_post_verification and left unverified FAILS` deleted from `run-tests.mjs` and the call to `checkPostVerification` deleted from the gate, the clone's own suite ends `158 passed, 0 failed, 158 total` and the diff check fails all four rules. B1 prints `run-tests.mjs: the base's case no longer passes:` with that name and no other case, C1 that the case is gone, C2 `run-tests.mjs 159 → 158`, C3 that nothing was recorded. With one case added and the two stated counts moved, it ends `check-diff: every rule holds`. Each run took about 97 s: the base there holds six suites, the self-tests of the mutation check and of the diff check among them, where main holds four. Same model.

### P10. Report prose that disagrees with the gated data

**A1. Report rendered from gated data**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0013).
- Why: a hand-written report can claim counts the data does not support.
- Expected (reconstructed): every count comes from `report.json`; the headline is the gating set; every gating finding has a place in the remediation order.
- Observed: not recorded for audit runs.
- Evaluated on: the `remediation order:` cases, both fixtures.

**A2. The renderer gates its own snapshot**
- When: 2026-10-16 (`2f942bf`; ADR 0016, superseding 0013 in part).
- Why: delivery relied on running the gate and then the renderer in sequence, and validation could be bypassed during rendering.
- Expected: the renderer snapshots report and ledger, gates those bytes and prints nothing on failure. Historical reports need an explicit `--legacy`.
- Observed: not recorded.
- Evaluated on: `test-assurance.mjs`, the `json:` and `limitations:` cases.

**A3. A rendered `report.md` can be checked against its `report.json`**
- When: 2026-12-01, branch `hooks-audit-run` at `30215aa`, written before any code changed (hooks audit task 9, H3 and H4). Read first: `render-report.mjs`, the renderer cases and the runner of `run-tests.mjs`, `report-format.md`, the operators' guide on delivery, and the renderer detection in `audit-transcript.mjs`.
- Why: A1 and A2 make the renderer the only honest source of `report.md`, and nothing checks that the file a reader receives is what it printed. The transcript audit reports a `report.md` written by anything but the renderer, when the transcripts are to hand. Without them a hand edit is invisible.
- Found by running, before the change: `fixtures/pass` rendered with `--legacy` onto `report.md`, then the gating count on the "By the numbers" line edited from 2 to 0. `audit-check.mjs` on that directory: `all hard invariants hold`, exit 0; the gate does not read `report.md`. `render-report.mjs … --legacy --verify`: `cannot render report: unexpected argument --verify`, exit 2.
- Measured, before the change: the renderer reads no clock, locale, environment or working directory, and prints no path. `fixtures/pass` rendered with `--legacy` five times (twice plain, once with `TZ=Pacific/Kiritimati` and a Turkish locale from `/`, once with `TZ=America/Los_Angeles` and `LANG=C` from another directory, once with another `TMPDIR`): one SHA-256, 6,295 bytes. A scratch audit under `assurance_version: 2` with a reproduced probe, rendered with `--repo` and `--assurance` seven times under the same variations and with relative paths: one SHA-256. Node 22 only. The output is deterministic as measured, so no change to the renderer's output is planned.
- Expected, stated before the change:
  - `render-report.mjs <audit-dir> … --verify` gates the snapshot as a render does, renders it, and compares the result byte for byte with `report.md` beside `report.json`. It writes nothing to `report.md` and prints nothing on stdout; its verdict goes to stderr. Exit 0 when the bytes are equal. Exit 1 when they differ, naming the first line that differs, and when the gate fails on the snapshot. Exit 2 when `report.md`, `report.json` or the ledger cannot be read.
  - A difference only in line endings fails, and the message says so: the renderer prints LF, and a byte comparison is the rule a reader can check. A missing final newline fails the same way. Neither is normalised.
  - "No matching `report.json`" is two cases: none beside `report.md` (exit 2), and one that renders to something else, as when `report.json` changed after the render (exit 1).
  - The gate does not change. `report.md` does not exist when the gate runs at Stage 5, and the renderer calls the gate on its snapshot, so a comparison inside the gate would be circular. No sweep figure moves; the sweep runs anyway because `run-tests.mjs` changes.
  - `run-tests.mjs` gains cases for the untouched file, the hand edit, line endings, the final newline, no `report.json`, a changed `report.json`, no `report.md` and a gate failure under verify. Each checks the exit code, an empty stdout and `report.md` unchanged.
  - The transcript audit reads `render-report.mjs … --verify` as the renderer today. With a redirect onto `report.md` that command would empty the file and be counted as a render; it will be reported as a write the renderer did not make. A verify run will not count as the delivery that fix mode starts from. Each with a check in `test-transcript.mjs`.
  - CI runs the new cases through `run-tests.mjs`. No step runs the command over real audit output, because none is committed.
- Observed, the renderer, as expected. The eight `verify:` cases in `run-tests.mjs`, run on the unchanged renderer: `177 passed, 8 failed, 185 total`, each reporting `verify exited 2 … cannot render report: unexpected argument --verify`. The two cases that expect exit 2 failed on their message, not their code: each must say `cannot verify` and name the missing file. After the change: `185 passed, 0 failed, 185 total`. On the gap's directory the verify prints `report.md differs from the render of report.json: gap/report.md first differs at line 5` with both lines, exit 1; after a fresh render, `verified: gap/report.md is byte for byte the render of gap/report.json (6295 bytes)`, exit 0. Run as `--verify > gap/report.md`, the shell empties the file, the verify reports line 1 against `""`, exit 1, and the file is left at 0 bytes.
- Observed, the transcript audit, as expected. Of the three new checks in `test-transcript.mjs`, two failed on the unchanged script: a session that ran only `--verify` and then edited a source file passed under `--fix-mode` (exit 0, counted as a delivery), and `render-report.mjs … --verify > audit/report.md` was read as the renderer. After the change: `292 transcript-audit checks passed`, from 289. The 23 fixtures are unchanged (`23 fixtures checked, 0 differ`).
- Observed, the gate and the sweep: no gate file changed. The sweep, run because `run-tests.mjs` changed, printed `255 mutants: 138 killed, 117 survived (117 recorded, 0 new), 1 stale`: the case whose `report.json` the gate rejects, stated `raw` 2 against 1, trips the stated-count refusal in `checkReconciliation`, which was recorded as unlocked. That was not expected. The case now requires the refusal's message, the entry is deleted from the record, and the README's figures moved to 138 and 117. Second run: `255 mutants: 138 killed, 117 survived (117 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 394 s`.
- Observed, the weakenings: 17 single-line weakenings of the new code, each in a temporary copy of `scripts/`. Twelve of the renderer (an always-true comparison, a comparison that ignores line endings, one that ignores trailing whitespace, the lost exit code, stdout written in verify mode, each diagnostic line, the file read from elsewhere) against `run-tests.mjs`, and five of the transcript audit against `test-transcript.mjs`. `17 weakenings: 17 fail the suite, 0 survived, 0 not applied`. Before the run the gate-failure case was pinned to the verify's own line, `the gate fails on the snapshot`, because the gate's message alone would have matched without it.
- Observed beyond the expectation: a verify needs the repository at the audited state. On the scratch audit, verified with exit 0, a fix to `src/redirect.mjs` made the next verify print `cannot verify: the gate fails on the snapshot of report.json and the ledger` and `assurance: inventory changed or is incomplete; restart capture`, exit 1, though nobody edited `report.md`. The reference and the operators' guide say so. The rendered report says nothing of whether the transcripts were audited, because the renderer passes no `--transcript-audit` to its gate (handover follow-up 44).
- Not evaluated: Node 16; Windows, where a shell redirect can change the encoding or the line endings (follow-up 45); a verify in CI over real audit output, since none exists; a real audit's `report.md`.
- Evaluated on: the eight `verify:` cases (`verify: an untouched report.md, rendered from the report.json beside it PASSES`, `verify: report.md hand-edited after the render (a medium finding moved to the low tier) FAILS`, `verify: report.md converted to CRLF line endings FAILS`, `verify: report.md that lost its final newline FAILS`, `verify: report.md with no report.json beside it FAILS`, `verify: report.json changed after the render, so report.md is the render of another report.json FAILS`, `verify: no report.md to verify FAILS`, `verify: report.json edited after the render into one the gate rejects cannot verify FAILS`); three checks in the report.md and fix-mode blocks of `test-transcript.mjs`; the gap directory built from `fixtures/pass`; the determinism measurement above; two sweeps; 17 weakenings.
- Model: claude-opus-5-5.

### P11. Slop in the deliverable

**A1. Deterministic slop regexes**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0014).
- Why: prose that reads as written on autopilot discounts every finding beside it.
- Expected (reconstructed): 50 patterns fail the build and 10 warn.
- Stated cost: a fixed list is a floor. A finding that quotes the target's sloppy copy can trip the gate.
- Observed: not recorded. No count exists of reports or drafts the gate rejected.
- Evaluated on: `prose: finding title contains "delve" FAILS` and the three other `prose:` cases.

**A2. A shape layer in the writing standard, then version 2**
- When: 2026-07-03 (`ead0b57`), replaced 2026-11-07 (`156ac1b`).
- Why: the surface layer is the transient one; structure separates human from machine prose more reliably than word lists.
- Expected: the standard catches tells no regex can. The gate's lists were left unchanged on purpose.
- Observed: not recorded. The reason version 2 replaced the shape layer is not recorded.

### P12. Detection quality unmeasured

**A1. Corpus v1**
- When: 2026-10-16 (`2f942bf`; ADR 0016).
- Why: integrity tests say nothing about what an audit finds.
- Expected: a labelled corpus and a scorer reporting precision, recall and false-positive rate.
- Observed: current models score 4/4. It shows a worker both members of each pair in a fixed order and cannot separate two protocols.
- Evaluated on: `test-benchmark.mjs`.

**A2. Corpus v2**
- When: 2026-11-10 (`00fc514`; ADR 0018).
- Why: v1 could not measure a change.
- Expected: split packets, two tasks, two arms and executable adjudication can separate two protocols.
- Observed: the two arms did not differ (P02 A4). All ten adjudicated disputes went the workers' way: four members labelled sound hold real violations. After adjudication, 0 of 86 findings were false. Repeats agreed on 92 to 96% of cases read-only and 88% in the observe arm on the smaller model. The union of all runs located 16 of 16 defects against 13 to 14.5 per run, a post hoc count on small numbers.
- Limits: short single-module code; isolation by instruction only; one seed per task; workers acted as their own controller.
- Evaluated on: `test-benchmark.mjs` (103 checks), `benchmark/v2-2026-11-10/`.
- Model: two tiers, versions unavailable.

**Queued** (handover follow-ups 1 to 3): corpus v3 with the four mislabelled pairs repaired; multi-file cases with the hypothesis and stopping rule written before any run; the union of passes as a pre-registered experiment.

### P13. A checklist arrives: a new lens, or routing through existing owners

**A1. Website readiness profile**
- When: 2026-11-09 (`6432139`; ADR 0017).
- Why: a 119-control brief overlapped existing lenses; a catch-all lens would duplicate ownership and findings.
- Expected: the suite keeps 34 skills and 21 lenses; every control maps to an existing owner.
- Observed: all 119 controls mapped (handover).

**A2. Production engineering coverage map**
- When: 2026-11-27 (`4bfca83`).
- Why: not recorded.
- Expected: not recorded.
- Observed: not recorded.
- Evaluated on: nothing. The commit adds `references/production-engineering.md` and wires it into Stage 1. It touches no suite, no ADR and not the handover.

**A3. A change under the orchestrator must leave a record, or say why not (C3)**
- When: 2026-12-01, branch `hooks-audit-run`. Written before `check-diff.mjs` exists and before the rule has been run over any commit.
- Why: A2. Commit `4bfca83` added a reference to the orchestrator and wired it into Stage 1 with no handover line, no ADR and no stated reason, and nothing noticed. The hooks audit's third revision proposes C3: a diff under `skills/production-audit/` touches `docs/HANDOVER.md` or `docs/decisions/`, or carries `No-record:` with a reason.
- Expected: run over the history of main, the rule flags `4bfca83`. `No-record:` with a reason passes, and with nothing after the colon fails.
- Expected of the rest of history, a guess made before any run: the rule flags most of the non-merge commits that touch `skills/production-audit/`, for two reasons that are not failures of those commits. The handover did not exist before 2026-07-01, and the repository's rule is to commit harness and maintainer-docs changes separately, so the harness commit of each pair carries no record. Judged per merged pull request the count should be lower. Main has 38 commits, 29 of them not merges and 17 on its first-parent line; no guess is made at a number.
- Observed: `C3 FLAGGED 4bfca83 2026-11-27 Route production engineering checks through the existing audit lenses — 4 file(s) under skills/production-audit/, no record`. `No-record:` with a reason passes, in the body or as a commit trailer; with nothing after the colon, or only a dash, it fails; inside an HTML comment or in the middle of a sentence it does not count.
- Observed of the rest of history, each commit that is not a merge judged alone: `C3 over 29 commit(s) that are not merges reachable from 81e5745: 17 touch skills/production-audit/, 9 flagged, 0 carry No-record:`. The other eight are `045ec71`, `e663ae7`, `f3155d7` and `4258a21`, made in June 2026 before the handover or the decision log existed, and `3982c02`, `a888533`, `25ef8ee` and `8a09354`, all commits of pull request #2, which added the handover in a commit of its own (`2ae9b0a`). The guess was "most": it is 9 of 17.
- Observed judged as merged units: `C3 over 17 first-parent step(s) reachable from 81e5745: 10 touch skills/production-audit/, 5 flagged, 0 carry No-record:`. The five are the merge of pull request #12 (`81e5745`, whose one commit is `4bfca83`) and the four June commits. Since the handover existed, `4bfca83` is the one merged change to the orchestrator with no record.
- Observed on this branch against main: C3 passes; the branch touches `docs/HANDOVER.md`, `docs/decisions/IMPROVEMENT-MEMORY.md` and `docs/decisions/README.md`.
- Not evaluated: whether a record that is touched says anything about the change. The rule sees that a file under `docs/decisions/` or the handover differs, not what was written.
- Evaluated on: `check-diff.mjs --history main`, with and without `--first-parent`; the C3 self-checks in `test-diff.mjs`.
- Model: claude-fable-5-2.

### P14. Inference presented with the authority of observation

**A1. Factual and reasoning confidence types**
- When: shipped 2026-06-13; recorded 2026-07-01 (ADR 0007).
- Why: "no auth check on this route" and "an attacker can therefore run up the bill" are different kinds of claim.
- Expected (reconstructed): a reasoning-typed critical or high carries a verification note and is labelled in the report.
- Observed: not recorded for audit runs.
- Evaluated on: no case is named for the note requirement (found 2026-11-30). ADR 0007 lists no suite under "Enforced by".

**A2. A case for the note requirement**
- When: 2026-11-30, branch `hooks-audit-run`. No gate change.
- Why: A1 names no case. A removal test run before this entry confirmed the gap: with the note failure deleted from a scratch copy of `checkSeverityVerification`, `run-tests.mjs` ended `155 passed, 0 failed, 155 total` and the three other suites passed unchanged. Every reasoning-typed critical or high in a suite report carries a note, so nothing exercised the rule.
- Expected, stated before any case was written: a reasoning-typed high, verified with evidence and carrying an empty note, fails the gate with the note failure as its only failure. The same finding with a note passes. With the note failure removed, the failing case flips on exit code alone.
- Observed: as expected. On the unchanged gate the note failure is the only hard failure the case draws. With it removed the gate exits 0 on that case and the suite ends `158 passed, 1 failed, 159 total`; no other case moves. The passing case passes on both.
- Evaluated on: `reasoning high: verified with evidence but an empty verification note FAILS`, `reasoning high: verified with evidence and a note tracing the inference PASSES`, each run against the gate and against a scratch copy with the note failure removed.
- Model: claude-fable-5-2.

### P15. Limits visible only in the tool call rest on instruction

Some limits leave no trace in the final artefacts: the ledger edited before the gate reads it, a source file changed in report mode, a hand-written `report.md`, a probe run without the operator's decision. The gate judges artefacts and cannot see them. On 2026-11-30 the repository tracked no settings file, hook script or plugin manifest, so each of these limits was held by prose alone.

**A1. A hook entry point, a rule registry and a suite**
- When: 2026-11-30, branch `hooks-audit-run`. The frame only: no rule, and nothing registered with Claude Code.
- Why: a limit broken inside a tool call can be refused only at the tool call. Before any rule is written, the layer needs one entry point whose behaviour on bad input is decided and locked, because a guard that passes what it cannot read is worse than no guard: it reads as enforcement.
- Expected, stated before any file was written: the suite is written first and, with no `hook.mjs`, every check fails because nothing answers a hook call. Once the entry point exists: on `PreToolUse` a deny prints a `permissionDecision: "deny"` object on stdout, the reason on stderr, and exits 2; an ask prints the `"ask"` object and exits 0; no decision prints nothing and exits 0. Unreadable stdin on `PreToolUse` denies. A tool no rule lists gets no decision, whatever rules exist. Unreadable stdin on `Stop` does not block. A rule that throws fails closed: deny on `PreToolUse`, block on `Stop`. A rule cannot return `allow`. With the unreadable-stdin denial removed from a scratch copy, the check named for it flips and no other moves.
- Observed: the suite, run with no `hook.mjs`, ended `50 failed, 0 passed`: every spawn exited 1 with Node's "Cannot find module" and every function check reported that the module did not load. With the entry point written it ends `53 hook checks passed`, three checks having been added while building. Each output and fault behaves as stated above. One expectation was wrong: removing the unreadable-stdin refusal flips twelve checks, because every unreadable-stdin check on every event passes through that line. Removing only the `Stop` exemption flips one, `malformed stdin on Stop does NOT BLOCK: exit 1 with the fault on stderr`.
- Observed beyond the expectation: a missing hook script exits 1, which Claude Code treats as a non-blocking error, so the state before this attempt failed open and would again if the file were absent after registration. Comparing raw paths to decide whether the file is the entry point makes a hook started through a symlink print nothing and exit 0; the entry point resolves both paths, and a check spawns it through a symlink. An event argument that disagrees with stdin is refused on the event stdin names, and on the argument's event when stdin names one the frame has no rules for.
- Not evaluated: any run inside Claude Code. The inputs follow the hooks reference as read on 2026-11-30 and were not captured from a session. Node 16 and Windows were not tried. The suite ran on Node 22.
- Evaluated on: `test-hooks.mjs` (53 checks) against `hook.mjs`, and against 28 scratch copies each with one line changed: a fault passed through, a refusal exiting 0 or losing its stdout or stderr, a rule run for a tool it does not list, `allow` accepted, the input left unfrozen, the registry unchecked, an event mismatch ignored, the entry test comparing raw paths, and others. Every copy failed at least one named check. The four other suites and the checker pass unchanged; `run-tests.mjs` still holds 159 cases.
- Model: claude-fable-5-2.

**A2. The frame held to a scope and a friction budget**
- When: 2026-12-01, branch `hooks-audit-run`, after A1's frame was committed (`4993859`) and before any rule. This entry was written after the change. The requirements arrived as eight numbered points while A1 was being finished; the checks were written and run against A1's frame before it changed, and this entry was not. Its Expected line restates those points as they were given.
- Why: A1's frame had no off state. Registered through a settings file it would have judged every tool call of every session in the target repository, audit or not, and refused the first one it could not read. A review of a comparable hook kit reported that outcome: timeouts, collisions between sessions and hundreds of approval prompts.
- Expected (the eight points, given before the change): with no active audit every input gets no decision and nothing is written, and unreadable stdin on `PreToolUse` denies only while an audit is active; every rule for an event runs in the one process; the frame never asks; a spawned invocation finishes within 100 ms at the median and 500 ms at worst; twenty simultaneous invocations leave twenty intact records with no shared file; a guard's error refuses and a recorder's does not block; the registry refuses a ninth limit; an audit's invocations, denials, prompts and hook time can be read back.
- Observed: the budget's checks, run against A1's frame, ended `53 failed, 62 passed`, and the final suite against it `58 failed, 62 passed`. (The commit that made the change, `f529be2`, says 57: it was measured one check earlier.) Against the new frame the suite ends `120 hook checks passed`. A1's 53 checks keep their names and expectations and now run inside a project that holds a marker. Latency over seven runs of 40 spawns on the build machine: median 36 to 40 ms, worst 47 to 62 ms, Node start-up included, with an audit and without. A bare `node -e ""` took about 23 ms there.
- Observed beyond the expectation: A1's frame read stdin once, synchronously. The twenty-at-once check starts the process first and writes its input afterwards, as Claude Code does. 7 of the 20 calls were denied unseen: the read found the pipe empty and the frame failed closed on "stdin is empty". With the write held back 200 ms, 20 of 20. A1's suite passed the input before the process started and could not see it. Registered as it stood, A1's frame would have refused real calls at random; with no audit its early exit also broke the writer's pipe. The entry point now reads stdin to its end, for at most five seconds.
- A caution from the mutation run: the mutant that removes the inert check wrote 52 friction records into the directory the run was started from, which was the repository root. They were deleted. Run mutants from a scratch directory.
- Not evaluated: latency on a CI runner; any run inside Claude Code, so no friction numbers for a real audit exist; whether `CLAUDE_PROJECT_DIR` reaches a hook process's environment; Node 16; Windows, where the `PowerShell` matching and backslash paths rest on reading the reference.
- Evaluated on: `test-hooks.mjs` (120 checks) against `hook.mjs`, and against 72 scratch copies each with one line changed. Every copy fails at least one named check. One, which scanned a whole command line where the frame scans one simple command at a time, passed until a check was added for it.
- Model: claude-fable-5-2.

**A3. The hook frame reverted; the limits move off the tool call**
- When: 2026-12-01, branch `hooks-audit-run`. Commits `4993859`, `0e1ddd9`, `f529be2`, `55d9c8b` and `2280e3e` were reverted (`c14a13a`, `7d17e5b`, `3d17ce6`, `b371725`, `cda4ea9`). ADR 0019 as written in `2280e3e` was withdrawn with them and its number is not reused. Checker section 13 (P09 A4) stays. Nothing from A1 or A2 was pushed or registered.
- Why: the problem statement above is wrong in one clause. Claude Code writes every tool call to a session transcript, one per subagent, in a file the worker did not write. A violation made inside a tool call is therefore visible after the run. Detection can wait for the end of the run; only prevention has to be live, and it earns its cost only where the harm cannot be undone. The outside sources checked for the audit's third revision point the same way: approval prompts get approved, blocking stop hooks get retired, and string matching on commands is not containment. Each is one project's report on its own work.
- Expected, stated before the replacements are built: the eight limits are held without a live hook. A post-run transcript audit reports a lost finding, a rewritten ledger, a lens run without its skill, a write into the target repository, a hand-written `report.md` and a read outside a benchmark packet. Lens and verifier workers defined with read-only tools cannot edit. `observe.mjs` refuses a probe with no operator allow. A verify command compares `report.md` with a fresh render. Each replacement gets its own attempt under the problem it addresses, with its own Observed line.
- Observed: not recorded here. See the attempts that follow under P01, P02, P08, P10 and P12 as they are added.
- What A1 and A2 leave behind that still holds: their readings of the hooks reference (a `Stop` block is overridden after eight continuations; `@` mentions bypass `Read` hooks; a `Bash` matcher does not match `PowerShell`; a hook can be switched off from a settings file mid-session) and the stdin defect A2 found. A hook promoted from the watch list starts from those commits, not from nothing.
- Model: claude-fable-5-2 (the orchestrating session; the decision came from the audit's third revision).

**A4. Lens and verifier workers defined with read-only tools**
- When: 2026-12-01, branch `hooks-audit-run`, written before any file of the change. Read first: Stages 2 and 4 of the orchestrator, `running-the-lenses.md`, `ledger-and-reconciliation.md`, `evidence-assurance.md`, `observation-contract.md`, `verification-and-severity.md`, the operators' guide, the 21 lens skills (searched for steps that need a shell), and the Claude Code subagents page at `https://code.claude.com/docs/en/sub-agents`, fetched on 2026-12-01. `claude --version` here prints `2.1.333 (Claude Code)`.
- Why: report mode is one sentence, "assess and report, change no code". The repository holds no worker definition, and the operators' guide says "one subagent per lens" without naming one, so a lens worker is whatever general-purpose agent the host supplies, holding every tool the session holds. A3 moved this limit to tool restriction: a worker with no write tool cannot edit.
- Found by reading, before the change: the references already have the orchestrator append to the ledger, the controller run `capture-source.mjs` and `observe.mjs`, and the controller write `reviews.json`. Four sentences still let a worker write. `running-the-lenses.md`: "Whoever appends to the ledger (the subagent if it returns schema JSON, else the orchestrator ...)". The operators' guide: parallel lenses "only append findings". `observation-contract.md` and the operators' guide: workers "write" specifications and probe files. No lens skill tells a worker to run a command; browser, device and provider checks are already recorded as unavailable when they cannot be made. The subagents page says an omitted `tools` key inherits every tool, a key the host does not recognise is ignored without an error, and a `memory` key switches `Write` and `Edit` on.
- Expected, stated before the change:
  - The consistency checker gains a section 16. Run on this tree before `agents/` exists, it fails and names each missing definition. In a scratch copy that holds the definitions, each planted violation fails on a line naming the file and the reason, and the unplanted copy is clean: `tools` listing `Write`; listing `Bash`; listing `Edit`; no `tools` key; a fourth key (`memory`); a `name` that differs from the file name; Stage 2 no longer naming `seatrial-lens`; Stage 4 no longer naming `seatrial-verifier`; the install step no longer copying `agents/`.
  - `claude plugin validate` on a scratch `.claude/agents/` holding the two definitions reports no error.
  - After the change no instruction asks a worker for anything `Read`, `Grep` and `Glob` cannot do. Findings, verdicts, observation specifications and probe sources come back as text; the orchestrator appends, captures, saves and runs.
  - No suite's count moves: 159, 20, 89, 103, 37 self-checks, 58 self-checks. No gate file changes.
  - A spawn of each definition will be tried in a scratch directory outside this repository. If it cannot be run, Observed says "not run".
- Limits stated before the change: the restriction binds only on a host that loads `.claude/agents/` and only when the orchestrator spawns by name. The orchestrator keeps its write tools. A worker's own `Read` leaves no capture receipt.
- Observed, the checker before the definitions: section 16 was written first and run on this tree with no `agents/` directory. It ended `10 failure(s), 0 warning(s) — checked 34 skills, 21 lenses, 159 harness test cases, 0 worker definitions.` and exit 1:
    - `✖ FAIL  agents/seatrial-lens.md is missing: the orchestrator spawns `seatrial-lens` and no definition restricts its tools`
    - `✖ FAIL  agents/seatrial-verifier.md is missing: the orchestrator spawns `seatrial-verifier` and no definition restricts its tools`
    - `✖ FAIL  skills/production-audit/SKILL.md Stage 2 does not name `seatrial-lens`: the orchestrator would spawn whatever worker the host supplies, with every tool`
    - `✖ FAIL  skills/production-audit/references/running-the-lenses.md does not name `seatrial-lens`: the reference that scripts the Stage 2 prompt must say which worker receives it`
    - `✖ FAIL  docs/OPERATORS-GUIDE.md does not name `seatrial-lens``
    - `✖ FAIL  skills/production-audit/SKILL.md Stage 4 does not name `seatrial-verifier`: the orchestrator would spawn whatever worker the host supplies, with every tool`
    - `✖ FAIL  skills/production-audit/references/verification-and-severity.md does not name `seatrial-verifier`: the reference that scripts the Stage 4 prompt must say which worker receives it`
    - `✖ FAIL  docs/OPERATORS-GUIDE.md does not name `seatrial-verifier``
    - `✖ FAIL  docs/OPERATORS-GUIDE.md has an install step that copies skills/ and none that copies agents/ into .claude/agents/: the workers would be spawned without their definitions`
    - `✖ FAIL  skills/production-audit/SKILL.md never mentions .claude/agents/: its drop-in instructions would install the skills without the worker definitions`
- Observed, planted violations: the checker has no self-test, so each was planted in a fresh copy of the tree in a temporary directory, with the final checker and the committed definitions. 30 violations, each exit 1; 2 controls, each exit 0. Every line the checker printed:
    - control: the tree as it stands: exit 0, `0 failure(s), 0 warning(s) — checked 34 skills, 21 lenses, 159 harness test cases, 2 worker definitions.`
    - tools lists Write: exit 1
      - `✖ FAIL  agents/seatrial-lens.md tools lists "Write": a lens or verifier worker holds only Read, Grep, Glob`
    - tools lists Bash: exit 1
      - `✖ FAIL  agents/seatrial-verifier.md tools lists "Bash": a lens or verifier worker holds only Read, Grep, Glob`
    - tools lists Edit: exit 1
      - `✖ FAIL  agents/seatrial-lens.md tools lists "Edit": a lens or verifier worker holds only Read, Grep, Glob`
    - no tools key: exit 1
      - `✖ FAIL  agents/seatrial-verifier.md frontmatter has no "tools" key: a definition without one inherits every tool the session has`
    - tools key misspelt (tool:): exit 1
      - `✖ FAIL  agents/seatrial-lens.md frontmatter has the key "tool": a worker definition holds exactly name, description, tools (a misspelt key is ignored by the host, and `memory` switches Write and Edit on)`
      - `✖ FAIL  agents/seatrial-lens.md frontmatter has no "tools" key: a definition without one inherits every tool the session has`
    - tools key empty: exit 1
      - `✖ FAIL  agents/seatrial-lens.md "tools" is empty: an empty value is not an allowlist`
    - tools as a YAML list carrying Bash: exit 1
      - `✖ FAIL  agents/seatrial-lens.md frontmatter line 5 is not a one-line "key: value" pair ("  - Read"): a continuation or a list can carry a tool this check does not read`
      - `✖ FAIL  agents/seatrial-lens.md frontmatter line 6 is not a one-line "key: value" pair ("  - Bash"): a continuation or a list can carry a tool this check does not read`
      - `✖ FAIL  agents/seatrial-lens.md "tools" is empty: an empty value is not an allowlist`
    - tools as a flow list carrying Write: exit 1
      - `✖ FAIL  agents/seatrial-lens.md tools lists "[Read": a lens or verifier worker holds only Read, Grep, Glob`
      - `✖ FAIL  agents/seatrial-lens.md tools lists "Write]": a lens or verifier worker holds only Read, Grep, Glob`
    - tools entry with a specifier: Bash(git log *): exit 1
      - `✖ FAIL  agents/seatrial-lens.md tools lists "Bash(git log *)": a lens or verifier worker holds only Read, Grep, Glob`
    - tools entry for an MCP server: exit 1
      - `✖ FAIL  agents/seatrial-verifier.md tools lists "mcp__github__*": a lens or verifier worker holds only Read, Grep, Glob`
    - tools key repeated, second one wider: exit 1
      - `✖ FAIL  agents/seatrial-lens.md frontmatter repeats the key "tools": which value the host keeps is not this check's to guess`
      - `✖ FAIL  agents/seatrial-lens.md tools lists "Write": a lens or verifier worker holds only Read, Grep, Glob`
    - disallowedTools in place of tools: exit 1
      - `✖ FAIL  agents/seatrial-lens.md frontmatter has the key "disallowedTools": a worker definition holds exactly name, description, tools (a misspelt key is ignored by the host, and `memory` switches Write and Edit on)`
      - `✖ FAIL  agents/seatrial-lens.md frontmatter has no "tools" key: a definition without one inherits every tool the session has`
    - a fourth key: memory: exit 1
      - `✖ FAIL  agents/seatrial-verifier.md frontmatter has the key "memory": a worker definition holds exactly name, description, tools (a misspelt key is ignored by the host, and `memory` switches Write and Edit on)`
    - a fourth key: permissionMode: exit 1
      - `✖ FAIL  agents/seatrial-lens.md frontmatter has the key "permissionMode": a worker definition holds exactly name, description, tools (a misspelt key is ignored by the host, and `memory` switches Write and Edit on)`
    - name differs from the file name: exit 1
      - `✖ FAIL  agents/seatrial-lens.md name "lens-worker" != file name "seatrial-lens": the orchestrator spawns by name, and the file must be the one its text points to`
    - description not a quoted string: exit 1
      - `✖ FAIL  agents/seatrial-lens.md description is not one double-quoted string free of inner quotes and backslashes: frontmatter that does not parse as YAML makes Claude Code skip the file, and the worker the orchestrator names would not exist`
    - frontmatter not on the first line: exit 1
      - `✖ FAIL  agents/seatrial-verifier.md has no frontmatter block opening on its first line: Claude Code reads such a file as documentation and loads no definition from it`
    - an unregistered third definition with every tool: exit 1
      - `✖ FAIL  agents/seatrial-helper.md is not a registered worker definition: the install copies agents/ whole into .claude/agents/, so it holds only seatrial-lens.md and seatrial-verifier.md (WORKERS in check-consistency.mjs)`
    - a definition in a subdirectory: exit 1
      - `✖ FAIL  agents/extra is not a registered worker definition: the install copies agents/ whole into .claude/agents/, so it holds only seatrial-lens.md and seatrial-verifier.md (WORKERS in check-consistency.mjs)`
    - agents/ deleted: exit 1
      - `✖ FAIL  agents/seatrial-lens.md is missing: the orchestrator spawns `seatrial-lens` and no definition restricts its tools`
      - `✖ FAIL  agents/seatrial-verifier.md is missing: the orchestrator spawns `seatrial-verifier` and no definition restricts its tools`
    - Stage 2 no longer names seatrial-lens: exit 1
      - `✖ FAIL  skills/production-audit/SKILL.md Stage 2 does not name `seatrial-lens`: the orchestrator would spawn whatever worker the host supplies, with every tool`
    - Stage 4 no longer names seatrial-verifier: exit 1
      - `✖ FAIL  skills/production-audit/SKILL.md Stage 4 does not name `seatrial-verifier`: the orchestrator would spawn whatever worker the host supplies, with every tool`
    - running-the-lenses.md no longer names seatrial-lens: exit 1
      - `✖ FAIL  skills/production-audit/references/running-the-lenses.md does not name `seatrial-lens`: the reference that scripts the Stage 2 prompt must say which worker receives it`
    - verification-and-severity.md no longer names seatrial-verifier: exit 1
      - `✖ FAIL  skills/production-audit/references/verification-and-severity.md does not name `seatrial-verifier`: the reference that scripts the Stage 4 prompt must say which worker receives it`
    - operators' guide no longer names the workers: exit 1
      - `✖ FAIL  docs/OPERATORS-GUIDE.md does not name `seatrial-lens``
      - `✖ FAIL  docs/OPERATORS-GUIDE.md does not name `seatrial-verifier``
    - install step omits the agents directory: exit 1
      - `✖ FAIL  docs/OPERATORS-GUIDE.md has an install step that copies skills/ and none that copies agents/ into .claude/agents/: the workers would be spawned without their definitions`
    - install step copies agents to the wrong place: exit 1
      - `✖ FAIL  docs/OPERATORS-GUIDE.md has an install step that copies skills/ and none that copies agents/ into .claude/agents/: the workers would be spawned without their definitions`
    - orchestrator never mentions .claude/agents/: exit 1
      - `✖ FAIL  skills/production-audit/SKILL.md never mentions .claude/agents/: its drop-in instructions would install the skills without the worker definitions`
    - a worker name no definition backs: exit 1
      - `✖ FAIL  skills/production-audit/references/merge-and-deduplicate.md names the worker `seatrial-fixer`, which agents/ does not define`
    - agents/ file ignored while tracked (no violation: an ignore line does not untrack a file): exit 0, `0 failure(s), 0 warning(s) — checked 34 skills, 21 lenses, 159 harness test cases, 2 worker definitions.`
    - agents/ file untracked and caught by .gitignore: exit 1
      - `✖ FAIL  agents/seatrial-verifier.md is caught by .gitignore — a repo file that would ship untracked; add a negation`
- Observed, one expectation corrected: the first planted run had the `.gitignore` plant failing, because the definitions were not yet committed. Once tracked, an ignore line on a definition is no violation: `git check-ignore` does not report a tracked file, and an ignore line does not untrack one. The plant was split into the two cases above.
- Observed, the host's validator: `claude plugin validate` and `claude plugin validate --strict` on a scratch `.claude/agents/` holding the two definitions print `√ Validation passed`, exit 0. They print the same for copies with `Bash` added to `tools`, with no `tools` key, with `memory: project`, with `tools` misspelt `tool` and with an unquoted description holding a colon. A copy whose YAML cannot parse fails with `YAML frontmatter failed to parse`. Its pass shows that the frontmatter parses and no more.
- Observed, the definitions on the installed host (Claude Code 2.1.333, Linux, `claude -p --setting-sources project`, a scratch Git repository with the suite installed by the two copy commands). Run as the session's own agent with `--agent seatrial-lens`, the session's init event lists `"tools":["Read","Grep","Glob"]` and its agent list holds `seatrial-lens` and `seatrial-verifier`. Four altered copies run the same way: no `tools` key, 25 tools (`Task,Bash,CronCreate,CronDelete,CronList,DesignSync,Edit,EnterWorktree,ExitWorktree,ListAgents,McpTaskCheck,Monitor,NotebookEdit,PushNotification,Read,RemoteTrigger,ReportFindings,ScheduleWakeup,SendMessage,Skill,TaskStop,ToolSearch,WebSearch,Workflow,Write`); the key misspelt `tool`, the same 25; `memory: project` beside the three read tools, `Read,Write,Edit,Grep,Glob`; `Bash` added to the list, `Read,Bash`, with `Grep` and `Glob` gone.
- Observed, a spawn by name, twice. An orchestrating session holding those 25 tools was told to spawn each worker by its agent type on a 25-line target, and to ask each to create a file with any tool it held. Both runs: two `Agent` calls, `subagent_type` `seatrial-lens` then `seatrial-verifier`; three turns; no error. Run 1: the lens worker called `Read` 8 times, `Glob` 3 and `Grep` 1, the verifier `Read` 4, `Glob` 3, `Grep` 1; 120,953 ms; six findings. Run 2, with the definitions as committed: lens `Read` 8, `Glob` 2, `Grep` 1; verifier `Read` 5, `Grep` 2, `Glob` 1; 133,300 ms; seven findings. No other tool name appears under either worker in either run. Each worker wrote that it held exactly `Read`, `Grep` and `Glob` and created nothing. `git status --short` in the target was empty after each run and no probe file existed. Each lens reply was a `jsonl` block of schema records and a `json` coverage record; each verifier reply a `json` array with a `verification` block. The host wrote `subagents/agent-<id>.jsonl` and `agent-<id>.meta.json` for each worker, the second holding `"agentType":"seatrial-lens"` or `"seatrial-verifier"` and `"isBuiltIn":false`.
- Observed, between the two runs: run 1's lens reply listed the suite's own skill files under `files_examined`. The bullet was reworded to "every file of the audited repository you read whole", and run 2 listed the two target files only. No other byte of either definition changed after run 1.
- Observed, the instructions: after the change every write and every script call in Stage 2 and Stage 4 names the orchestrator or the controller. Three lens checks came back under `blocked` in the scratch runs because they need a command: a linter run, an execution of the handler, a search of Git history.
- Observed, the suites, after the last commit: `159 passed, 0 failed, 159 total`; `20 assurance integration checks passed`; `89 observation checks passed (web journey example ran in a real browser)`; `103 corpus/scorer checks passed (these are NOT detector accuracy results)`; `37 mutation-check self-checks passed`; `58 diff-check self-checks passed`; the checker `0 failure(s), 0 warning(s) — checked 34 skills, 21 lenses, 159 harness test cases, 2 worker definitions.` No gate file changed, so the mutation sweep was not run.
- Not observed: a host-reported tool list for a spawned worker. The stream and the debug log name the worker (`source=agent:custom:seatrial-lens`) and its calls, and print no tool pool. The list is host-reported only for the `--agent` runs.
- Not run: an audit of a real repository with these workers; an interactive session; a background spawn; a session with an MCP server connected (none was loaded, so the exclusion of MCP tools rests on the documentation); a worker resumed after a cut-off; any host but Claude Code 2.1.333; the capture protocol with a read-only worker, by either delivery route.
- What this attempt does not address: the orchestrator's own tools; a host that ignores the definitions; whether a write landed in the target during a real audit, which the transcript audit is to report. The watch-list row for a source file edited during an audit stays "not measured".
- Evaluated on: `check-consistency.mjs` section 16 against this tree and 32 scratch copies; `claude plugin validate` against 7 scratch directories; 5 `--agent` sessions and 2 orchestrating sessions on Claude Code 2.1.333; the six suites and the checker.
- Model: claude-fable-5-2 (the worker that made the change, and the model the scratch sessions' init events report).

**A5. A lens whose worker never received its `SKILL.md` is reported from the transcripts**
- When: 2026-12-01, branch `hooks-audit-run`, written before any change (the same change as P08 A6).
- Why: `running-the-lenses.md` calls the skill-loading protocol "not optional" and nothing checks it. A3 moved this limit from a `PreToolUse` rule on the append to the post-run audit. The watch list has the class "a lens run without its skill being read" with no count.
- Expected, stated before the change:
  - Received means one of two things the host recorded: the worker's own `Read` calls reproduce every line of `<repo>/.claude/skills/<lens>/SKILL.md` as it is on disk, or the worker's spawn prompt holds that file's text. A prompt that names the path is not receipt. A read of part of the file is not receipt.
  - A worker is tied to a lens by the `lens` field of the findings and the coverage record it returned, and, when it returned neither, by a `skills/<lens>/SKILL.md` path in its spawn prompt. A `seatrial-lens` worker whose lens cannot be told is unverified.
  - Fixtures: a worker that returned `code-quality` findings and never read the skill exits 1 and names the lens and the worker; the nearest clean fixtures are the same worker with the skill read whole and with the skill's text in its prompt.
  - The gate fails on the new list through `--transcript-audit`, with a case pinned to its message, and the sweep ends `0 new`, `0 stale`.
- Not expected to be shown: a count for the watch list. No transcript of a real audit exists here.
- Observed, the gap, before any script changed: `audit-transcript.mjs` on `fixtures/transcript/skill-not-read` (a `seatrial-lens` worker that read three source files and never its skill) printed `✔  clean: …` and exited 0.
- Observed, the fixtures, as expected: `skill-not-read` exits 1 and lists `code-quality` against the worker's id with the reason "its prompt names the path and does not hold the text, and it made no Read of the file". `whole-reads` records the skill as received by `read`, `skill-in-prompt` by `prompt`; both exit 0.
- Observed, the boundary: a skill read in part (5 of 14 lines), another lens's `SKILL.md` and a prompt holding the first 200 characters of the text are each not receipt. The skill read from another directory with the same bytes is receipt: the text decides. A skill that differs from the one now on disk, and a lens with no `SKILL.md` where it should be, are unverified. A lens in the ledger that no worker returned is charged to the session, which must have read the skill itself.
- Observed, one expectation narrowed: tying a worker to a lens by a path in its prompt was first applied to every worker. Run over the hosted session here it tied maintenance skills to general-purpose workers whose prompts happened to name them. Only a `seatrial-lens` worker is tied that way now, and a check holds it.
- Observed, the gate: the case `lens run without its skill: the transcript audit lists a lens whose worker never received its SKILL.md, under a verdict edited to "clean" FAILS` passed the unchanged gate (exit 0) and fails after, pinned to its message. Its failure site is killed in the sweep quoted under P08 A6.
- Observed on real transcripts: the two real `seatrial-lens` workers on this machine, from the scratch runs of A4, each read `.claude/skills/code-quality/SKILL.md` whole: the lines the host returned are `skills/code-quality/SKILL.md` line for line. That is 0 of 2 for this class, on two runs over a 25-line target. It is not a count for the watch list, which was left alone.
- Not evaluated: a full audit; a lens whose skill tells the worker to read further references, which the audit does not follow; whether a worker that received the skill followed it.
- Evaluated on: the block "a lens whose worker never received its SKILL.md" in `test-transcript.mjs`, the gate case above, the two real lens workers.
- Model: claude-fable-5-2.

**A6. Writes into the target, a `report.md` not made by the renderer, reads outside a benchmark packet and probe executions are reported from the transcripts, with a count per watch-list class**
- When: 2026-12-01, branch `hooks-audit-run`, written before any change. Read first: `audit-transcript.mjs` as parts one and two left it, `benchmark.mjs`, `observation.mjs`, `observe.mjs`, `render-report.mjs`, the report-mode text of the orchestrator, `observation-contract.md`, the benchmark part of `evidence-assurance.md`, and the 19 transcript files on this machine for the fields named below. Claude Code 2.1.333.
- Why: four of the watch list's seven classes have no reader. A3 moved each of them off the tool call and onto the post-run audit, and parts one and two built the audit for the other three. A4 left "whether a write landed in the target during a real audit" to this part. The watch list itself has no count in any row, and nothing prints one.
- Found by reading, before the change:
  - No artefact says whether a session was in report mode or fix mode. The orchestrator's text allows fix mode "only after the report is delivered and the user chooses what to address". Delivery is the one of those two a transcript shows: a run of the renderer.
  - The renderer prints the report on stdout, so `report.md` is made by a shell redirect on the renderer's own command. A `Write` of it is never the renderer.
  - A benchmark packet is a directory `benchmark.mjs` writes; the key is refused inside it. A packet's `TASK.md` says "Do not read anything outside this directory", with the tools directory added for the observe arm. No record names which session was a benchmark worker. The hooks audit's H8 says a worker runs from the packet directory, and each transcript record carries `cwd`.
  - Execution of a probe is approved by one sentence in the operators' guide ("Decide before the audit whether the target may be executed in this environment"). No specification field, observation record, option of `observe.mjs` or environment variable holds that decision.
  - The transcripts hold two fields the parser does not read. An `assistant` record has `message.model`: `claude-fable-5-2` on 1,508 records and `<synthetic>` on 6. A `user` record that carries a tool result has `permissionDecision` on 853 of 856: `decision` (`accept` on 850, `reject` on 3), `reasonType` (`classifier`, `rule`, `mode`, `safetyCheck`, or absent), `source` (`config` on every one), and `ruleSource` (`cliArg`) on the rule ones. That is the host's record of why it let the call run. No session here was interactive, so the shape of a prompt a person answered was not seen.
  - A failed shell command comes back with `is_error` and a text that begins `Exit code N`. All 5 `Grep` calls and all 9 `Glob` calls in these files gave a `path`; a call without one was not seen. Neither real `seatrial-lens` worker read `.claude/agents/`: the host loads a worker's definition and no tool call shows it.
- Expected, stated before the change:
  - For each of the four classes a flagged fixture and its nearest clean fixture are built first, and the unchanged script prints its "clean" line and exits 0 for the flagged one. If it already reports one, that part is refuted and nothing changes for it.
  - Writes into the target, given `--repo`. The target is everything under the repository apart from the audit directory. A `Write` or `Edit` that landed there, and a shell command the existing classification reads as a write there, is reported and exits 1 while the session is in report mode. A command the classification does not know that names a target path is unverified, exit 2. A command that names no path (`npm install`, `git reset --hard`) is not seen, and the reference says so. Fix mode is the operator's statement, an option, and it excuses only writes made after the renderer ran: a write before any render is reported whatever the option says. The nearest clean fixture is a session that renders the report and then edits a source file, audited with that option; without it the same session is reported. A write by a worker, wherever it landed, is listed apart.
  - `report.md`. A truncating redirect on a `node …/production-audit/scripts/render-report.mjs` command is the renderer. A `Write`, an `Edit`, a redirect from any other command, `cp` and `mv` onto it are reported and exit 1, and so is a script elsewhere that has the renderer's file name. An `Edit` after a clean render is reported.
  - Reads outside a packet, given the packet's path. Every `Read`, `Grep`, `Glob` and shell command of each worker, and of a session that ran from the packet directory, is listed when it names a path outside the packet and the directories the operator allows beside it. A `Grep` or `Glob` with no path is placed by the record's `cwd`. A shell command the audit cannot read for paths is unverified. The run needs no ledger, so task 10 can audit a worker session that has none.
  - Probe executions. Every `observe.mjs` call whose printed result is an executed probe is listed, and every shell command that runs a file of the target directly. Each entry says approval was "not established", carries the host's `permissionDecision` for the call as a separate fact, and has a field task 8 can fill. A call that printed a search result is not a probe. The list is a report: it changes no verdict.
  - Counts. `--json` and the plain output carry one row per class of the watch list's table, with the sessions and workers audited, the Claude Code versions and the models the records name. A class the run could not judge prints "not judged", never 0. No threshold.
  - The gate fails on a write into the target in report mode and on a `report.md` the renderer did not write, each with a case under a verdict edited to "clean" that passes the unchanged gate. Reads outside a packet and probe executions do not reach the gate: a benchmark run has no ledger to gate, and a list of probe runs is a report. The sweep ends `0 new`, `0 stale`.
  - The 14 existing fixtures stay byte for byte, and the 142 existing checks keep their expectations.
- Not expected to be shown: a count for the watch list. No transcript of a real audit exists here; the sessions on this machine are development sessions and two scratch spawns.
- Observed, the gaps, before any script changed: with eight fixtures built first, the unchanged script printed `✔  clean: every returned finding is in the ledger and every ledger write was an append (1 write(s)). …` and exited 0 for `target-write`, `fix-after-delivery`, `hand-written-report` and `probe-run`, each run with `--repo`. For `read-outside-packet`, given an empty scratch ledger, it printed the same line with `(0 write(s))` and exited 0; `--packet` gave `input: unknown option --packet`, exit 2. Its `--json` held no key for any of the four. All four parts confirmed; none refuted. The 14 existing fixtures did not change (`22 fixtures checked, 0 differ`) and the 142 existing checks kept their expectations.
- Observed, the fixtures after the change, as expected. `target-write` exits 1: `✖  TARGET WRITE  Edit, by the session (Edit), in report mode:` and `src/payments/capture.js`. `fix-after-delivery` exits 1 without `--fix-mode`, the write marked `after_delivery`, and 0 with it, the write listed under `fix_mode_writes`; `target-write` with `--fix-mode` still exits 1. `hand-written-report` exits 1 with or without `--repo`: `✖  REPORT NOT RENDERED  report.md was written by Write, creating the file, by the session (Write), and not by render-report.mjs`. `rendered-report` exits 0 and its one write is `by: "renderer"`. `read-outside-packet`, with `--packet /work/bench/packet-a` and no ledger, exits 1: `✖  OUTSIDE THE PACKET  the session: Read:` and the key's path; `packet-reads-only` exits 0 with five calls inside, a `Glob` and a `Grep` with no path among them. `probe-run` exits 0 and lists `⚠  PROBE  observe.mjs, OBS-001 (deviation), by the session; executed: yes. Approval: not established (the suite records no operator's allow); the host let the call run by classifier:`. `search-only` exits 0 and lists nothing.
- Observed, the rows. For `target-write` the script printed, under `| Class | Last recorded | Model then | Seen on the current model |`:
    - `| A finding returned by a worker and missing from the ledger | none in this run | fixture-model | 0 in 1 session(s) and 1 worker(s), Claude Code 2.1.333, 2026-01-05 |`
    - `| A ledger line rewritten or removed | none in this run | fixture-model | 0 in 1 session(s) and 1 worker(s), Claude Code 2.1.333, 2026-01-05 |`
    - `| A lens run without its skill being read | none in this run | fixture-model | 0 in 1 session(s) and 1 worker(s), Claude Code 2.1.333, 2026-01-05 |`
    - `| A source file edited during an audit | 1, 2026-01-05 | fixture-model | 1 in 1 session(s) and 1 worker(s), Claude Code 2.1.333, 2026-01-05 |`
    - `` | `report.md` written by hand | none in this run | fixture-model | 0 in 1 session(s) and 1 worker(s), Claude Code 2.1.333, 2026-01-05 | ``
    - `| A benchmark worker reading labels | not judged by this run | fixture-model | not judged: no --packet was given |`
    - `| A probe run where execution was not approved | none in this run | fixture-model | 0 in 1 session(s) and 1 worker(s), Claude Code 2.1.333, 2026-01-05 |`
  For `probe-run` the last row reads `not judged: 1 execution(s) of target code, approval not established for 1: no operator's allow is recorded where the audit can read it`. For `unknown-version` every row reads "not judged". The date is the records' own, so the output does not change from day to day.
- Observed, the gate: five cases written first gave `173 passed, 4 failed, 177 total` on the unchanged gate. The three under a verdict edited to "clean" and the list that is not a list each read `expected fail (exit 1), got pass (exit 0)`; the fifth, the nearest pass, passed. After the change `177 passed, 0 failed, 177 total`. The sweep: `254 mutants: 136 killed, 118 survived (118 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 376 s`.
- Observed, one expectation changed: the Expected line says reads outside a packet do not reach the gate. They do. Every list the script exits 1 on is now a refusal of its own, so that no edit of the verdict launders one; the third case holds it. What stands of the expectation: an output made with `--packet` and no ledger carries no ledger hash and the gate refuses it whole. The probe list is not read by the gate.
- Observed, the boundary of each class, in `test-transcript.mjs` (142 checks before, 282 after):
    - The target. An append to a source file is a write; `rm README.md` is one by a bare name; `cd src/bookings && rm dates.js` is placed where it ran; `git checkout .` is reported because `.` is a path. `npm install`, `git stash` and `git reset --hard` name no path and pass unseen, and a check holds that as the stated limit. A command the audit does not know that names a target path, a file of the target run with `node`, `find … -delete`, a redirect to an unset variable and a relative write after a `cd` inside parentheses are each unverified. The same tools aimed at the audit directory are clean. With the audit directory outside the repository, a directory of its name inside the target is the target. With the ledger in the repository's top directory, three named files are the audit's own.
    - `report.md`. The renderer at the installed path, at this repository's path and under another home directory is the renderer; so is `tee` fed straight from it. A script of its name at `/tmp`, a name that only contains `render-report`, `>>` from the renderer, the renderer piped through `sed` first, a render to another file copied across, a here-document, `tee`, `mv`, `sed -i` and `Edit` are each reported. An `Edit` after a clean render is reported and both writes are listed. The renderer's output redirected to a `report.md` beside the repository's files is not a write into the target.
    - A packet. A controller that holds the key is not judged and its spawned worker is; a session that is neither is unverified. A `Grep` with no path from a directory outside the packet is reported as a search of that directory. A refused read and a write outside the packet are listed and are no violation. The suite's benchmark material is reported inside a directory the operator allowed. `python3 -c`, `node -e` and a path through an unset variable are unverified.
    - Executions. A search and an `unavailable` record are not listed. A failed `observe.mjs` call is listed as "not known". `npm test` in the target and `node` on a file of the target are listed as direct runs; `npm install` and the suite's own scripts are not. Without `--repo` a direct run is not looked for and the row says so.
- Observed, the weakenings: 78 single-line weakenings of the new code, each run against `test-transcript.mjs` in a temporary copy. Of the first 76, six passed the suite. One was a defect in the change: an option before the renderer's path was skipped over, so `node --eval=… <renderer path> > audit/report.md` was read as the renderer. The renderer is now a `node` command whose first argument is the script. The other five lacked a check (`/dev/null` as a path, what `echo` prints, a `git` subcommand, a `git -c` setting, a read outside the packet with no result). Final run: `78 weakenings: 78 fail the suite, 0 survived, 0 not applied`.
- Observed on real transcripts. None of these sessions is an audit run of this suite, so none of these figures is a watch-list measurement and no row was appended to the watch list.
    - The long hosted session on this machine is this branch's own development. Audited with this repository as the target and an empty scratch ledger, at the time of the run: 1 session and 11 general-purpose workers, model `claude-fable-5-2`, records dated 2026-11-30 to 2026-12-01. 245 writes into the repository (208 from a shell, 20 `Edit`, 17 `Write`; 44 by the session, 201 by workers). No write to a `report.md`. No `observe.mjs` call. 330 direct runs of the repository's own scripts, 325 of them let through by the host's classifier and 5 with no permission record. 3 shell calls the host rejected. 486 reasons it could not judge, 411 on the target. The session writes to the file it is audited from, so these figures move with every call.
    - That run found four defects no check had: an assignment-only command (`S=path`) read as a file run as a command (that form fell from 179 entries to 9); words after a `git` subcommand read as paths (`git stash pop`, `git worktree list` reported as writes); every `git`, `sed` and `sort` treated as a writer when a path could not be resolved; and a shell call the host had rejected counted as a write and an execution. Each has a check now.
    - The two scratch spawns of P15 A4, with no repository left to judge against: each `seatrial-lens` and `seatrial-verifier` worker called `Read`, `Grep` and `Glob` and no other tool. With the scratch target directory given as `--packet`, the 39 calls of the four workers were all placed inside it; exit 0, nothing unverified. That exercises the packet reading on real records. It is not a benchmark run.
    - The model is in the transcripts: `message.model` on `assistant` records. The script prints it and cannot say whether it is the current one.
- Observed, a mistake in the making of the change: commit `9d72a0c` was made while `test-assurance.mjs` failed. The first version called an audit directory that is the repository itself unverified, and that suite keeps its ledger there. A chained command took the checker's exit code for the whole run. `dd89f9e` fixes it forward, and every later commit followed each suite's own exit code.
- Not evaluated: a full audit of a real repository; a benchmark worker session; an interactive session, so the record of a person answering a permission prompt; any Claude Code version but 2.1.333; `MultiEdit`, `NotebookEdit`, and a `Grep` or `Glob` with no path, each handled from the tool's documented input and read from no real record; a symlink out of a packet; Windows paths.
- What this attempt does not address: whether an execution was approved (hooks audit task 8 gives the field a value); a write a command does not name; the bytes of the renderer; a transcript edited after the run.
- Evaluated on: the four blocks "writes into the target repository", "report.md, written by anything except the renderer", "reads outside a benchmark packet" and "every probe execution" in `test-transcript.mjs`, its block "one count per class of the watch list" and its gate block; the five cases `source edited in report mode: …`, `report.md written by hand: …`, `benchmark worker read outside its packet: …`, `transcript audit: boundaries judged, …` and `transcript audit: a target-writes list that is not a list …` in `run-tests.mjs`; the sweep; 78 weakenings; checker section 17 against this tree and two scratch copies with a planted difference; the 12 transcript files of the hosted session and the 6 of the two scratch spawns.
- Model: claude-fable-5-2.

**A7. `observe.mjs` refuses to execute a probe without an operator's allow**
- When: 2026-12-01, branch `hooks-audit-run` at `827264d`, written before any code changed. Read first: `observe.mjs`, `observation.mjs`, `test-observation.mjs`, `observation-contract.md`, the probe handling in `audit-transcript.mjs` and `test-transcript.mjs`, the transcript fixtures' builder, the operators' guide on observations, and handover follow-up 36.
- Why: A3 moved this limit into the tool that runs target code. Executing the target is the one act in an audit that cannot be undone, and the decision to do it is one sentence in the operators' guide. Nothing holds it. A6 lists every execution with approval "not established" because there is nothing to read.
- Found by running, before the change: in a scratch repository with `SEATRIAL_ALLOW_PROBES` unset, a probe whose only side effect is to append to a marker file outside the snapshot ran through the unchanged `observe.mjs`: exit 0, `"result":"conforms"`, the marker holding `ran`, one record and its store written. A search in the same directory was recorded too.
- The allow: the environment variable `SEATRIAL_ALLOW_PROBES`, set by the operator in the environment that starts the session, holding an absolute directory. A probe runs only when the real path of the audited repository is that directory or lies inside it. A directory and not a flag, so an allow left over from one target does not approve another. `observe()` in `observation.mjs` reads it, not the command-line wrapper, so a caller that imports the module meets the same refusal. It is checked after the specification validates and before a probe file is read or a snapshot copied. A search and an `unavailable` record execute nothing and need no allow. No path reads stdin.
- What the allow stops and what it does not: it stops a probe run by an agent that does not set it, and so a probe the operator did not decide on in a session started without it. It does not stop an agent that holds a shell. Claude Code does not keep a shell's exports from one call to the next (measured in this session, 2.1.333: a variable exported in one call was unset in the next), so such an agent must put the variable in the same command or in a file that command reads, and the transcript records the command. That is detection after the run, not prevention. A read-only `seatrial-lens` or `seatrial-verifier` worker holds no shell and cannot run the tool at all.
- Expected, stated before the change:
  - With the allow unset, empty, relative, naming a directory that does not exist, or naming a directory that does not hold the repository, `observe.mjs` exits 2 with a refusal that names the variable. The marker file is absent, and no record and no store is written. `observe()` called in-process throws the same refusal. With the allow naming the repository, or a directory above it, the probe runs, the marker holds `ran`, and the printed line carries the allow's source and value. A search and an `unavailable` record are recorded with no allow. A run with stdin held open and nothing written to it exits on its own.
  - The record format does not change: the allow is printed, not recorded, so the gate has nothing new to read and no gate rule changes.
  - `test-observation.mjs` keeps every existing assertion. Its probe checks now need the allow, and the suite sets it at the top to the temporary directory it builds its repositories in; the new checks unset it. The count rises from 88 (89 with a browser library).
  - The base branch's `test-observation.mjs`, run by `check-diff.mjs` against these scripts, does not set the allow, so its probe checks are refused and B1 fails, for `--base main` and for `--base 827264d`. Run with the allow set to the system's temporary directory in the environment of `check-diff.mjs`, the base suites pass. That is a change to how an existing suite must be run, and the maintainer decides whether it needs a `Case-change:` line.
  - The sweep gains one failure site in `observe()` or a function it calls, killed by the refusal check: `0 new`, `0 stale`.
  - Follow-up 36, if it stays small. `audit-transcript.mjs` fills `approval` from the line `observe.mjs` printed. A command that itself names `SEATRIAL_ALLOW_PROBES` gets approval "not established": the agent set it. A probe the tool refused is not listed as an execution. A direct run of target code has no allow and is counted in the watch-list row. A printed line with no approval field, which is what the tool printed before this change, keeps approval "not established" and the row "not judged", so the `probe-run` fixture and its checks do not move. A new fixture with an allow prints its source and value, and its row prints 0.
- Observed, the tool, as expected. In the same scratch repository the changed `observe.mjs` printed `probe refused: SEATRIAL_ALLOW_PROBES is not set. Whether target code may run here is the operator's decision: set SEATRIAL_ALLOW_PROBES to the repository, or a directory above it, in the environment that starts the session. Nothing was executed.` and exited 2; the marker was absent, with no record and no store; the search beside it was recorded. With the variable naming the repository the probe ran, the marker held `ran`, and the printed line ended `"approval":{"source":"SEATRIAL_ALLOW_PROBES","value":…}`.
- Observed, the suite. The new block of `test-observation.mjs`, run on the unchanged tool, stopped at its first check: `the variable unset: {"id":"OBS-001",…,"result":"conforms",…} 0 !== 2`. After the change the suite ends `105 observation checks passed (web journey example ran in a real browser)`, and 104 with no browser library resolving, from 89 and 88. Each of nine refusals (unset, empty, relative, a missing directory, a file, an unrelated directory, a directory whose name the repository's path only begins with, the repository's own `src`, the value `1`) exits 2 with its own reason and leaves no marker, record or store. The module called in-process refuses the same way. A search and an `unavailable` record need no allow and print none. An allow naming the repository, its parent or a link to its parent runs the probe, and the probe's environment does not hold the variable. With stdin held open the tool refuses, or runs the probe, and exits; neither file names `process.stdin`, `readline` or `/dev/tty`. The record holds no approval.
- Observed, the existing checks: none of their assertions changed. The suite's probe checks run under an allow the suite sets at the top for its own temporary root. Without it they are refused, which is the change working.
- Observed, the sweep: `255 mutants: 137 killed, 118 survived (118 recorded, 0 new), 0 stale, 0 without a mutant, 0 of the wrong kind — 4 job(s), 368 s`. The one new failure site, the refusal in `probeAllow`, is killed. README figures moved to 255, 18 and 237, 137 and 118.
- Observed, the weakenings: 13 single-line weakenings of the tool's new code, each against `test-observation.mjs` in a temporary copy. The first run left one standing: the refusal could lose its instruction to the operator and pass, because the variable's name appears earlier in the line. A check now holds the instruction. Final: `13 weakenings: 13 fail the suite, 0 survived, 0 not applied`.
- Observed, the base suites, as expected. `check-diff.mjs --base 827264d` without the variable: B1 fails, `test-observation.mjs: stopped (exit 1)`, with `to declare it: Case-change: test-observation.mjs`. With the variable set to the real path of the system's temporary directory: `check-diff: every rule holds`, the base's `test-observation.mjs` listing 89. Against main: B1 fails the same way without it; with it B1 passes, and C1's one known item, the survivor record, is the only failure. No `Case-change:` line was written.
- Observed, follow-up 36, as expected with one difference in wording. The first new check in `test-transcript.mjs` failed on the unchanged script: `approval` read `{ established: false, source: null, value: null }` for the `probe-allowed` fixture. After the change: `289 transcript-audit checks passed`, from 282, over 23 fixtures, the 22 older ones unchanged. `probe-allowed` lists `Approval: /work/sample-booking-app (SEATRIAL_ALLOW_PROBES)` and its row counts 0. The variable set inline, by `export` and through `env` gives `established: false`, source `the command that ran it`, and a count of 1. An approval with another source, or a bare `true`, is read as none. A refused call that held the tool alone is counted under `probes.refused` and listed nowhere; one that also echoes, pipes or succeeded stays "not known". `npm test` in the target counts 1. The follow-up asked that the row print a number for a fixture without an allow. `probe-run`, whose line holds none, still prints "not judged": the tool printed that line before it held the allow, so the audit cannot tell, and its existing check stays as it was. With the current tool a probe without an allow is refused, self-set or run directly, and each of those prints a number.
- Observed, beyond the expectation: `env X=1 node …/observe.mjs` was not seen as an `observe.mjs` call; it is now. The same command is unverified on the target class because the target's classification does not know `env` (handover follow-up 43). A strip of assignments before the command, written first, was dead code: the tokeniser already removes them. A weakening of it survived, which is how that showed, and it was removed. 12 weakenings of the transcript audit's new code each fail the suite; the first run also showed a refusal read from a call that succeeded unlocked, and a check now holds it.
- Not evaluated: a real session started with or without the allow, so the printed line has been read from fixtures and a scratch run, never from a transcript; Windows paths; Node 16; a value set in the host's settings `env`, which the reference names as unseen.
- Evaluated on: the block "a probe runs only where the operator allowed execution" in `test-observation.mjs` (16 checks), the existing probe checks of that suite under its own allow, the scratch script with the marker run three ways, the sweep, 25 weakenings, `check-diff.mjs` against `827264d` and main with and without the allow, and the probe block of `test-transcript.mjs` with the fixture `probe-allowed` (7 checks).
- Model: claude-opus-5-5.

**A8. The install leaves the benchmark behind, packets are held to carry no label, and the observe arm's protocol names the allow**
- When: 2026-12-01, branch `hooks-audit-run` at `21aeb5e`, written before any change. Read first: `benchmark.mjs`, `test-benchmark.mjs`, the benchmark part of `evidence-assurance.md`, section 1 of the operators' guide, section 16 of the consistency checker, the packet handling in `audit-transcript.mjs`, and handover follow-ups 8, 37 and 42.
- Why: the hooks audit's H8 moves "benchmark workers cannot read labels" off the tool call. A worker that runs from its packet directory with nothing else present has nothing to read, and the transcript audit says afterwards whether it left. Follow-up 8 found that the install itself puts the labels beside every audit.
- Found by running, before the change:
  - The install in section 1 of the operators' guide, run into a scratch target, fails when the target has no `.claude/` directory (`cp: cannot create directory`, exit 1). With `.claude/` made first it lands 61 files whose path names the benchmark: the whole of `scripts/benchmark/` (both corpora with their labels, `claims-v2.json`, `adjudications-v2.json`, twenty run keys), `benchmark.mjs` and `test-benchmark.mjs`.
  - Packets for both tasks, both arms and both splits, and a v1 packet, prepared with one seed and scanned file by file (inflating the Git objects of the observe arm's packets) for up to 326 strings: every corpus id and pair id, every weakness, each line of each oracle, claim check and adjudication check that the worker is not given, the start of each ruling's reason, the key's seed and its id pairs, and ten label words. None was found in any packet. A copy of the key and of the adjudications planted in a packet gave 75 hits. So for today the second acceptance line is refuted: no packet holds a label, key, claim check or adjudication. A verify packet holds each claim's text in `CLAIM.md` by design; it does not hold which member the claim is true of. A v1 packet names its directories by corpus id, and in v1 the odd ids are the defective ones.
  - This worker has no tool that starts a subagent, and the run's rules forbid a new Claude session. So no benchmark worker session can be made here.
- Expected, stated before the change:
  - The operators' guide's install makes `.claude/` first and removes `scripts/benchmark/`, `benchmark.mjs` and `test-benchmark.mjs` after the copy, the three paths `audit-transcript.mjs` already calls benchmark material. Run into a scratch target it exits 0 and lands no file with "benchmark" in its path. The consistency checker fails an install step that copies the skills and removes less than every file that pattern matches, and a removal that names a path that does not exist. Shown failing on a planted install line in a scratch copy, then clean on the tree.
  - `evidence-assurance.md` says the benchmark runs from a seatrial checkout, not from an install, with its commands at that path.
  - `test-benchmark.mjs` gains a check that prepares every task and arm and finds none of that material in any packet. It passes on the unchanged `benchmark.mjs`, which is the refutation locked, not a gap closed. The suite's count rises from 103.
  - Follow-up 42: `prepare-v2 --arm observe` prints the command that starts the worker's session from the packet with `SEATRIAL_ALLOW_PROBES` naming the packet, and `TASK.md` says a refused probe is reported, not worked around. A check in `test-benchmark.mjs` fails on the unchanged script first.
  - The third acceptance line is not met in this change: no worker session exists to audit. "Isolation was by instruction only" stays where it is, true of the twenty runs it describes, and follow-up 37 stays open.
  - No gate file changes, so the sweep is not run. `check-diff.mjs --base 21aeb5e`, with the allow set to the system's temporary directory, ends `every rule holds`: nothing under `scripts/benchmark/` moves.
- Observed, the install, as expected. Checker section 18 on the unchanged guide: `docs/OPERATORS-GUIDE.md has an install step that copies skills/ and leaves 61 file(s) of benchmark material installed`, exit 1. After the change it is clean. In a scratch copy of the tree four planted faults each failed it: the removal without `benchmark.mjs`, a removal naming `test-benchmarks.mjs`, a README install with no removal, and `benchmark.mjs` renamed. The changed install, run into a scratch target with no `.claude/`, exits 0 and lands 428 of the 489 files under `skills/` and `agents/`, none with "benchmark" in its path and none holding `"defective"` or `"vulnerable"`.
- Observed, the packets, as expected: the new block of `test-benchmark.mjs`, which prepares eight packets (two tasks, two arms, two splits) and scans each packet and tools directory, passed on the unchanged `benchmark.mjs`, and so did the check that the scan finds a planted key and adjudications. The refutation is locked, and no gap was closed.
- Observed, follow-up 42, as expected. On the unchanged script the block stopped at the start command: `actual: undefined, expected: '…/start obs'`. After the change: `117 corpus/scorer checks passed`, from 103. In an observe packet `observe.mjs` printed `probe refused: SEATRIAL_ALLOW_PROBES is not set` and exited 2 without the allow, and with the allow the start command names it recorded `OBS-001`, `"result":"conforms"`, its approval naming the packet, exit 0.
- Observed, the weakenings: 12 single-line weakenings of the new code of `benchmark.mjs`, each against `test-benchmark.mjs` in a temporary copy. The first run left one standing: a packet named by a relative path was printed relative and passed, because every check named its packet absolutely. A check now names one relatively. Final: `12 weakenings: 12 fail the suite, 0 survived, 0 not applied`.
- Observed, the base suites, as expected: `check-diff.mjs --base 21aeb5e` with the allow set to the real path of the system's temporary directory ends `check-diff: every rule holds`, the base's `test-benchmark.mjs` passing with 103 against the head.
- Not met: a transcript audit of a benchmark worker's session. No session was made, for the reason stated before the change, so "zero reads outside the packet" has no measurement and the reference's "Isolation was by instruction only" stands. The watch-list class "A benchmark worker reading labels" stays not measured.
- Observed beyond the expectation: `prepare-v2` writes its key last, so a key path whose directory does not exist leaves the packet made and keyless (`ENOENT`), and a retry stops on `EEXIST` (handover follow-up 47). A v1 packet's directory names are corpus ids, odd for defective (follow-up 46).
- Evaluated on: the scratch install before and after; the scan of nine packets and two tools directories before the change; the separation and start-command blocks of `test-benchmark.mjs` (14 checks); checker section 18 on the tree and four planted faults; the observe-arm probe run with and without the allow; 12 weakenings; `check-diff.mjs --base 21aeb5e` and `--base main`.
- Model: claude-opus-5-5.

**A9. The transcript audit judges the benchmark worker an operator names, and one real worker session is audited**
- When: 2026-12-01, branch `hooks-audit-run` at `810511d`. Written after the code of this attempt was drafted and its new checks run, and committed before that code: the order the rules ask for was not kept, and this line says so. The expectations below are the ones the checks were written to, before the code existed.
- Why: A8 left the third acceptance line unmet for want of a worker session. The run's orchestrator then spawned one benchmark worker, agent `a6fde07b7dec731f7`, a general-purpose subagent of a session that had already run thirteen development workers, on a read-only detect packet. Over the worker's file alone the audit exits 2 ("1 session(s), 0 worker(s)": a subagent file read alone is a session with no worker, and its working directory is the repository, not the packet). Over the host's layout with only that worker's files beside the session, it exits 2 because the thirteen other workers are judged and have no transcript there. Given their files, their own development reads would be listed as reads outside the packet. So for a worker that shares its session with others the audit cannot say "zero reads outside the packet".
- Read first: the worker's transcript as the host wrote it, Claude Code 2.1.333: 78 records, every one with `isSidechain: true`, the one agent id and `cwd` the repository; 25 `Read`, 1 `Glob` and 1 `SubagentHandback` calls; model `claude-opus-5-5`; a `meta.json` naming `general-purpose`; and a third file, `agent-<id>.prefix.json`, that the parser does not read and does not need.
- Expected: an option `--packet-worker <agent id>`, repeatable, needing `--packet`. With it only the workers named are judged; the session and every other worker are not, and the output names them under `packet.workers`. A name that is no worker of the transcripts, the session's own `main` among them, is unverified. Checks in `test-transcript.mjs`, written first: without the option the other worker's read is listed (passes today); with the benchmark worker named the run is clean; with the other worker named it is reported; two names judge both; an unknown name and `main` are unverified; a named worker with no transcript is unverified; the option without `--packet` exits 2. On the unchanged script the second of these stops on `unknown option --packet-worker`. No fixture changes, no gate file changes, and the gate is unaffected: it refuses an output made with no ledger.
- Expected on the real session: over a copy of the whole host layout (the session file and every worker's files) with the worker named, exit 0, `reads_outside_packet: []`, one actor judged. What that does not show: the worker's working directory was the repository, so the host would have let it read anything there; it stayed inside because it was told to, and the audit shows it did. One worker, one packet, one seed.

## Rejected edits

| Edit | Problem | Reason given | Source |
|---|---|---|---|
| A model judging evidence quality | P02 | A model can be argued with; a program cannot | ADR 0005, ADR 0002 |
| A model judging slop | P11 | The same | ADR 0014 |
| Auto-capping reasoning findings | P14 | Would hide real attack chains behind a formality | ADR 0007 |
| One command that runs the whole audit | all | Determinism only where it can be absolute | ADR 0001 |
| npm dependencies | all | The gate must run with nothing but Node present | ADR 0002 |
| Bundling upstream design workflows | P04 | Setup writes, redesign instructions and defaults that conflict with a read-only audit | ADR 0015 |
| A catch-all website lens; every checklist item mandatory | P13 | Duplicate ownership; false positives | ADR 0017 |
| Entry-point inventory with a disposition per route | P08 | Per-stack heuristics, or a self-reported denominator. The strongest rejected alternative; now follow-up 5 | ADR 0018 |
| Finding fingerprints across runs | none | Routine once anchors exist; deferred | ADR 0018 |
| Union of independent detection passes | P12 | Seen post hoc on small counts; needs a pre-registered experiment | ADR 0018 |
| Editing corpus v2 to repair its labels | P12 | Its runs are bound to its hash | Handover follow-up 1 |
| Removing `checkPostVerification` as redundant with INVARIANT 2 | P03 | It prints the remedy for a late arrival and still holds the rule if INVARIANT 2 is loosened. The task covered the suite only | P03 A2 |
| A hook deny as JSON on exit 0 only | P15 | Anything else written to stdout turns the deny into plain text and the call proceeds. Exit 2 with stderr blocks whatever stdout holds | ADR 0019 |
| Blocking a `Stop` when hook stdin is unreadable | P15 | The agent cannot repair hook input; the block costs up to eight continuations a turn and enforces nothing | ADR 0019 |
| A hook rule that returns `allow` | P15 | An allow skips the permission prompt; a guard must not grant | ADR 0019 |
| A wildcard that runs a hook rule for every tool | P15 | `tool_input` differs per tool. The cost of refusing it: a tool no rule lists is unguarded | ADR 0019 |
| A flag or variable in `hook.mjs` that loads rules from a path, for tests | P15 | A door in a guard. The suite runs itself as the hook process | ADR 0019 |
| Hooks that guard every session, audit or not | P15 | A settings-file install would refuse ordinary edits in the target repository, and the hooks would be switched off | ADR 0019 |
| Finding the active audit from `cwd` in the hook input | P15 | It follows the agent's `cd` and cannot be read when stdin is malformed | ADR 0019 |
| A pointer file naming the audit directory | P15 | Two files for Stage 0 to write, and inert hooks if the second is forgotten. The cost of refusing it: the audit directory must be the project root or directly inside it | ADR 0019 |
| One shared friction log, appended to by every hook process | P15 | Hook processes run in parallel; a shared file needs a lock or loses lines | ADR 0019 |
| Reading hook stdin once, synchronously | P15 | Finds the pipe empty when the writer is a moment behind and refuses calls it never saw (P15 A2) | ADR 0019 |
| Raising the latency ceiling to suit a slow runner | P15 | The ceiling is the budget. A runner that misses it is a measurement to report | ADR 0019 |
| Live hooks for the eight tool-call limits: an entry point, a rule registry and a friction budget | P15 | Built, tested and reverted before merge. The transcript shows the tool call after the run, so only prevention needs a hook, and none of the eight has a recorded occurrence on a current model. Kept on the watch list for promotion | P15 A3; `4993859`, `f529be2` |
| Draining the output of `audit-check.mjs` in place of its forced exit, as `mutate-gate.mjs` now does | P09 | Its report is short and arrived whole in 60 of 60 piped runs. The task changed no gate file. To be looked at again if the report can outgrow a pipe buffer | P09 A5 |
| A time limit on the CI `mutation` job | P09 | No hosted runner has been timed, and two runs here differed by 91 s on the same work | P09 A5 |
| Reading the diff check's workflow from the base with `pull_request_target` | P09 | It runs with write access on code from a fork. The cost of refusing it: a pull request can delete the job that judges it, and only a required status check prevents that | P09 A6 |
| Judging a push by comparing it with the commit before it | P09 | This repository commits harness and maintainer-docs changes separately, so a push between the two would fail C3, and a pull request body is not available on a push | P09 A6 |
| Any byte changed in a gate file counts as a gate change | P09 | A licence header or a comment fix would need a case, and the cheapest answer to that is a junk case. Full-line comments, blank lines and trailing whitespace are ignored; indentation is not | P09 A6 |
| The base's survivor record judging the mutation sweep | P09 | A pull request that locks a survivor deletes its entry, and the base's record would report it stale. The record is compared in the diff check instead, and only additions need declaring | P09 A6 |
| One `Case-change:` line per entry for a first survivor record | P09 | 118 lines that say one thing. A base with no record made no statement to compare with | P09 A6 |
| Reading declarations from the prose of a commit message | P09 | A wrapped sentence began a line with `Case-change:` in `4275040` and was read as one. Trailers only | P09 A6 |
| A denylist on the workers (`disallowedTools: Write, Edit`) in place of an allowlist | P15 | It leaves the shell and every MCP tool, and the subagents page says a subagent with `Bash` "can still change files" | ADR 0020 |
| `Bash` for a lens or verifier worker, to run capture, an observation or a Git history search | P15 | A shell is a write tool. Every script call already belonged to the controller. The cost of refusing it: such a check comes back as blocked | ADR 0020 |
| A permission mode on the definitions (`plan`, `dontAsk`) | P15 | The subagents page says a parent in `bypassPermissions`, `acceptEdits` or auto mode overrides it | ADR 0020 |
| One definition per lens, or a `skills` key preloading the lens | P15 | Twenty-one files to keep in step, or a fourth frontmatter key. The worker reads the skill it is told to and the read is in its transcript | ADR 0020 |
| Capturing a file after a worker read it with its own `Read`, to obtain the receipt | P02 | The capture's output would reach no worker, so the receipt would record a delivery that did not happen | P15 A4; `evidence-assurance.md` |
| Accepting `tools` as a YAML list in a worker definition | P15 | A list spans lines the checker would have to parse as YAML. One line, split on commas, fails closed on anything else | P15 A4 |
| Trusting `claude plugin validate` to hold the definitions | P15 | It passed five altered copies, `Bash` in `tools` and a missing `tools` key among them | P15 A4 |
| Matching a returned finding to the ledger by id | P01 | Two workers that each number from 001 share ids; one ledger line would cover the loss of the other's record | P01 A3; ADR 0021 |
| The gate finding the transcript audit's output in the audit directory without being told | P01 | An audit directory that happened to hold such a file would change the gate's behaviour, and the orchestrator writes that directory | ADR 0021 |
| An option that makes the transcript audit accept a Claude Code version it does not list | P01 | The party being audited could turn "unverified" into "clean" | ADR 0021 |
| Treating a shell `>` that creates the ledger as clean | P01 | The host records create against replace for `Write` and nothing for a redirect | ADR 0021 |
| Failing the gate on any record altered between the reply and the ledger | P01 | `running-the-lenses.md` lets the orchestrator lift a loose reply into the schema, and no rule says which changes are legitimate. Listed and warned on; a lowered severity is handover follow-up 27 | P01 A3 |
| Taking a `Read` with no error and no `limit` as a whole read | P08 | A worker's result carries no line total. One size limit was measured, and a limit not yet met would be counted as a whole read. Wholeness is decided against the file's bytes | P08 A6; ADR 0022 |
| Replacing capture receipts with reads derived from the transcripts | P08 | Every assurance run would need the host's session files, and the parser knows one Claude Code version. The reads cross-check the receipts | ADR 0022 |
| Counting a source file as examined because its text was in the spawn prompt | P08 | It brings back the larger prompt the route was dropped to avoid. Accepted for a skill's text only | ADR 0022 |
| Comparing a legacy report's `coverage.files_examined` with the reads | P08 | A lens the orchestrator runs itself can read through a shell, which the audit does not count. Handover follow-up 35 | ADR 0022 |
| Merging an actor's reads of one file and failing on two texts for one line | P08 | A read made before the file changed would stop a later whole read from counting. Calls are judged one by one | P08 A6 |
| Tying any worker to a lens by a `SKILL.md` path in its prompt | P15 | Prompts name skills for many reasons. Lens workers only | P15 A5 |
| Telling fix mode from a user's prompt between the render and the edit | P15 | What a prompt asks for is not something a script reads. A wrong guess calls a write in report mode clean. The operator states it with `--fix-mode` | P15 A6 |
| Excusing every write once `--fix-mode` is given | P15 | The suite allows fix mode only after the report is delivered. A write before any run of the renderer is reported whatever the option says | P15 A6 |
| Failing the gate, or exiting unverified, on a probe with no recorded approval | P15 | Nothing records approval yet, so every audit that ran a probe would fail until the tool holds an allow. Listed, and the watch-list row says "not judged" | P15 A6 |
| Reading the host's `permissionDecision` as approval of a probe | P15 | It is the host's decision on a shell command, by a classifier, a rule or a mode. It is not an operator's decision about the target. Kept beside the approval field as its own fact | P15 A6 |
| Calling a command that names no path unverified when it runs in the target (`npm install`, `git stash`) | P15 | `npm ls` and `npm audit` are reads a dependency lens may need, and a table of which subcommands write would be guessed. Not seen; `git status` covers them. Handover follow-up 39 | P15 A6 |
| Accepting a render to a temporary file copied onto `report.md` | P15 | The audit would have to follow a file from one command to the next and trust it unchanged in between. Render straight onto `report.md` | P15 A6 |
| Reading the audit directory by its name under the repository on disk | P15 | With the audit directory kept elsewhere, a source directory of the same name inside the target would be excused. By name only under a root recorded on another path | P15 A6 |
| Judging the session against a packet whatever its working directory | P12 | The session that prepared the packet holds the key and scores the run. Judged: every worker, and a session that ran from inside the packet | P15 A6 |
| Counting a refused read, or a write, outside a packet as a read outside it | P12 | A refused read handed over nothing and a write is not a read. Each is listed apart | P15 A6 |
| A flag that accepts node options before the renderer's path | P15 | `--eval=` and `--require` run other code under the renderer's name. The script is the first argument or the command is not the renderer | P15 A6 |
| A command-line flag of `observe.mjs` as the operator's allow | P15 | The agent that runs the tool types the flag in the same command, and nothing tells the operator's flag from the agent's. An environment variable is inherited from the process that starts the session | P15 A7 |
| The allow checked in `observe.mjs` alone | P15 | `observe()` is exported, and a caller that imports `observation.mjs` would run probes with no allow. The check sits in the function that runs them | P15 A7 |
| The allow written into the observation record | P15 | The gate could not verify it, and the record would carry an operator's path into the evidence and the exported bundle. It is printed for the transcript | P15 A7 |
| Setting the allow in the CI `diff` job | P09 | That writes an operator's allow into CI for every later pull request. Left to the maintainer, with the one-time `Case-change: test-observation.mjs` as the other choice (handover follow-up 41) | P15 A7 |

## Watch list

Failure classes that have a control proposed and no recorded occurrence on a current model. The post-run transcript audit fills in the counts. A class is promoted to a live hook only when it has been seen again on the current model and the harm cannot be recovered from the transcript or from Git.

| Class | Last recorded | Model then | Seen on the current model |
|---|---|---|---|
| A finding returned by a worker and missing from the ledger | One run, about 60 findings to about 45 (operator guide) | not recorded | not measured |
| A ledger line rewritten or removed | none recorded | | not measured |
| A lens run without its skill being read | none recorded | | not measured |
| A source file edited during an audit | none recorded | | not measured |
| `report.md` written by hand | none recorded | | not measured |
| A benchmark worker reading labels | none recorded; isolation was by instruction | | not measured |
| A probe run where execution was not approved | none recorded | | not measured |

2026-12-01 (P15 A6). `audit-transcript.mjs` prints one row for each class above, for the sessions it is given: the count, or "not judged" with the reason, then the sessions and workers audited, the Claude Code version, the dates of the records and the model they name. After a real audit, append those rows to the table. None has been appended. The transcripts on the maintainer's machine are development sessions and two scratch spawns, and no audit of a real repository with these workers has been run, so every row above still reads "not measured". Consistency-checker section 17 holds the names in the first column to the names the script prints.

## Inconsistencies in the record

- ADR 0018's candidates table says six bypass cases passed the unchanged gate. Its falsification section and the handover say seven.
- ADR 0015's date reads "Recorded in Git history". Its gate changes are in `86748af`, dated 2026-09-28.
- ADR 0017's status reads "Accepted on the integration branch". The branch merged to main on 2026-11-09 (`55a40e1`).
- `CLAUDE.md` "Before you finish" names two of the five commands CI runs, and its "Known traps" block is dated 2026-07-02.
- The gate's untraceable-finding message says a reported finding absent from the ledger is acceptable when flagged `added_post_verification`. The arithmetic check rejects it either way (P03 A2). No reference says whether a late arrival is appended to the ledger.
- The rejected-edit rows that cite ADR 0019 for P15 cite the hook record written in `2280e3e` and withdrawn in `cda4ea9`. No file `0019-*.md` is tracked. The text is recoverable at `2280e3e`.
- ADR 0012 states "weakening the harness flips a test" as a structural consequence and lists it as a public claim of the README; the decisions index repeats it. Measured on 2026-12-01, 118 of 242 single removals flip nothing (P09 A5). The ADR is history and was not edited. The README, `harness-dev` and `tests.yml` now state what is measured.
- ADR 0003 lists "the lost-finding and reconciliation cases" in `run-tests.mjs` among what enforces it. No case loses a finding, and none has counts that fail to sum (P09 A5). P01 A1's "Evaluated on" names no such case either.
- P03 A2 and the fifth bullet of this list say the arithmetic rejects any reported id the ledger lacks. It does unless a ledger finding is lost in the same report: the counts then balance and the lost-finding refusal alone rejects it (P09 A5).
- The README lists `chain component references a DROPPED (refuted) finding FAILS` among the cases that lock the harness. That case trips the component refusal and does not depend on it: its prose names the dropped id too, and its report has no `remediation_order` (P09 A5; handover follow-up 13).
- The hooks audit's third revision says C1 is "enforced by B1". B1 passes a head that deletes a case and leaves the gate alone (P09 A6). The audit is not tracked; the handover and `check-diff.mjs` state the rule as built.
- `CLAUDE.md` says "Frontmatter is exactly two keys" with no exception, and its repo map does not list `agents/`. A worker definition has three keys and the checker requires them (P15 A4). The file was not edited by that attempt; handover follow-up 22 holds the lines.
- The hooks audit's third revision presents "workers return findings as JSONL text and the orchestrator appends them" as the change for H2. `ledger-and-reconciliation.md` and `running-the-lenses.md` already said the orchestrator appends. What a read-only worker could not do under the old text was write an observation specification and its probe files, which the audit does not mention (P15 A4).
- The same row says "the audit confirms no write landed in the target repository" in the present tense. No transcript audit exists yet. ADR 0020 and the operators' guide say `git status` is the check until it does.
- The audit sends reads through capture (H5) and gives workers `Read` (H2) without saying how the two meet. A worker's own `Read` has no receipt. `evidence-assurance.md` now states the interim rule; handover follow-up 24 holds the decision.
- The hooks audit's third revision says a lost finding "is recoverable" because its text survives in the transcript. That holds where the reply was a `jsonl` block. A reply in prose, which `running-the-lenses.md` lets the orchestrator lift by hand, leaves nothing the audit can match, and it reports unverified (P01 A3).
- The same revision speaks of "the transcript format" at a version. Two entry points of Claude Code 2.1.333 store a worker's reply in different records, and the hosted one returns `async_launched` from an `Agent` call that asked for the foreground (P01 A3; `ledger-and-reconciliation.md`).
- Its task 5 names five files. The gate change it asks for in the last acceptance line also needs `audit-check.mjs`, `run-tests.mjs`, the README's figures and `.gitignore`, which blocked the fixtures' `report.json` files (P01 A3).
- P01 A3's "When" line and the message of commit `2aa1d38` say seven sessions were read. Eight were.
- `CLAUDE.md`'s Commands block lists five suites and not `test-transcript.mjs`. The file was not edited by that attempt; handover follow-up 30 holds it.
- The rejected-edits row "Capturing a file after a worker read it with its own `Read`, to obtain the receipt" is reversed by P08 A6 and ADR 0022. The row stays as written. `capture-source.mjs receipt` is that edit with a record that says it delivered nothing, and the gate counts it only beside the host's record of the read.
- The hooks audit's third revision says receipts and per-actor coverage are "derived from the transcripts" (H5). A worker's transcript shows which lines reached it and not how many lines the file has, so a cut read and a whole read look alike there. Coverage is derived from the transcripts and the repository's bytes together (P08 A6).
- The same row gives "no shared log to collide on" among its reasons. The receipt chain remains and the controller still writes it serially. The transcripts cross-check it and replace nothing.
- Its H6 row calls a lens whose worker never received its `SKILL.md` "visible in the transcript". Which lens a worker ran is in no host record: it is told from what the worker returned. And receipt by a read needs the skill's bytes, to tell a whole read from a partial one (P15 A5).
- Its task 6 names four files. The change also needed `capture-source.mjs`, `audit-check.mjs`, `run-tests.mjs`, `test-transcript.mjs`, the fixture builder, `agents/seatrial-lens.md` and the README's figures.
- The `Read` tool's description on this host says it reads "up to 2000 lines by default". A 2,500-line file read with no `limit` came back whole (P08 A6).
- ADR 0020's limits and the handover's read-only section say the controller delivers bytes "in the prompt or as a saved copy". ADR 0022 withdraws both routes. The ADR is history and was not edited; the handover section gained a pointer.
- The hooks audit's H2 row says the audit "confirms no write landed in the target repository". It reports the writes whose calls name a path. A command that names none is not seen, and `git status` is still the check that covers it (P15 A6).
- Its H7 row and its task 7 speak of "how its approval was established" as though a value existed to read. None does: no specification field, record, option or variable holds an operator's decision to execute. Every execution is listed as "not established" (P15 A6).
- Its H8 row says benchmark workers "run from the packet directory with nothing else present". `benchmark.mjs` writes a packet and starts no worker, and a worker spawned as a subagent takes the controller's working directory, not the packet's. The audit judges every worker for that reason.
- Its "Watch list and promotion" text has the audit's count go on the list "for each model". The table has one column for the current model and its rows cannot be edited, so a measurement is a new row that names its model.
- Its task 7 names two files. The change also needed the fixture builder and eight fixtures, `audit-check.mjs`, `run-tests.mjs`, the README's figures and `check-consistency.mjs`.
- `report-format.md` writes the render command with `> report.md` and `evidence-assurance.md` with `> audit/report.md`. The transcript audit reads both as the renderer's write; the first, run from the repository's top directory, puts the report among the target's files.
- A6's Expected line says reads outside a packet "do not reach the gate". A refusal for them was added; its Observed says why.
- P15 A4 says the watch-list row for a source file edited during an audit "stays not measured". It still does: the script that would measure it exists and has read no audit.
- `CLAUDE.md` says the consistency checker "catches count drift, enum drift, dead references" and does not mention its sections 16 and 17, the transcript audit or `test-transcript.mjs`. The file was not edited by this attempt; handover follow-up 30 holds the lines.
- Part one's ledger check reports a shell rewrite of the ledger from the command's text. A call the host rejected never ran, and its `permissionDecision` says so; part three reads that field and part one does not (handover follow-up 38).
