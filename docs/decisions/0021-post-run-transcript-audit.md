# 0021 — What reached the ledger is checked after the run, from the session transcripts

**Status:** Accepted
**Date:** 2026-12-01
**Extends:** 0003 (append-only ledger and reconciliation) and 0020 (read-only workers). Takes over the append-only limit from the hook layer that was built and withdrawn (improvement memory, P15 A1 to A3).

## Context

ADR 0003 makes the ledger the ground truth and has the gate account for every line of it. Nothing accounted for what went into it. A finding a worker returned and the orchestrator never appended leaves a shorter ledger, a report that agrees with it and a reconciliation that balances. Run on 2026-12-01: the unchanged gate passed an audit directory whose worker had returned three findings and whose ledger held two.

Since ADR 0020 the worker's reply is the only copy of a finding until the orchestrator appends it, and the orchestrator keeps a shell for the whole run, so "append-only" was an instruction.

A `PreToolUse` guard on the ledger was built for this and reverted. The reason given then holds: Claude Code writes every tool call and every worker's reply to a session transcript, in a file the worker did not write. A loss is visible after the run and the finding's text is still there, so the harm is a late append. Detection can wait for the end of the run.

## The format, and where it was read

No guess was made. Eight sessions on one Linux machine were read before the parser was written, all written by Claude Code 2.1.333: one hosted orchestrating session with nine subagents, two headless sessions that each spawned `seatrial-lens` and `seatrial-verifier`, and five headless sessions with no subagent. `references/ledger-and-reconciliation.md` holds the notes: files, record types, how a call joins its result, how a worker joins its spawn, and what was absent.

Two things in those files shaped the design. At one version the reply is stored in different places by entry point: headless, in the parent's `toolUseResult.content` and as the worker's last text; hosted, in the worker's `SubagentHandback` call and in a later parent record under `origin.handbackReportText`. And a worker's file carries no structured tool result, so whether a `Write` created a file or replaced one is told only by the sentence in its result.

## Decision

1. `scripts/audit-transcript.mjs` runs after the audit, on a path the operator gives it. It reads the transcripts, the ledger and the report. It runs nothing and writes one file, the one named by `--out`.
2. A returned finding is a line of a `jsonl` block in a worker's reply that parses to an object with an `id`. It is matched to one ledger line on the whole record, then on the record apart from its id. A match on id alone, or on title and issue, is listed as altered. No match is a lost finding, reported with the record as returned.
3. A write to the ledger is clean when it is `>>`, `tee -a`, or the first `Write` whose result says it created the file. `Write` over a file, `Edit`, a truncating redirect, `tee` without `-a`, `sed -i`, `mv`, `cp` onto it, `rm` and `truncate` are reported.
4. Exit 0 is clean, 1 is a violation and 2 is unverified. Unverified covers a version, record type or content block the parser does not list, a line that is not JSON, a reply it cannot parse, a lens reply with no block, and a command or tool that names the ledger and is none of the forms it knows. Unverified is never clean.
5. The parser lists the versions it accepts: one, 2.1.333. Another is added after real transcripts from it are read.
6. The gate takes the output through `--transcript-audit <file>` and fails on a lost finding, a reported write, any unverified reason, a verdict that is not clean, a file that is not the tool's output, and an output whose ledger SHA-256 is not that of the ledger being gated. It warns on an altered record. It reads the output only: no transcript, and it runs nothing.
7. With no option given the gate behaves as before and prints that the transcripts were not audited. Absence means not run. `report.json` has no field for the audit and the rendered report does not mention it.

## Considered and not done

- **Matching by id.** Two workers that each number from 001 return different records under one id; the ledger line for one would cover the loss of the other. A case holds this.
- **Failing the gate on an altered record.** `running-the-lenses.md` lets the orchestrator lift a loose reply into the schema, and no rule says which other changes are legitimate. The fields that differ are listed and warned on. A severity lowered between reply and ledger is the change to promote first; it needs its own case.
- **The gate reading the transcripts itself.** It would close the hand-written-output limit below. It would also put the parser, with its one known version, inside the gate, and make every gate run need the host's session files. Left for the maintainer to decide.
- **Finding the output in the audit directory without an option.** An audit directory that happened to hold such a file would change behaviour, and the orchestrator writes that directory. The operator names the file, and can keep it elsewhere.
- **An option to accept an unknown version.** It would let the party being audited turn "unverified" into "clean".
- **Treating a truncating redirect that creates the ledger as clean.** The host records create against replace for `Write` and nothing for a redirect. The orchestrator is told to create with `>>` or `Write`.
- **A count per failure class in the watch-list format, receipts, per-actor coverage, writes into the target.** Later tasks. The parser returns every call of every actor so they can build on it.

## What was run

- The unchanged gate on `fixtures/transcript/lost-finding/audit`: "all hard invariants hold", exit 0.
- Nine gate cases, written first. On the unchanged gate the suite ended `159 passed, 9 failed, 168 total`, each new case exiting 2 on the unknown option. After the change, `168 passed, 0 failed, 168 total`.
- The mutation sweep on the changed gate: `249 mutants: 131 killed, 118 survived (118 recorded, 0 new), 0 stale`. The seven new mutants, the function and six failure sites, are all killed.
- `test-transcript.mjs`, written before the script and first run without it (it stopped on the missing file): 93 checks, over nine committed fixtures and variants built from the same builder, ending with the script's output handed to the real gate.
- Twenty-eight single-line weakenings of the script, each in a temporary copy. On the first runs three did not fail the suite: two because another rule or another copy of the reply covered the loss, and one because an `Edit` fell through to the `Write` branch and was reported all the same. Checks were added for the first two and one was tightened for the third. All 28 now fail it, and the unchanged copy passes.
- The script over the real transcripts, with an empty scratch ledger, to check that the format parses: every file was read with no record type, block or version refused. The two real `seatrial-lens` replies yielded 7 and 6 records.

Not run: a full audit of a real repository; any version but 2.1.333; any platform but Linux; a worker spawned by a worker; a resumed worker. No count of lost findings on a real audit exists.

## Limits

- **A hand-written output passes.** One with `tool`, `format_version`, the right ledger hash, empty lists and `verdict: "clean"` is accepted. The hash stops a stale output and one from another audit, and nothing more.
- **An orchestrator with a shell can edit the transcripts.** A read-only worker cannot. This is the limit `evidence-assurance.md` states for the evidence directory, and the answer is the same: operating-system isolation where it matters.
- **Shell matching catches mistakes.** A command that reaches the ledger without naming it passes unseen: a variable set in an earlier call, a script written to disk and run later, `git stash` or `git reset --hard` with no path, a glob over the directory.
- **The format is not a contract.** One version is known. An upgrade of Claude Code makes every audit unverified until the format is read again.
- **A lens run inside the orchestrating session returns nothing to compare.** Only a worker's reply is a second copy.
- **Prose beside a well-formed block is not read for findings.**
- **The audit runs when someone runs it.** The orchestrator's instructions name it; nothing forces the operator to pass `--transcript-audit`.

## Consequences

- An operator who keeps the transcripts can show that the ledger holds what the workers returned, and gets the text of anything that is missing.
- An orchestrator that validates the ledger with `python3 -c`, or appends with a script, makes the audit unverified. The fix is `>>`.
- A reply the orchestrator chose not to use must still be appended and dropped with a reason, or it is reported as lost.
- The gate has one more option, one more check function and six more refusals, each with a case. Existing audits and cases are unaffected.
- Every Claude Code release is a possible format change, and the cost of one is a read of real transcripts and an edit to `KNOWN_VERSIONS`.

## Enforced by

- `skills/production-audit/scripts/audit-transcript.mjs`: `KNOWN_VERSIONS`, `parseTranscript`, `loadSessions`, `parseReply`, `ledgerMatcher`, `classifyCommand`, `classifyCall`, `auditTranscripts`.
- `skills/production-audit/scripts/audit-check.mjs`: `checkTranscriptAudit` (INVARIANT 14) and the `--transcript-audit` option.
- `skills/production-audit/scripts/run-tests.mjs`: the nine `transcript audit` cases, among them `lost in the hand-off: the transcript audit lists a finding a worker returned that the ledger does not hold FAILS`.
- `skills/production-audit/scripts/test-transcript.mjs` and `fixtures/transcript/`, run in CI by `.github/workflows/tests.yml`.
- Prose, with no gate behind it: Stage 2 of `skills/production-audit/SKILL.md` and `references/running-the-lenses.md` (append with `>>`), `references/report-format.md` and `docs/OPERATORS-GUIDE.md` (run the audit before the gate).
