# Observation contract (`seatrial-observation/1`)

A quotation shows that text exists. It cannot show that a guard is absent elsewhere, or that the code misbehaves when run. An observation is a recorded search or probe run against the captured snapshot, stored so the gate can re-derive its conclusion. Use it with the capture protocol in `evidence-assurance.md`; the report declares `assurance_version: 2`.

The audit stays read-only. Probes run in a temporary copy of the tracked files. The audited repository is compared with its manifest before and after every observation, and a run that changed it is discarded.

## Evidence kinds

Each verified finding names one basis in `verification.basis`. The gate checks the claim against the records. Claiming less than the records support is allowed; claiming more fails.

| Basis | What was done | What it shows | What it does not show |
|---|---|---|---|
| `source-quote` (default) | Exact lines quoted and independently reviewed | The text exists at that location | Behaviour; absence of a guard elsewhere |
| `static-search` | A regular-expression scan over the inventory, replayed by the gate | The pattern is present or absent in the scanned files | That the pattern was the right one to search for |
| `runtime-observation` | A probe executed snapshot code and a step deviated from the contract | The behaviour occurred for that input | That the cited lines cause it |
| `runtime-reproduction` | The same, and the deviation disappeared when the cited file was replaced with a control version | The behaviour occurs and depends on the cited file | Behaviour for other inputs; exploitability in production |
| `simulated-test` | A probe ran a model or stand-in, not the snapshot code | The reasoning is executable | Anything about the real code |

Fidelity is declared per probe: `real`, `stubbed` (name every stub in `stubs`) or `simulated`. The tool cannot tell a faithful stub from a convenient one. The reviewer states that judgement in `observation_review`.

## Recording an observation

The controller runs the tool. Workers draft specifications and probes and return them as text: `seatrial-lens` and `seatrial-verifier` hold no tool that writes a file or runs a command. The controller saves each specification and its probe files as returned, outside the audited repository, and runs the tool on them. Only the controller writes to the evidence directory.

A worker cannot try a probe before it hands one over, so a probe that errors comes back to the controller, which records the error and may ask a worker for a corrected one. Both records stay: the gate fails a report that leaves out a failed attempt.

```bash
node .claude/skills/production-audit/scripts/observe.mjs <repo> <evidence-dir> <spec.json>
```

Common specification fields: `kind` (`search` or `execution`), `actor`, `subject`, `claim`, `targets`. The first three are single lines (100, 100 and 500 characters); they are printed in the report. The subject is the ledger finding id the observation tests, a website topic or feature id, or a label such as `exploratory`. Targets are inventoried files the observation concerns. Ids are assigned in order: `OBS-001`, `OBS-002`.

### Who decides that a probe runs

Executing the target is the operator's decision, made before the session starts. The tool holds it as an allow: the environment variable `SEATRIAL_ALLOW_PROBES`, set to the absolute path of the audited repository or of a directory above it, in the environment that starts the session.

```bash
SEATRIAL_ALLOW_PROBES=/path/to/target claude
```

With no allow, an empty one, a relative path, a path that names no directory, or a directory that does not hold the repository, `observe.mjs` refuses an execution specification with exit 2 and a line on stderr that begins `probe refused:`. The refusal comes after the specification validates and before a probe file is read or a snapshot copied: nothing executes and nothing is recorded. `observe()` in `observation.mjs` reads the allow, so a caller that imports the module meets the same refusal. A search and an `unavailable` record execute nothing and need no allow. The tool never prompts and never reads stdin. Paths are compared after symlinks are resolved, so a directory reached through a link is the directory it points to.

An executed probe's printed line carries `approval: { "source": "SEATRIAL_ALLOW_PROBES", "value": <the directory as set> }`, for the session transcript. The observation record does not hold it and the gate does not read it; `audit-transcript.mjs` does (`ledger-and-reconciliation.md`, "The boundaries of a session"). The probe's own environment is scrubbed and does not receive the variable.

What the allow stops: a probe in a session the operator started without it, and a probe against a repository outside the directory it names, so an allow left over from one target does not approve another. What it does not stop: an agent that holds a shell can set the variable. Claude Code 2.1.333 keeps no shell export from one call to the next, so the agent has to set it in the command that runs the tool, or in a file that command reads. The transcript audit reports the first as an allow the session set. The second, and an allow put in the host's settings, it does not see. Nothing here prevents a probe the session approved itself; the first kind is found after the run. A `seatrial-lens` or `seatrial-verifier` worker holds no shell and cannot run the tool. To run the suite's own tests, or the base branch's through `check-diff.mjs`, an operator who accepts that those tests execute their fixture probes sets the allow to the system's temporary directory.

### Search

```json
{ "kind": "search", "actor": "reviewer-1", "subject": "SEC-004",
  "claim": "No ownership comparison exists on the record path.",
  "targets": ["src/records.js"],
  "search": { "pattern": "owner|userId\\s*===", "flags": "i", "include": ["src/"], "expect": "absent" } }
```

The scan is line-based over tracked, non-excluded text files whose path starts with an `include` prefix (all files when omitted). Flags are limited to `i` and `u`; patterns to 300 characters. Lines beyond 4,000 characters are truncated and counted. Binary files are skipped and counted. The record stores the match count, up to 500 locations and a digest of all of them. `holds` is true when the count agrees with `expect`.

Record the search that could refute the claim, across the whole inventory. A zero-match search for a pattern nobody would write proves nothing; the reviewer assesses pattern choice.

### Execution

```json
{ "kind": "execution", "surface": "process", "fidelity": "real",
  "actor": "reviewer-1", "subject": "SEC-001",
  "claim": "A backslash path leaves the application origin.",
  "targets": ["src/redirect.js"],
  "probe": { "files": ["probe.mjs"], "command": ["node", "{probe}/probe.mjs"] },
  "control": { "replace": [{ "file": "src/redirect.js", "with": "redirect.control.js" }] },
  "links": ["node_modules"], "env": { "NODE_ENV": "test" }, "timeout_ms": 60000 }
```

Probe and control paths are relative to the specification file. The command is an argument array run without a shell, with `{probe}` and `{snapshot}` substituted. The working directory is the snapshot copy. `links` symlinks untracked dependency directories from the repository into the copy; tracked paths and `.git` are refused. A linked directory is the real one and the probe can write to it.

The probe receives a scrubbed environment: `PATH`, a temporary `HOME`, the declared `env` values and four variables.

| Variable | Use |
|---|---|
| `SEATRIAL_SNAPSHOT` | Root of the snapshot copy. Import or start the target from here. |
| `SEATRIAL_PROBE` | Directory holding the probe files. |
| `SEATRIAL_STEPS` | Append one JSON object per line: `{"action", "expected", "observed"}`. |
| `SEATRIAL_ARTEFACTS` | Write screenshots, traces or logs here (20 files, 5 MB each). |

A step states the action taken with its exact input, the outcome the application's contract requires, and the outcome seen. The tool compares `expected` with `observed`; the probe does not announce a verdict. Results:

- `deviation`: the probe exited zero and at least one step differed.
- `conforms`: the probe exited zero and every step matched.
- `error`: non-zero exit, timeout, no steps or malformed steps. A crash after a deviating step is still an error.
- `unavailable`: recorded with `"unavailable": "<reason>"` in place of `probe` when the environment cannot run the check. It supports nothing and appears under what could not be assessed.

The control is a full replacement for one or more inventoried files, usually the smallest change that should remove the defect. After a deviation the tool makes two more runs in fresh copies, each with a fresh copy of the probe files, in an order the probe is not told: the control, and the unchanged subject again. Control status:

- `discriminating`: the control conformed and the repeat deviated again.
- `non_discriminating`: the control still deviated, so the probe does not depend on that code.
- `unstable`: the control conformed and so did the repeat. The first deviation came from something other than the code.
- `failed`, `absent`, `not_run`: the control errored, was not supplied, or was not needed because the subject conformed.

The replacement is never applied to the audited repository and is not a fix recommendation.

## What the report declares

- `assurance_version: 2` and `coverage.observation_head`: the last record's `receipt_sha256`, or the manifest hash when there are none.
- `verification.basis` and `verification.observations` on findings. A survivor cites observations recorded for the findings merged into it.
- `observations` on a dropped entry.
- `observation` on a website evidence entry. Under version 2, `interactive` and `rendered` evidence must name a completed `web` observation whose subject is that topic or feature id.
- `coverage.other_observations`: ids recorded for no finding, such as exploratory searches.
- `stack_profile.data_class_searches`: when `data_classes` holds no regulated class, the six regulated-field searches of `stack-adaptation.md`, each recorded with subject `data-classes`.
- `observation_review` on the review record of any verified finding that cites an observation: what was run or searched, how it exercises the cited code, what it cannot show.

## Gate rules

`audit-check.mjs --repo <repo> --assurance <evidence-dir>` re-derives rather than trusts. It fails when:

- the observation chain is broken, reordered, from another run or differs from `coverage.observation_head`;
- records exist and the report declares version 1, or a legacy report cites observation-backed evidence;
- a stored specification, probe, output, step record, artefact or control replacement differs from its recorded hash;
- a replayed search returns a different result, or a recorded probe result disagrees with its stored steps;
- any observation is unaccounted for. Each is cited exactly once, on the disposition of its subject. A failed attempt cannot be left out;
- a cited observation was recorded for a different subject, or its targets do not include the finding's location;
- the basis claims more than the records support. A search backs a finding only if it read the finding's file, and a `present` result only if a match lies in the finding's files. A reproduction backs a finding only if every file its control changes is one the finding names, its primary location among them;
- the store directories under `observations/` are not exactly the records in the chain;
- a verified finding has no reproduction of its own, and any real probe that targeted its files conformed, without `verification.observation_conflict_note` (at least 20 characters; rendered as a warning). The rule reads the probe's targets, so recording it under another subject or citing it elsewhere changes nothing. An uncontrolled or simulated deviation does not cancel a conforming run. When the conforming probe tested a different claim in the same file, the note says so;
- a dropped finding's files hold a reproduction with a discriminating control that no verified reported finding cites. Report the defect at the severity its consequence supports;
- `stack_profile.data_classes` holds no regulated class and `stack_profile.data_class_searches` does not cite each of the six regulated-field searches of `stack-adaptation.md` in its pinned form (the exact pattern, flags `i`, no `include`, `expect: "absent"`), or one of them matched. A report that leaves `data_classes` out draws a warning;
- the source changed after capture. Restart capture; observations do not carry across snapshots.

The gate replays searches and re-hashes artefacts. It never executes a probe.

## Limits

- The tool is not a sandbox. It scrubs the environment and isolates the file tree; it does not block the network or contain a hostile target. Run probes only where executing the target is acceptable, never against a production service, real accounts or paid APIs.
- The decision to execute is held by an environment variable, which anyone with a shell in the session can set ("Who decides that a probe runs"). The observation record does not hold it. After the run `audit-transcript.mjs` lists every probe this tool executed with the allow it printed, and every command that ran target code without the tool, with no allow (`ledger-and-reconciliation.md`, "The boundaries of a session"). The list says what ran and under what allow. It cannot say the operator set it.
- Hash chains detect change relative to the declared head. An actor who can rewrite the whole evidence directory can forge a consistent one, and one who can delete the last record and its store can hide it, because the head is declared by the report. Controller isolation is still required; a controller that wants more keeps each head outside the directory.
- The before-and-after comparison covers tracked files. A probe can write to linked directories and to any other path its user can reach.
- A probe that keeps state outside its working directory and counts its runs can still fake a control one time in two. The repeat run and the hidden order make that unreliable, not impossible. The reviewer reads the probe.
- A probe that reads source text and pattern-matches it will pass a control without executing anything. That is a static check; record it as a search. The reviewer's `observation_review` is the control against this.
- A conforming probe shows that one input conformed. It does not show the defect is absent.
- Timing-dependent probes can differ between runs. State the dependence in the claim, or record the non-determinism as a limitation.

## Adapters

An adapter is a probe convention. The record format does not change. A new surface needs only a probe that writes steps and artefacts.

- **`process`**: import or start the target from `SEATRIAL_SNAPSHOT` and call it. Implemented and tested.
- **`web`**: the probe serves the snapshot on a loopback port, drives a browser, writes one step per user action with the expected and observed page state, and saves screenshots or traces as artefacts. The browser library belongs to the controller's environment and never to this repository. `fixtures/observation/web-journey/` holds a working example.
- **`game`**: the probe launches a headless or scripted build, feeds an input script, and writes one step per checkpoint: expected and observed state, frame or tick, with captures as artefacts. No example ships yet. Record `unavailable` with the reason until a build can run.

Surface names are a closed list in `observation.mjs` (`SURFACES`). Adding one is a contract change: bump the format version if any record field changes meaning.

## Handing findings to another tool

`export-findings.mjs` writes a `seatrial-findings/1` bundle from a gated audit. See `findings-interchange.md`.
