# 0022 — A worker's reads are counted from the host's transcripts, and a receipt must match one

**Status:** Accepted
**Date:** 2026-12-01
**Extends:** 0016 (evidence assurance), 0020 (read-only workers) and 0021 (post-run transcript audit). Closes the seam 0020 left open between a worker's `Read` and the capture protocol. Reverses one edit the improvement memory lists as rejected (below).

## Context

ADR 0016 counts `coverage.files_examined` from capture receipts. A receipt says `capture-source.mjs` wrote a whole file to its caller, under an actor name given on the command line. ADR 0020 took the shell away from lens and verifier workers, so the caller is always the controller. From then on a receipt showed that the controller ran a command. It did not show that a worker received anything, and the name on it was whatever the controller typed. `evidence-assurance.md` offered two ways to pass the bytes on, in the prompt or as a saved copy, and neither was ever used.

Run on 2026-12-01 against the unchanged code: `checkAssurance` returned `files_delivered: 1` for a file whose only host-recorded read was partial, and `audit-transcript.mjs` printed "clean" for a session whose worker read ten lines of a file and listed it under `files_examined`, and for one whose lens worker never opened its `SKILL.md`.

Claude Code writes each worker's `Read` calls and their results to a file named for that worker. What that file can show was measured before anything was built. A result is numbered lines. Nothing in a worker's result says how many lines the file has: `limit: 3` on a ten-line file returns three lines and no note. A file over 256KB is refused with an error. A 2,500-line file read with no `limit` came back whole, so no default read cut at a line count was found on this machine. A whole read and a cut one differ only in which lines arrived.

## Decision

1. **Whole is decided against the file's bytes.** `audit-transcript.mjs --repo <dir>` judges each actor's reads of each file against the file on disk. A file was read whole when the lines the actor's calls returned, across calls, are every line of the file with the file's text at each number. A call counts only when every line it returned matches. Anything else is partial, not judged, or no read, and none of those counts.
2. **An actor is named by the host.** `main` for the session, and for a worker the agent id in the name of its transcript file. Nothing a worker writes names it. A worker file whose records carry another id is unverified.
3. **A file a worker lists as examined and did not read whole is a violation.** So is a lens run in an actor that never received the lens's `SKILL.md`. Received means the actor's reads return every line of the file, or the spawn prompt holds its text. A path in the prompt is not receipt.
4. **Receipts stay, and are cross-checked.** The chain, the manifest and the review records of ADR 0016 are unchanged. When the gate is given the transcript audit's output, `checkAssurance` requires every receipt to match a whole read by the same actor of a file with the receipt's SHA-256. The transcript reads supplement the receipts. They do not replace them: the chain still binds a run to its manifest and its reviews, and a host with no transcripts can still use `read`.
5. **One route for read-only workers.** The worker reads the file itself. Afterwards the controller runs `capture-source.mjs receipt`, which emits no bytes and marks the receipt `route: "worker-read"`, under the worker's agent id. The gate refuses such a receipt without the transcript audit. The prompt and the saved copy leave the reference.
6. **`coverage.files_examined` keeps its definition**: unique non-excluded files with an `audit` receipt for a run lens. With read-only workers each of those is a `worker-read` receipt, so the number is the files the host recorded a lens actor reading whole.
7. **Without `--repo` nothing is judged.** The output's `coverage` is `null` and the plain output says the reads were not judged. An output with no reads fails the receipt check.

## The rejected edit this reverses

The improvement memory records, under P02: "Capturing a file after a worker read it with its own `Read`, to obtain the receipt. The capture's output would reach no worker, so the receipt would record a delivery that did not happen." The reason was right while the receipt was the only evidence. `receipt` is that edit with two differences: the record says what it is, and it counts only when the host's own record shows the worker reading those bytes. `read` run to nowhere is still the forgery that sentence describes, and the reference still forbids it by leaving it no use.

## Considered and not done

- **Trusting the result text for wholeness.** A default read with no error could be called whole. One size limit was measured and no line limit was found, and a limit not yet met would be counted as a whole read. The file's bytes need no knowledge of the host's limits.
- **Replacing receipts with transcript reads.** The gate would then need the transcripts for every assurance run, and the parser knows one Claude Code version.
- **Counting a file whose text was in the spawn prompt as examined.** It is accepted for a skill, because an orchestrator may paste one. For source it would bring back the larger prompt the route was dropped to avoid, and no audit has used it.
- **Comparing `report.coverage.files_examined` with the reads in a legacy report.** An orchestrator that runs a lens itself can read through a shell, which the audit does not count, so the comparison would fail honest runs.
- **Failing on a read of a path outside the repository.** That is a boundary class and belongs to the next part of the transcript audit.
- **The gate opening the transcripts itself.** Still handover follow-up 26. A hand-written output defeats this check as it defeats the ledger check.

## What was run

- Checks and cases written before each change. `test-transcript.mjs` stopped on `unknown option --repo`; four gate cases gave `169 passed, 3 failed, 172 total` on the unchanged gate; `test-assurance.mjs` stopped on `unknown capture command`.
- After: `172 passed, 0 failed, 172 total`; `35 assurance integration checks passed`; `142 transcript-audit checks passed`, over fourteen fixtures.
- The mutation sweep and the single-line weakenings of the new code: the figures are in the improvement memory, P08 A6.
- The changed script over the real transcripts on this machine. Both real `seatrial-lens` workers read their lens's `SKILL.md` whole. In the long hosted session, which is not an audit, 45 of 62 judged reads no longer match the file on disk, because the repository has moved on since.

Not run: a full audit of a real repository; any Claude Code version but 2.1.333; a file under the size limit and large in tokens; a PDF or a notebook.

## Limits

- The transcripts are unsigned files on the same disk. An orchestrator with a shell can rewrite them. A read-only worker cannot.
- The output handed to the gate can be written by hand, reads included.
- Nothing forces the operator to pass `--transcript-audit`. Without it a `read` receipt is accepted on the chain alone, as before.
- The comparison is with the file on disk when the audit runs. A file edited after the read cannot be judged.
- A read through a shell is not counted, so a lens the orchestrator runs itself with `cat` has no reads to back a receipt.
- Receipt of a skill, or of a file, is delivery. It is not comprehension.

## Consequences

- A capture-protocol run with read-only workers needs no larger prompt and no second directory. It needs the transcript audit before the gate.
- A worker that reads the first lines of a file and lists it as examined fails the audit. The lens worker's definition now says so.
- An orchestrator that names its workers `auditor-1` and `reviewer-1` on receipts fails the gate once the output is supplied. The name is the agent id.
- The gate has two more refusals, `capture-source.mjs` one more command, and a receipt one optional field. Existing evidence directories and every earlier case are unaffected.

## Enforced by

- `skills/production-audit/scripts/audit-transcript.mjs`: `readsOf`, `judgeRead`, `deriveCoverage`, and the output keys `coverage`, `overclaimed` and `skills_not_received`.
- `skills/production-audit/scripts/assurance.mjs`: `wholeReads` and the three receipt refusals in `checkAssurance`.
- `skills/production-audit/scripts/capture-source.mjs`: the `receipt` command.
- `skills/production-audit/scripts/audit-check.mjs`: `checkTranscriptAudit`, the two refusals for `overclaimed` and `skills_not_received`.
- `skills/production-audit/scripts/run-tests.mjs`: `read in part, counted as examined: …` and `lens run without its skill: …`, with their passing neighbour.
- `skills/production-audit/scripts/test-assurance.mjs` (the fifteen checks after the comment "receipts for a worker's own read") and `test-transcript.mjs` (the blocks "what each actor was handed" and "a lens whose worker never received its SKILL.md").
- Prose, with no gate behind it: `agents/seatrial-lens.md` (read a file whole or leave it out of the list), `references/evidence-assurance.md` (register receipts under the agent id).
