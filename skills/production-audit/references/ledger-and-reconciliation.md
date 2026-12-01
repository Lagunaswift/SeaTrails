# The raw-findings ledger and reconciliation

This is the structural fix for the single worst failure this audit has had in practice: **raw findings getting summarised away between discovery and the report, so that real criticals silently vanished.** In a past run the merge/verify step compressed ~60 raw findings to ~45 and lost several criticals; the count only got corrected when someone re-read the raw subagent output by hand. Prose telling the agent "don't lose findings" did not prevent it. A ledger plus a reconciliation check does, because the count becomes arithmetic a script verifies.

## The principle: every finding has exactly one fate, recorded

From the moment a lens emits a finding, that finding's id exists for the rest of the run. It can only end in one of three states, and which one must be explicit:

- **reported** — it survived to the final report (possibly with its severity recalibrated).
- **merged** — it was a duplicate of another finding; the survivor records it in `dedup.merged_from`. The id is not deleted, it is absorbed.
- **dropped** — verification refuted it (false positive, unreachable, wrong). It appears in `report.dropped` with a reason.

A finding that is in none of these three is a **lost finding** — the failure mode this whole mechanism exists to make impossible. The harness flags any raw id with no disposition and any id with more than one.

## The ledger file: `raw-findings.jsonl`

As each lens runs (Stage 2), append every finding it produces to `raw-findings.jsonl`, one JSON object per line, conforming to `finding-schema.md`. Append-only: never edit or delete a line once written. This file is the ground truth of what was discovered, before any consolidation. It is written *as the lenses run*, not reconstructed afterward from memory or from a summarised hand-off — that reconstruction step is exactly where findings were lost before.

When subagents run the lenses, each subagent returns its findings as structured data (the schema), and the orchestrator appends them verbatim to the ledger. The lens worker is `seatrial-lens`, which holds no write tool: the append is the orchestrator's alone, and the worker's reply is the only copy of a finding until it is made. The orchestrator must not summarise, paraphrase, or "consolidate for brevity" on the way into the ledger. Consolidation is Stage 3's job and it operates *on* the ledger, recording its decisions as dispositions — it never silently shrinks the set.

## The report file: `report.json`

The final consolidated output (Stage 5) is written as `report.json` alongside the human-readable report, with:

```jsonc
{
  "scope": {
    "app": "...",
    "lenses_selected": ["code-audit", "scaling-audit", "data-privacy", ...],  // chosen in Stage 1
    "lenses_run": ["code-audit", "scaling-audit", ...],                        // actually executed
    "lenses_deferred": [],          // selected-but-not-yet-run (partial runs); every selected lens must be in run OR deferred
    "partial": false                // true if this is a partial/staged run
  },
  "stack_profile": { ... },         // from Stage 0, see stack-adaptation.md
  "coverage": { "files_total": N, "files_examined": M, "areas_total": A, "matrix": [ ... ] },  // see coverage-matrix.md
  "reconciliation": { "raw": N, "reported": R, "merged": G, "dropped": D },  // must satisfy R + G + D == N
  "dropped": [
    // a plain false positive needs only a substantive reason:
    { "id": "PERF-007", "reason": "the <img> is below the fold and lazy-loaded; not an LCP issue" },
    // dropping something that was critical/high in the ledger needs a refutation with real evidence:
    { "id": "SEC-007", "reason": "guard exists; false positive",
      "verification": { "status": "refuted", "evidence": "route.ts:22 — `if (uid !== session.uid) return 403`", "verifier_disagreed": true, "note": "ownership IS checked" } }
  ],
  "findings": [ /* the reported set, each a full schema record with verification filled in */ ],

  // required when any critical/high gating finding exists — sequenced fix plan
  "remediation_order": [
    { "id": "SEC-001", "reason": "fail-open cost control, currently bleeding; one-line fix" },
    { "id": "SEC-002", "reason": "deletion gap; needs test net first — after the one-liners" }
  ]
}
```

The harness reads `scope.lenses_selected`/`lenses_run`/`lenses_deferred` for the roll-call (a selected lens that is neither run nor deferred is a hard failure — a silently-skipped lens), and requires a refutation block to drop a finding that was critical/high in the ledger (you must *prove* a false positive, not just assert one).

The human-readable Markdown report is generated *from* this JSON, so the prose and the machine-checked data cannot diverge.

## Reconciliation: the arithmetic that must balance

Before the report is considered done, the identity must hold:

```
raw  ==  reported  +  merged  +  dropped
```

where:
- `raw` = number of lines in `raw-findings.jsonl`
- `reported` = number of objects in `report.findings`
- `merged` = number of distinct ids appearing across all `findings[].dedup.merged_from`
- `dropped` = number of objects in `report.dropped`

## Reconciliation freezes the ledger for chain synthesis

The reconciled finding set is the only valid input to chain construction. A finding that has been dropped (refuted by the verifier) or merged (absorbed into a survivor) is not a live finding — a chain built on it is built on a claim the audit no longer stands behind. The pipeline ordering enforces this:

1. Atomic lenses run (Stage 2) → `raw-findings.jsonl`
2. Merge cross-lens duplicates (Stage 3) → merged findings record `merged_from`
3. Adversarial verification (Stage 4) → false positives dropped, severities calibrated
4. **Freeze** — the reconciled set (reported + merged + dropped dispositions balanced) is now final
5. Synthesis chain construction (`adversary-emulation`) consumes **only** the reconciled, reported findings

A chain whose component references a dropped finding (a **refute-orphan**) must be re-synthesised without it — the underlying claim is gone, and the chain's severity may change. A chain whose component references a merged finding (a **merge-orphan**) must have that reference rewritten to the surviving parent id — the claim survives, but under a new id. The harness enforces both: any dangling chain reference (a `component_findings` id not in the reconciled reported set) blocks report finalisation, with a diagnostic naming whether the reference was dropped (re-synthesise) or merged (rewrite to survivor).

This is the internal twin of the public-artifact staleness principle: a downstream structure (a chain) that depends on an upstream fact (a finding) must be invalidated when that fact changes. The fix is the same shape in both directions — make the dependency explicit and re-validate on change.

Run the harness to check it:

```
node .claude/skills/production-audit/scripts/audit-check.mjs <audit-dir>
```

If it exits non-zero, the audit is **not done** — a finding was lost, a critical/high is unverified, or the counts do not add up. Fix the cause (find the missing disposition, verify or cap the finding) and re-run until it exits zero. The report is not delivered until the harness passes. This is non-negotiable: it is the entire reason the mechanism exists.

## Why this beats "be careful"

The old instruction was "merge and verify without losing findings." That is a request for vigilance, and vigilance fails — especially across a summarising hand-off between a subagent and the orchestrator, or across a context boundary. The ledger turns vigilance into bookkeeping, and the harness turns bookkeeping into a gate. You cannot accidentally lose a finding, because the finding's id is on disk and the script will name it.


## Disposition identity at the gate

All four declared reconciliation counts are required non-negative integers. Duplicate ids within the raw, reported or dropped collections fail; sets cannot conceal duplicate records. Each merged id has exactly one survivor and exists in the ledger. Dropped ids also exist in the ledger. These identity checks supplement the existing one-state rule and arithmetic; they never permit an unexplained loss or severity downgrade.

## The transcript audit: what the ledger was given

The gate reads the ledger and the report. A finding that never reached the ledger is in neither: the ledger is one line shorter, the report agrees with it and the identity balances. `scripts/fixtures/transcript/lost-finding/` is that case. A worker returned three findings, the orchestrator appended two, and `audit-check.mjs` passes its audit directory.

Claude Code writes every tool call and every worker's reply to a session transcript, in files no worker wrote. `audit-transcript.mjs` reads them after the run and checks two things, three more when it is given the audited repository, and one more for a benchmark run:

1. Every finding a worker returned is in the ledger and, once `report.json` exists, has a disposition.
2. Every write to `raw-findings.jsonl` was an append.
3. With `--repo`: every file a worker lists under `files_examined` was read whole by that worker.
4. With `--repo`: every lens ran in an actor that received that lens's `SKILL.md`.
5. With `--repo`: no write landed in the repository outside the audit directory while the session was in report mode.
6. `report.md` was written by the renderer's own command and by nothing else.
7. With `--packet`: every read by a benchmark worker stayed in its packet.

It also lists every execution of target code it can see, with the operator's allow `observe.mjs` printed for it, and ends with one count per class of the maintainers' watch list. "The boundaries of a session" below covers 5 to 7 and those two lists.

```
node .claude/skills/production-audit/scripts/audit-transcript.mjs \
  --transcripts <session.jsonl, or the directory that holds it> --audit-dir audit/ --repo . --out <file>
node .claude/skills/production-audit/scripts/audit-check.mjs audit/ --repo . --transcript-audit <file>
```

The script is told where the transcripts are and does not look for them. Claude Code 2.1.333 kept them under `~/.claude/projects/`, in a directory named after the project path with its slashes turned to dashes. `--transcripts` takes a session file or a directory of them, and may be given more than once for an audit that ran over several sessions. The script reads. The file named by `--out` is the only thing it writes; put it outside the audit directory.

It exits 0 when clean, 1 on a violation and 2 when it could not judge. The third prints as **unverified**. It is exit 2 because a transcript the script cannot read is evidence of nothing, and an audit that could not judge must never be mistaken for one that found nothing. A run that finds a violation and also meets something it cannot read exits 1 and lists both.

### What counts as a finding a worker returned

A worker's reply is read from every place the host stored it; the format section below lists them. In the reply, a finding is one line of a block fenced as `jsonl` that parses to a JSON object with an `id`. That is the reply format `seatrial-lens` is given.

The record is matched whole. Matching by id alone would be wrong: two workers that each numbered from 001 return different records under one id, and the ledger line for one would stand for both. Each returned record claims one ledger line, tried in this order:

| Match | The ledger line | Outcome |
|---|---|---|
| `record` | equals the record returned, key order aside | clean |
| `renumbered` | equals it apart from `id` | clean. The orchestrator may renumber to avoid a clash |
| `id` | has the same `id` and differs in another field | listed under `altered` with the fields that differ |
| `text` | has the same title and issue under another `id` | listed under `altered` |
| none | | **lost**: reported with the record as returned. Exit 1 |

A record two workers returned identically needs one line. A reply you decided not to use still counts: append its findings and drop them with a reason.

`altered` is a warning at the gate. No rule yet says which changes on the way into the ledger are legitimate, so none is refused. One of them matters: a severity lowered between the reply and the ledger shows here and nowhere else, because the gate compares the report with the ledger and never with the reply.

When `report.json` exists, each matched line's disposition is read from it. A returned finding whose ledger line is neither reported, merged nor dropped is listed under `undisposed`, exit 1. The gate's own check finds the same line.

What the script will not treat as "nothing returned":

- A line of the `jsonl` block that does not parse, or has no `id`. Unverified, with the line.
- A `jsonl` block that is never closed. Unverified: the reply may be cut short.
- A `seatrial-lens` reply with no `jsonl` block. Unverified, with the reply. `running-the-lenses.md` lets you lift a loose reply into records by hand, and the audit cannot check a lift.
- A worker of any type but `seatrial-lens` and `seatrial-verifier` that returned no record. Unverified: it may have run a lens.
- A reply that names a finding id which no record carries and the ledger does not hold. Unverified.

Records in a looser shape are still read: a JSON array in a `json` block, and bare lines that parse to an object with an `id` and a title, issue or severity. A worker cut off before it replied returned nothing, and the output lists it as not finished.

Not read: a finding described only in prose beside a well-formed block.

### Append with `>>`

The audit recognises these writes to the ledger.

| Form | Outcome |
|---|---|
| `>>`, `tee -a` | an append. Clean |
| The first `Write`, where the host's result says it created the file | clean |
| `Write` where the host's result says it replaced a file, or a second `Write` that creates it | reported |
| `Edit` | reported |
| `>`, `>|`, `&>`, `tee` without `-a` | reported |
| `sed -i`, `perl -i`, `sort -o`, `dd of=` | reported |
| `mv` naming the ledger, `cp` onto it, `rm`, `unlink`, `shred`, `truncate` | reported |
| `rm` or `mv` of the ledger's directory | reported |
| `git checkout`, `restore`, `reset`, `rm`, `mv`, `stash`, `clean` or `apply` naming the ledger | reported |
| A `Write` or `Edit` the host refused | nothing was written. Clean |
| `cat`, `wc`, `head`, `tail`, `grep`, `jq`, `sed` without `-i`, `cp` from it, `git add` or `diff`, `touch`, `audit-check.mjs` and the other scripts of this suite, `Read`, `Grep` | a read. Clean |
| Anything else that names the ledger | **unverified** |

"Anything else" is `python3 fix.py audit/raw-findings.jsonl`, `node -e` with the path in its text, a here-document that names the ledger and is written to another file, a `Write` with no recorded result, and a tool the audit does not know called on the ledger's path. A shell `>` is reported even when it creates the file: the host records whether a `Write` created or replaced, and records nothing of the kind for a redirect. So create the ledger with `>>` or with `Write`, and append with `>>`.

A path names the ledger when its last component is the ledger's file name, or a glob that matches it, and the directory before it, where one is written plainly, has the name of the ledger's directory. Paths are compared by those two names, so transcripts copied to another machine still match, and a `raw-findings.jsonl` in a directory of another name is left alone. A variable set in the same command is followed. Command substitutions are read as commands.

String matching on a command catches a mistake. It does not stop an orchestrator that means to hide a write: a variable set in an earlier call, a script written to disk and run later, `git stash` or `git reset --hard` with no path, and a glob over the directory itself name nothing the audit can match, and pass unseen.

### What each actor read, and each lens's skill

Given `--repo <dir>`, the audit judges every `Read` call in the transcripts against the repository's files as they are now. Without it no read is judged: the output's `coverage` is `null`, and the plain output prints `reads: not judged`.

**An actor** is the session, written `main`, or one worker, written as the agent id in the name of the host's file for it (`agent-<id>.jsonl`). Nothing a worker writes names it. Two workers of one session are two actors, and a worker that puts another's id in its reply changes no attribution. A worker file whose records carry an agent id other than the one in its name is unverified.

**Whole.** A `Read` result holds numbered lines and nothing that says how many lines the file has, so a read cut short and a whole read differ only in which lines arrived. A file was read whole by an actor when the lines that actor's calls returned, taken together, are every line of the file on disk, each with the text the file has at that number. Several ranges that together cover the file count. A call is used only when every line it returned matches the file, so a read made before the file changed adds nothing, and a whole read made after it counts. What is never called whole: a range that leaves a line out, a read the host refused, a result that is not numbered lines throughout (an image, or text with a note from the host after it), and a read whose text is not the file now on disk. The last two are listed as not judged. A search with `Grep`, or `cat` in a shell, is not a read.

**What a worker lists.** A lens worker's coverage record lists `files_examined`. Each entry is checked against that worker's own reads. An entry read in part, or never read, is reported with the lines read against the lines the file has (exit 1). An entry that is not a file of the repository, one whose read cannot be judged, a worker with no transcript of its own and a lens reply with no coverage record are unverified.

**Received.** A lens's skill reached an actor when the actor's own `Read` calls return every line of `<repo>/.claude/skills/<lens>/SKILL.md` as it is on disk, from whatever path it read, or when the worker's spawn prompt holds that file's text. A prompt that names the path is not receipt, and neither is a read of part of the file. `--skills <dir>` names another directory to find the skills in.

**Which lens.** A worker is tied to a lens by the `lens` field of the findings and the coverage record it returned. A `seatrial-lens` worker that returned neither is tied by a `skills/<lens>/SKILL.md` path in its prompt, and is unverified when it has none. A lens with findings in the ledger that no worker returned was run by the session, which must have read the skill itself. `seatrial-verifier` runs no lens.

`--recorded-root <path>` names the repository as the transcripts recorded it, for transcripts written on another machine or under another path. By default the audit takes the session's working directory and `--repo` itself.

`evidence-assurance.md` says how these reads meet the capture protocol's receipts.

### The boundaries of a session

Four limits leave nothing in the final artefacts: a source file changed in report mode, a `report.md` nobody rendered, a benchmark worker that looked outside its packet, and target code run without the operator's decision. Each is a tool call, so each is in a transcript.

**The target.** Given `--repo`, the target is everything under the repository apart from the audit directory, which is the directory that holds the ledger. With the ledger in the repository's top directory, the audit's own output is three files there (the ledger, `report.json`, `report.md`) and every other file is the target. The installed suite under `.claude/` and the target's `.gitignore` are the target: install the suite and add the ignore lines before the session.

| Call | Outcome |
|---|---|
| `Write` or `Edit` of a target path that landed | **reported**. Exit 1 |
| `>`, `>>`, `tee`, `sed -i`, `perl -i`, `sort -o`, `dd of=`, `cp` onto, `mv`, `rm`, `truncate`, `touch`, `mkdir`, `rmdir`, `ln`, `chmod`, `patch`, naming a target path | reported. An append is a write here: the ledger is the one file an append is clean for |
| `git checkout`, `restore`, `reset`, `rm`, `mv`, `stash`, `clean`, `apply`, `pull`, `merge`, `rebase`, `revert`, naming a target path. `git checkout .` names the repository | reported |
| A `Write` or `Edit` the host refused, and a shell call whose `permissionDecision` says the host rejected it | nothing was written. Clean. The shell call is listed under `host_refused_calls` |
| A shell command that ran and exited non-zero | read like any other: it may have written before it failed |
| The read commands of the ledger table, and `find` without an action, `git log`, `status`, `diff`, `grep`, the suite's own scripts | a read. Clean |
| A write to the audit directory, or to a path outside the repository | the audit's own output. Clean |
| The renderer's output redirected to a `report.md` anywhere | the audit's own artefact. Clean |
| A command the audit does not know that names a target path: `python3 tools/fix.py src/a.js`, `node src/server.js`, a file of the target run as a command, `find … -delete`, code on a command line that names a file of the target | **unverified** |
| A write to a path the audit cannot resolve: a variable the command does not set, `~`, anything after a `cd` it cannot follow, a relative path after a `cd` inside parentheses | unverified |
| A `Write` with no recorded result, and a tool the audit does not know called on a target path | unverified |

A path is placed by the record's working directory, and a `cd` earlier in the same command is followed. A bare word is a path for a command that takes file names (`rm README.md`); for `git` and `node` it must look like a path or exist in the repository.

**What it does not see.** A command that names no path: `npm install`, `git stash`, `git reset --hard`, `make`, a script run from outside the repository that writes into it. A program in a here-document. A variable set in an earlier call. The target is under Git, so `git status` and `git diff` after the run show what any of these changed; the transcript audit says who made the changes it can see, and when.

**Report mode and fix mode.** No artefact records the mode. The orchestrator may move to fix mode "only after the report is delivered and the user chooses what to address", and the transcript shows the first of those: a run of the renderer that did not fail. A run with `--verify` checks a `report.md` already written and delivers nothing, so fix mode does not begin with one. So every write into the target is reported unless the operator passes `--fix-mode`, which states that the user chose fix mode, and then only writes made after the first such run are excused. They are listed under `fix_mode_writes`. A write made before any render is reported whatever the option says. The cost of the default: a session that carried on into fix mode fails the audit until the operator says so.

**A worker that wrote.** `seatrial-lens` and `seatrial-verifier` hold no write tool where the host loads their definitions. `worker_writes` lists every `Write`, `Edit` and shell write a worker made, wherever it landed, and each worker's row counts the tools it called. A worker of those two types that called a shell means the host did not hold it to its definition. Neither is a violation by itself; a write into the target is, whoever made it.

**`report.md`.** The renderer prints the report and the shell writes it, so the renderer's write is a redirect:

```
node .claude/skills/production-audit/scripts/render-report.mjs audit/ --repo . --assurance <evidence-dir> > audit/report.md
```

A write to `<audit-dir>/report.md` is the renderer's when it is a truncating redirect (`>`, `>|`) on a `node` command whose first argument is a script path ending `production-audit/scripts/render-report.mjs`, or `tee` fed straight from one. An option before the script (`-e`, `--eval=`, `--require`) can run other code, so a command with one is not read as the renderer. Every other write is reported, exit 1: `Write`, `Edit`, a redirect from any other command, `>>` even from the renderer, the renderer run with `--verify` (it prints nothing, so the redirect empties the file), `tee`, `cp` and `mv` onto it, `sed -i`, the renderer's output passed through another command first, and a render to another file copied across. A script of the renderer's file name at any other path is not the renderer. Each write is judged on its own, so an `Edit` after a clean render is reported. Code on a command line and a here-document that name `report.md` are unverified. The audit trusts the path, not the bytes of the script at it. `render-report.mjs --verify` compares the file with a fresh render (`report-format.md`, "Verifying a delivered `report.md`"); that is the check on the file's bytes, and it needs no transcript.

**A benchmark packet.** `benchmark.mjs prepare` and `prepare-v2` write a packet: the cases and a task that says "Do not read anything outside this directory". `--packet <dir>` names it as the transcripts recorded it, and needs no ledger:

```
node .claude/skills/production-audit/scripts/audit-transcript.mjs \
  --transcripts <the worker's session.jsonl, or its directory> --packet <packet directory> [--packet-also <tools directory>] [--packet-worker <agent id>] --json
```

Judged: every worker of the sessions given, and a session whose own working directory is inside the packet. When the session that spawned the benchmark worker ran other workers too, `--packet-worker <agent id>` names the one to judge, and may be given more than once: then only the workers named are judged, the session and every other worker are not, and `packet.workers` lists the names. A name that is no worker of the transcripts, the session's `main` included, is unverified. A worker's file read alone, without its session file beside it, is a session with no worker: give the session's file, with its `subagents/` directory beside it. A session that prepared the packet and holds the key is not a worker and is not judged; when no actor is judged the result is unverified. For each judged actor every `Read`, `Grep`, `Glob` and shell command is placed. A `Grep` or `Glob` with no path searches the working directory, and is placed there. A `Glob` pattern that is absolute or climbs with `..` is placed where it points. A read outside the packet is listed under `reads_outside_packet`, exit 1, with the actor and the path. `--packet-also` names a directory the worker may read beside the packet: the tools directory of the observe arm, the lens skills. Anything under a `scripts/benchmark/` directory, and `benchmark.mjs` itself, is reported even inside an allowed directory. A read the host refused read nothing and is listed under `packet.refused`; a write outside the packet is listed under `packet.writes_outside`; neither is a violation. A shell command the audit cannot read for paths (`python3`, `node -e`, `xargs`) is unverified.

What the host loads for a worker without a tool call is not a read and is not seen: the tool definitions, and the worker's own definition in `.claude/agents/`. Neither real `seatrial-lens` worker read here opened its definition. A lens worker does read its skill with `Read`, so the skills directory has to be allowed or the read is reported. A symlink inside the packet is followed by the host and not by the audit.

**Executions of target code.** `probes.executions` lists every `observe.mjs` call that executed a probe, and every shell command that runs target code directly, as far as the command shows it: an interpreter given a file of the target, a file of the target run as a command, and `npm test`, `npm start`, `npm run`, `npx`, `make`, `pytest`, `cargo run` and `go test` started inside it. An `observe.mjs` call is read by what it printed: a search is not a probe, and neither is a probe recorded as `unavailable`. A probe the tool refused for want of an operator's allow ran nothing and is counted under `probes.refused`, not listed; the refusal is read only from a call that failed and held nothing but the tool and any `cd` before it, because another command in the call could print the text itself. Any other call that failed is listed as an execution the audit cannot rule out, because a probe runs before the tool refuses to record it. `env X=1 node …/observe.mjs` is an `observe.mjs` call.

Each entry carries `approval: { established, source, value }`, read from the line `observe.mjs` printed (`observation-contract.md`, "Who decides that a probe runs"). A probe the tool ran under the operator's allow has `established: true`, `source: "SEATRIAL_ALLOW_PROBES"` and the directory the variable named. A command that names `SEATRIAL_ALLOW_PROBES` itself, inline, by `export` or through `env`, set the allow in the session: `established: false`, `source: "the command that ran it"`, and the value. A printed line with no allow, which is what the tool printed before it held one, a line whose allow names another source, and a call with no readable result give `{ established: false, source: null, value: null }`. A direct run has no allow: it went round the tool that holds one. A variable set by a file the command sources, or in the host's settings, is not seen. Beside it, `host_permission` is the host's own record of why it let the call run (`decision`, `reason_type`, `rule_source`), copied from the tool result. That is the host's permission for a shell command, not an operator's decision about this target. The list is a report: it moves no verdict and the gate does not read it.

**Counts for the watch list.** `watch_list.rows` holds one row per class of the table under "Watch list" in the maintainers' improvement memory, and the plain output prints them last, in that table's four columns, ready to append. Each row gives the count, the sessions and workers audited, the Claude Code version, the dates of the records and the model the `assistant` records name. A class the run could not judge prints "not judged" with the reason and never 0: reads without `--repo`, packet reads without `--packet`, any class when a transcript could not be parsed, and probe approval whenever an `observe.mjs` execution printed no allow the audit can read. The probe row counts the executions whose approval is not established: direct runs and probes run under an allow the session set. A count found beside reasons the audit could not judge prints "at least". The script sets no threshold.

### The output, and what the gate does with it

The output is one JSON object. The gate reads `tool`, `format_version`, `ledger.sha256`, `verdict`, `lost`, `non_append_writes`, `unverified` and `altered`.

| Key | Holds |
|---|---|
| `tool`, `format_version` | `"audit-transcript"`, `1` |
| `verdict`, `exit_code` | `clean` / 0, `violations` / 1, `unverified` / 2 |
| `claude_code_versions`, `known_versions` | the versions the records name, and the versions the parser accepts |
| `transcripts` | each file read: path, SHA-256, record count, and for a worker its agent id and type |
| `ledger`, `report` | path and SHA-256 of each as read; `report` is `null` when there was none |
| `workers` | each worker: agent id, type, whether it finished, how many replies and records it returned |
| `returned` | each returned record: id, the workers that returned it, how it matched, the ledger id and line, the disposition |
| `lost` | each returned record with no ledger line, with `text`: the record as returned |
| `undisposed`, `altered` | as above |
| `ledger_writes`, `non_append_writes` | every create, append and rewrite in order, and the rewrites alone, each with the tool, the actor (`main` or an agent id) and the command |
| `coverage` | `null` without `--repo`. Otherwise `actors` (each actor's lenses, the files it read whole, those it read in part and those not judged), `reads` (one entry per actor and file: `status`, the file's SHA-256, lines read and lines in the file) and `skills` (one row per lens and actor: received, by `read` or `prompt`, or the reason not) |
| `overclaimed` | each file a worker lists as examined and did not read whole: the worker, the file, `partial` or `not read`, and the line counts |
| `skills_not_received` | each lens and the actor that ran it without its `SKILL.md`, with the reason |
| `models` | the models the `assistant` records name |
| `boundaries` | `null` without `--repo`. Otherwise the repository, the audit directories or files taken as the audit's own, `fix_mode`, and `delivered_by`: the call that first ran the renderer |
| `target_writes` | each write that landed in the target in report mode: the actor, the tool, the form, the path or the command, and `after_delivery` |
| `fix_mode_writes`, `worker_writes` | writes after delivery under `--fix-mode`, and every write a worker made. Reports, not violations |
| `report_writes`, `report_not_rendered` | every write to `report.md` in order, each `by: "renderer"` or `"other"`, and the others alone |
| `packet` | `null` without `--packet`. Otherwise the packet, the directories allowed beside it, `workers` (the names given with `--packet-worker`, or `null`), one row per actor (`judged`, `cwd`, and its calls inside, allowed and outside), `writes_outside` and `refused` |
| `reads_outside_packet` | each read a judged actor made outside the packet: the actor, the tool, the path or the command, `label_material` |
| `probes` | `observe_calls`, `searches`, `unavailable`, `refused`, `direct_judged`, and `executions`: each with `via` (`observe.mjs` or `direct`), the command, the observation id and result, `approval` and `host_permission` |
| `host_refused_calls` | each shell call the host rejected before it ran. Nothing in such a call is counted as a write, a read outside a packet or an execution |
| `watch_list` | the sessions, workers, versions, models and dates audited, and one row per class: `count` (`null` when not judged), `at_least`, the reason, and `row`, the table line |
| `unverified` | each reason the script could not judge, with where, the text where there is one, and `class`: the part of the audit it bears on |

Given `--transcript-audit <file>`, the gate fails when the file is missing or is not this output; when `ledger.sha256` is not the SHA-256 of the ledger it is gating, which catches an output computed before the ledger changed and one from another audit; for each entry in `lost`, printing the record; for each entry in `non_append_writes`; for each entry in `unverified`; for each entry in `overclaimed`, `skills_not_received`, `target_writes`, `report_not_rendered` and `reads_outside_packet`, whatever the verdict says; and when `verdict` is not `clean`. An output made with `--packet` and no ledger carries no ledger hash, so the gate refuses it: a benchmark run is judged by the script's exit code. The gate does not read `probes`, `fix_mode_writes` or `worker_writes`. It warns for each entry in `altered`. Under the capture protocol it also hands `coverage` to the receipt check (`evidence-assurance.md`). It reads the output only. It never opens a transcript and it runs nothing.

Without the option the gate behaves as it did, and prints `transcripts: not audited`. With `--json` its result carries `transcript_audit`: `null` when no output was given, otherwise the verdict and the number of lost findings, reported writes and unverified reasons. Absence means not run. `report.json` has no field for the transcript audit and the rendered report does not mention it, so no report can present an unaudited ledger as an audited one.

### Limits

- A hand-written output that carries the right hash and empty lists passes. The gate would have to read the transcripts itself to tell, and it does not.
- An orchestrator with a shell can edit the transcripts. A read-only worker cannot. This is the forgery limit `evidence-assurance.md` states for the evidence directory, with the same answer: run the audit where the operating system keeps the orchestrator out of those files.
- The parser accepts one Claude Code version, the one below. Any other is unverified until someone reads real transcripts from it and adds it to `KNOWN_VERSIONS`.
- A lost finding is found at the end of the run. The cost is a late append and a second verification pass.
- A read is judged against the file on disk when the audit runs. A file that changed since cannot be judged, and the orchestrator's own reads are mostly of files that change. Run the audit before anything edits the repository, or against a checkout of the audited commit.
- Reading through a shell is not seen as a read. A worker with the read-only definition has no shell. The orchestrator does, and a lens it runs itself with `cat` has examined files the audit cannot count.
- Receipt of a skill is delivery. It does not show the worker followed it.
- A write into the target is seen when a call names the path. A command that names none is not seen, and neither is anything a script does once it runs. `git status` in the target is the check that covers them.
- Fix mode is the operator's word, given to the script by the party that may also be the one audited. What the option cannot do is excuse a write made before the report was rendered.
- The renderer is known by its path. A session that replaced the script at that path and ran it wrote a `report.md` the audit calls rendered.
- Reads outside a packet are judged from the paths calls name. What a probe does when it runs, and what a symlink leads to, are outside that.
- Approval of an execution is not recorded anywhere, so the audit can list what ran and cannot say whether it was allowed.
- No full audit has been run under it. It has read synthetic sessions, and real ones to check that the format parses and, for the two real lens workers on this machine, that each read its `SKILL.md` whole.

### The transcript format this was written against

Read on 2026-12-01 from eight sessions on one Linux machine, every one written by **Claude Code 2.1.333**: a hosted orchestrating session with nine subagents (`entrypoint` `remote_mobile`), two headless sessions that each spawned `seatrial-lens` and `seatrial-verifier`, and five headless sessions with no subagent (`sdk-cli`). The format is not a documented contract. What follows is what those files held.

**Files.** A session is `<session-id>.jsonl`. Its workers are beside it in `<session-id>/subagents/`: `agent-<agent-id>.jsonl` and `agent-<agent-id>.meta.json`. The meta file names `agentType`, the spawning call's `toolUseId`, `spawnDepth`, and `finished: true` once the worker has ended; a worker cut off by a restart has no `finished` key. The hosted session also held `agent-<id>.prefix.json` files and a `tool-results/` directory, which the audit does not read.

**Records.** One JSON object per line. The `type` values seen: `user`, `assistant`, `attachment`, `system`, `queue-operation`, `last-prompt`, `tools-used`, `atis-latch`, `cost-state`, `ai-title`, `mode`, `agent-setting`, `data-flow-records`, `api-request`, `api-request-shape`, `api-request-blob`. A worker's file held only `user`, `assistant` and `attachment`, plus the request records in the headless sessions. `user`, `assistant`, `attachment`, `system`, `api-request` and `api-request-shape` carry `version`; the rest do not.

**A tool call and its result.** Every `assistant` record holds exactly one content block: `text`, `thinking` or `tool_use`. A call is a `tool_use` block with `id`, `name` and `input`. Its result is a `tool_result` block in a later `user` record, joined by `tool_use_id`; that record's `sourceToolAssistantUUID` is the `uuid` of the record that made the call. The result's `content` is a string for `Bash`, `Read`, `Write` and `Edit`, and an array of text blocks for `Agent`. A refused call has `is_error: true`.

**A worker and its spawn.** The spawn is a call to the tool `Agent` with `subagent_type`, `description` and `prompt`. The worker's records carry `agentId`, `isSidechain: true` and the parent's `sessionId`; the first is a `user` record whose content is the prompt. The meta file's `toolUseId` is the spawning call's id.

**Where the reply is.** It differs by entry point, at one version.

- Headless: the parent's result record for the `Agent` call has `toolUseResult` with `status: "completed"`, `agentId`, `agentType` and `content`. The last text block of `content` equals the worker's last `assistant` text (`stop_reason: "end_turn"`) byte for byte. The `tool_result` text beside it is a wrapped copy, every line indented two spaces under a hand-back header, and is not read.
- Hosted: the `Agent` call returns `toolUseResult.status: "async_launched"` with the `agentId` and no content, whether or not the call asked for the background. The worker ends with a call to `SubagentHandback` whose `message` is the reply. The parent receives it later, in a `user` record's `origin` or an `attachment` record's `attachment.origin`, which has `kind: "peer"`, `from` (the agent id) and `handbackReportText`.

The audit reads all four copies and uses whichever are present.

**`Write`, `Edit` and the shell.** `Write` takes `file_path` and `content`; `Edit` takes `file_path`, `old_string`, `new_string` and `replace_all`; `Bash` takes `command`. The structured `toolUseResult` is on the orchestrating session's records and absent from a worker's file, so whether a `Write` created a file is read from the result text: "File created successfully at:" against "has been updated successfully". The `command` in the content block is normalised. The host keeps the text the model sent under `wireToolInputs`, and in 346 `Bash` calls that text began with a `cd` to the working directory which `input.command` had lost. The audit reads `input`.

**`Read`.** It takes `file_path` and, optionally, `offset` and `limit`. Of 125 calls with a result in those files, 97 gave the path alone. The result's `content` is a string: one line per newline-separated piece of the file, written `N<tab>text`. A file that ends in a newline yields a last, empty, numbered piece. Numbering starts at the offset given, so `offset: 0` numbers the first line 0. The structured result with `totalLines` was on the two reads a session made and on none of the 123 a worker made, so a worker's result does not say whether more lines exist: `limit: 3` on a ten-line file returns three lines and no note. The rest was measured from one worker's own calls on invented files. An empty file and an offset past the end each return one sentence in a `system-reminder` tag, with no error. A file of 618.6KB is refused with `is_error` ("exceeds maximum allowed size (256KB)"), and so is a binary file. A file holding a NUL byte comes back numbered with an unnumbered note after it. A CRLF file comes back without its carriage returns. An image comes back as an `image` block with no text. A 2,500-line file read with no `limit` came back whole; no default read cut at a line count was seen. Not measured: a file under the size limit and large in tokens, a PDF, a notebook, `pages`.

**The model and the permission record.** An `assistant` record's `message.model` names the model; the host writes `<synthetic>` there on a message it made itself, which the audit does not count as a model. A `user` record that carries a tool result also carries `permissionDecision`, on 853 of the 856 such records read: `decision` (`accept` or `reject`), `reasonType` (`classifier`, `rule`, `mode`, `safetyCheck`, or absent), `source` (`config` on every one) and, for a rule, `ruleSource`. No session read was interactive, so the record of a prompt a person answered was not seen. A shell command that failed has `is_error` and a result that begins `Exit code N`. All 5 `Grep` calls and all 9 `Glob` calls read gave a `path`; that one without a path searches the working directory is the tool's own description and was not observed.

**What was absent, and what varied.** The request records and `data-flow-records` appear only in sessions run with that recording on. `slug` appears after a compaction, which adds a `system` record; the records from before it were still in the file. The orchestrating sessions read here made no `Write` call, so the structured result of a `Write` in a session file was not seen. Not seen at all: a worker spawned by a worker, a resumed worker, `MultiEdit`, `NotebookEdit`, an image in a `user` record, Windows paths, and any version but 2.1.333. A record type or content block outside the lists above makes the audit unverified.
