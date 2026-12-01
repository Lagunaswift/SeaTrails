# Operator's guide — running seatrial well

How to run the full audit suite against a target repo with a capable agent (Claude Opus 4.8 or better) and get the trustworthy-report behaviour the architecture was built for. The orchestrator's own docs (`skills/production-audit/SKILL.md` + `references/`) are the contract; this guide is the operational layer around them: installation, subagent orchestration, budgeting, and what to do when the gate fails.

## 1. Install into the target repo

The suite is drop-in: copy the skills tree into the target repo's `.claude/skills/` and the two worker definitions into its `.claude/agents/`, then remove the detection benchmark from the copy.

```bash
# from the seatrial repo root
mkdir -p /path/to/target-repo/.claude
cp -R skills/. /path/to/target-repo/.claude/skills/
cp -R agents/. /path/to/target-repo/.claude/agents/
rm -rf /path/to/target-repo/.claude/skills/production-audit/scripts/benchmark \
  /path/to/target-repo/.claude/skills/production-audit/scripts/benchmark.mjs \
  /path/to/target-repo/.claude/skills/production-audit/scripts/test-benchmark.mjs
```

What lands: every skill directory and the two definitions, less the benchmark. `scripts/benchmark/` holds both corpora with their labels, the claims and the checks that decide them, the adjudications and the keys of past runs, and `benchmark.mjs` and `test-benchmark.mjs` read them. Installed, they sit where any worker allowed the skills can open them. The benchmark runs from a seatrial checkout (`references/evidence-assurance.md`), so a target needs none of it. Without the `mkdir`, `cp` stops on a target that has no `.claude/` directory yet. The consistency checker fails an install step in these docs that leaves a file of that material behind.

Every internal path in the suite (`node .claude/skills/production-audit/scripts/...`, registry skill paths) assumes exactly this location. Nothing needs installing beyond the two copies: the gate/render scripts are zero-dependency Node 16+, and `ui-ux-pro-max` (only needed in the fix phase) wants a stock Python 3.

The second copy is what makes the lens and verifier workers read-only. `agents/` holds `seatrial-lens.md` and `seatrial-verifier.md`, each a Claude Code subagent definition with `tools: Read, Grep, Glob`. Claude Code loads project definitions from `.claude/agents/`: on version 2.1.333 both names appear in a new session's agent list. Skip the copy and the orchestrator has no such worker to spawn. It is told to say so before any lens runs, and a run that goes ahead uses workers that may hold a shell and write tools. A definition of the same name supplied through managed settings or the `--agents` flag takes precedence over the project's, so check for one before relying on these.

In the **target** repo, make sure audit artifacts can't be committed: seatrial's own `.gitignore` lines are the model (`*report*.json`, `*report*.md`, the audit dir). The report names real findings about a live app — treat it like a pentest report.

## 2. Session setup

- Create an audit directory (e.g. `audit/`) in the target repo for `raw-findings.jsonl` and `report.json`.
- Invoke the `production-audit` skill ("run a full production audit of this repo"). The agent walks Stages 0–5; there is deliberately no end-to-end command.
- Keep the target repo checked out locally — the gate's `--repo` flag validates every cited file:line against it, and you always want that on.

## 3. Orchestrating the lenses with subagents

Stage 0 (stack profile — including `data_classes`, which arms the compliance gate) and Stage 1 (lens selection, stated scope) are cheap: do them in the main context, and record them in `report.json` immediately.

Stage 2 is the bulk of the run and is where a strong operator model pays for itself. The pattern that works:

- **One `seatrial-lens` subagent per lens**, spawned by that name and run in parallel batches by registry priority (priority 1 first: code-audit, ai-saas-security; then 2: scaling, ops, privacy, dependency, infrastructure; then 3–5). Parallel atomic lenses are safe: the workers only read, and the orchestrator alone appends, one reply at a time; nothing reconciles until Stage 3.
- **The subagent prompt is scripted** by `references/running-the-lenses.md` §5 and it is not optional. Each subagent must be told: read `.claude/skills/<lens>/SKILL.md` and its references first; follow its passes adapted to the stack profile (pass the profile in); emit findings in the canonical schema with the lens's prefix; the schema **overrides** the backing skill's own output-format prose. A subagent that skips the skill produces ad-hoc findings — the quality difference is the entire point of the suite.
- **Append, never summarise.** Each finding goes into `raw-findings.jsonl` as discovered, verbatim, in schema shape. The historical failure this prevents: a run that compressed ~60 findings to ~45 in a summarising step and lost criticals. The workers return their findings as JSONL text and hold no tool that could append; the orchestrator appends each line mechanically, as each worker returns.
- **Ids must be unique across the run** — prefixes keep lenses disjoint; let each subagent number from 001 within its prefix.
- **Synthesis ordering is hard:** `soc2-compliance` runs after the atomic lenses (it reads the ledger). `adversary-emulation` runs **only after Stage 3–4 reconciliation is frozen** — hand it the reconciled, verified finding set, never the raw ledger. The harness hard-fails chains that reference dropped/merged ids, so running it early wastes the whole pass.

Stage 3 (merge) and Stage 4 (adversarial verification) want fresh eyes: a `seatrial-verifier` subagent per critical/high finding, prompted to *disprove* it against the actual code, returning the structured verdict (status + evidence quote + note). Reasoning-typed findings get their inference attacked, not just their citation. Record verdicts into the findings; move refuted ones to `dropped` with reasons. The verifier returns its verdict as JSON text; the orchestrator does the recording.

### What the read-only workers cover, and what they do not

| Limit | State |
|---|---|
| A lens or verifier worker changing the target, the ledger, `report.json` or the evidence directory | Held on a host that loads the definitions: a worker spawned as `seatrial-lens` or `seatrial-verifier` has no `Edit`, `Write` or `Bash` tool. Claude Code's documentation says the allowlist shuts out MCP tools as well; no run for this guide had an MCP server connected. |
| The orchestrator changing any of them | Not prevented. It keeps a shell and write tools for the whole run. Reported after it: given `--repo`, the transcript audit lists every write that landed in the repository outside the audit directory, with the actor that made it, and every write to `report.md` the renderer did not make. The gate fails on each. A command that names no path (`npm install`, `git reset --hard`) is not seen. |
| A host that does not read `.claude/agents/`, or an orchestrator that spawns a general-purpose worker | Not held. Either can give the worker a shell and write tools. The orchestrator is told to record this in the report's `limitations`, and nothing checks that it did. |
| A worker reading what it should not | Not held. A worker can read any file the session can, the evidence directory included. For a benchmark worker the transcript audit lists every read outside its packet afterwards (`--packet`). |

To see which worker ran, look in the session's transcript directory. Claude Code writes one transcript per worker under `subagents/`, with an `agent-<id>.meta.json` beside it whose `agentType` reads `seatrial-lens` or `seatrial-verifier`. Any other value is a different worker. That layout was seen on 2.1.333; it is the host's and can change.

The transcript audit below reads those files after the run. With `--repo` it reports each write into the target, each worker that wrote anything, and each `seatrial-lens` or `seatrial-verifier` worker that called a tool its definition does not give it. It sees a write when a call names the path, so run `git status` and `git diff` in the target as well: Git shows what changed, and the transcripts show who changed what they can see.

The restriction has a cost. A worker cannot try a probe or run a search, so anything that must run goes through the orchestrator, one round trip each, and a check that needs a command comes back as blocked.

## 4. Budgeting and staging — decide before you start

A full sweep on a real codebase rarely fits one session. The orchestrator's rule: **decide up front** whether this is a one-session or staged run, and if staged, run highest-stakes lenses first (security → AI security → correctness → scaling/ops/privacy) and deliver an explicit partial report — `scope.partial: true`, deferred lenses named, the PARTIAL stamp in the method line. The gate enforces the honesty; you supply the plan.

Resuming: re-state scope, list what already ran and where that report is, run the remainder, reconcile against the same ledger. The two reports together cover the set without re-work.

Cost intuition for a capable model: the lens sweep dominates (each subagent reads a large slice of the repo); verification is a set of small, focused reads; merge/report are cheap. If the budget is tight, cut lens *count* by priority, never lens *depth* — a shallow pass that misses things but reports "covered" is the failure mode; a deferred lens honestly named is fine.

## 5. Gate, render, deliver

```bash
node .claude/skills/production-audit/scripts/audit-check.mjs audit/ --repo .
node .claude/skills/production-audit/scripts/render-report.mjs audit/ --repo . --assurance /external/evidence/run-01 > audit/report.md
```

Gate first, render second, always with `--repo`. Never hand-write or hand-edit `report.md` — every count in it is computed from the gated `report.json` so the prose cannot diverge. The report is not delivered until the gate exits 0.

Before you hand the report over, and again wherever it is received, check the file:

```bash
node .claude/skills/production-audit/scripts/render-report.mjs audit/ --repo . --assurance /external/evidence/run-01 --verify
```

It renders again with the same options and compares the result byte for byte with `audit/report.md`, writing nothing: exit 0 when they are equal, 1 when they differ (the message names the first line) or the gate fails, 2 when a file cannot be read. Use the options you rendered with, the repository at the audited commit and the same evidence directory; other inputs fail without anyone having edited the file. Run it with no redirect: `> audit/report.md` would empty the file first. A CI job that holds those three can run the same command; this repository's CI runs it only through the `verify:` cases of `run-tests.mjs`, because no audit output is committed. `references/report-format.md`, "Verifying a delivered `report.md`", has the contract.

The gate reads the ledger as it finds it. To check what went into it, audit the session transcripts first and hand the gate the result:

```bash
node .claude/skills/production-audit/scripts/audit-transcript.mjs --transcripts <session.jsonl or its directory> --audit-dir audit/ --repo . --out /external/evidence/transcript-audit.json
node .claude/skills/production-audit/scripts/audit-check.mjs audit/ --repo . --transcript-audit /external/evidence/transcript-audit.json
```

Claude Code 2.1.333 kept a project's sessions under `~/.claude/projects/`, each with its workers in `<session>/subagents/`; the script is told the path and does not look for it. It exits 0 when every finding a worker returned is in the ledger and every write to the ledger was an append, 1 when a finding was lost or the ledger was rewritten, and 2 (**unverified**) when it could not judge: a Claude Code version it does not know, a reply with no `jsonl` block, a command on the ledger it cannot classify. With `--repo` it also exits 1 on a write into the target in report mode, and with or without it on a `report.md` written by anything but the renderer's own redirect. If the session went on into fix mode after the report was delivered, say so with `--fix-mode`: writes made after the renderer ran are then listed and not failed. That option is your statement about what the user chose; the script cannot check it. The output ends with one row per class of the watch list in `docs/decisions/IMPROVEMENT-MEMORY.md`, with the model and version the transcripts name; after a real audit, append them there. Unverified is not a pass, and the gate fails on it. Run it yourself, after the run, and keep the output outside the audit directory: an orchestrator that runs it is marking its own work. `references/ledger-and-reconciliation.md` has the contract and the limits (ADR 0021).

### When the gate fails

The failure messages name the invariant. The common ones:

| Failure says | It means | The fix |
|---|---|---|
| unverified critical/high | Stage 4 didn't reach it | verify it against the code, or cap it at medium with a note |
| lost finding / reconciliation mismatch | a raw id has no disposition | decide: reported, merged (record in survivor's `merged_from`), or dropped (with reason) |
| transcript audit: … not in the ledger — a lost finding | a worker returned it and it was never appended | append the record the message prints, verify it like any other, re-run the transcript audit |
| transcript audit: … not an append | the ledger was rewritten during the run | compare the ledger with the workers' replies in the output's `returned` list; restore anything missing; create with `>>` or `Write` and append with `>>` next time |
| transcript audit: could not judge | the audit was unverified | read the reason: an unknown Claude Code version needs the parser updated; a reply with no block needs the lens re-run |
| transcript audit: computed for a different ledger | the ledger changed after the audit ran | run `audit-transcript.mjs` again |
| transcript audit: … under files_examined and did not read it whole | a worker counted a file it read in part, or never read | re-run the lens over that file, or take the file out of the lens's coverage row and count |
| transcript audit: … never received its SKILL.md | the worker ran a lens without reading its skill, and the prompt did not hold the text | re-run the lens; its findings came from a worker that did not have the method |
| transcript audit: a write landed in the target repository while the audit was in report mode | the session, or a worker with a shell, changed a file outside the audit directory | read the output's `target_writes` for the file and the actor; restore it from Git; if the write came after delivery and the user had chosen fix mode, run the transcript audit again with `--fix-mode` |
| transcript audit: report.md was written by something other than render-report.mjs | `Write`, `Edit`, `cp`, `tee` or another script wrote it, or it was edited after a render | render again, with the renderer's output redirected straight onto `report.md`, and run the transcript audit again |
| transcript audit: a benchmark worker read outside its packet | the output was made with `--packet` and a worker left it | the run was not blind; discard it, or name the directory with `--packet-also` if the worker was meant to read it. If the actor is not the benchmark worker but another worker of the same session, name the benchmark worker with `--packet-worker` |
| `render-report.mjs --verify`: report.md differs from the render of report.json | the file was edited or converted after the render, `report.json` changed since, or the verify was run with other options or inputs than the render | render again onto `report.md` with the delivery options; if the message says line endings or the final newline, find what converted the file and keep its bytes |
| `observe.mjs`: probe refused: SEATRIAL_ALLOW_PROBES … | the session was started without the allow, or with one for another directory; nothing ran and nothing was recorded | decide whether the target may run here. If it may, start the session again with the variable set to the repository; if not, record the probe as `unavailable` |
| assurance: receipt … is not backed by the host's record | a receipt names a file its actor did not read whole, or an actor the transcripts do not hold | register receipts under the agent id, only for files that worker read whole; run the transcript audit with `--repo` |
| severity laundering | report severity < ledger severity, silently | either restore the severity or record the calibration (`verifier_disagreed: true` + note) |
| junk evidence | "verified" without quoted code | quote the actual code: file:line or a backtick span, ≥12 chars |
| category not plausible for lens | mis-binned finding | file it under a category the lens owns (see `LENS_CATEGORIES`) |
| chain references dropped/merged id | chain built pre-reconciliation | re-synthesise (refute-orphan) or rewrite to the survivor id (merge-orphan) — the message says which |
| compliance duty | regulated `data_classes` with no compliance coverage | run the soc2-compliance duty pass, or record a `category: compliance` finding |
| data-classes: no … search is cited, or is not the pinned search | under assurance version 2, `data_classes` holds no regulated class and the six regulated-field searches are not all cited in their pinned form | record each search in `stack-adaptation.md` with `observe.mjs`, exactly as listed there, and cite the ids in `stack_profile.data_class_searches` |
| data-classes: … found N match(es) | a regulated-field search matched, and `data_classes` declares no regulated class | read the matches. A field of that class: declare the class and run the duty pass. A file with no code or data in it: restart capture with it excluded for a stated reason. Never drop the search |
| coverage | files examined < total without `scope.partial` | declare the partial honestly, and name the gap in "what could not be assessed" |
| coverage matrix | a run lens has no matrix row, `areas_total` missing, or a row names a lens that never ran | state each run lens's per-area coverage; deferred lenses get empty rows, never-selected lenses get none |
| slop prose | a banned phrase in the deliverable | rewrite the sentence; the message quotes the match |

The one thing never to do: weaken the check that fired. In this repo that flips a regression test; in a target repo it silently unmakes the guarantee the report ships under.

## 6. What a good run looks like

- Stack profile recorded, `data_classes` honestly populated. Under assurance version 2 a list with no regulated class cites the six regulated-field searches, each holding.
- Scope states which lenses ran, which were deferred, which were excluded as not-applicable and why. Nothing padded: a static site doesn't get a scaling pass to look thorough.
- Ledger grows during Stage 2, monotonically; nothing edited in place.
- Every critical/high carries a verdict with quoted evidence; some findings got dropped (an audit that drops nothing verified nothing).
- Gate exits 0 with `--repo`; report leads with the gating set, and the remediation order reads like an engineer's plan (damage-rate-per-effort), not a severity sort.
- The fix phase, if requested, is a separate engagement under the craft skills (`testing-strategy` first for a safety net, then `refactoring`, `debugging-methodology`, and the design skills) — never mixed into the audit session.

## 7. Running a single lens

For one concern, skip the orchestrator and use the specialist skill directly (`code-audit` for security-only, etc.). Most lenses double as standalone advisory skills and produce a prose report in that mode — the canonical schema and the gate only apply under `production-audit`. If you want gated output for a single lens, run the orchestrator with a one-lens scope; the machinery works the same.


## Design reviews

Use the existing production-audit invocation; its applicability map now selects `impeccable-audit` for interfaces and `taste-audit` for relevant marketing/editorial surfaces. Both are installed with the normal skills copy. They need no upstream package or API key. Read their intake notes before replacing these adapters with a separate upstream tool.

Pass one shared product/brand context, reviewed source revision, routes, viewports and evidence limits to the reviewers. Preserve useful density on dashboards. Source-only review must state that rendered and interactive behaviour remain unassessed. Fixing is still a separate phase.

For machine consumers run `node .claude/skills/production-audit/scripts/audit-check.mjs <audit-dir> --repo <target-repo> --json`. Check the process exit code as well as `ok`; retain the warnings and named gaps. Do not deliver the rendered report after a failed gate.

## Website audits

The orchestrator selects the website-readiness profile for user-facing websites and web applications. Read `skills/production-audit/references/website-readiness-profile.md` for its exact contract and `website-readiness-coverage.md` for the source-control mapping. When installed in a target repo, those paths begin `.claude/skills/`.

Establish audience, primary tasks, routes/templates, business facts and brand decisions once, then share that context with the selected existing lenses. Public and authenticated surfaces can have different indexing, privacy and recovery requirements. The profile's twelve topics supplement the file/lens matrix. Record all twenty-four optional-feature decisions; a sensible omission needs a reason, not a fabricated defect.

Run the Nielsen journey review through code-audit's UI/UX pass. Record each of its ten perspectives in the existing journey evidence, including context needed between steps, actual cancellation outcomes and usable task help. Link defects to native findings and keep unperformed required checks visible in partial/blocked coverage. A walkthrough is an expert assessment; participant results and conversion claims require separate evidence.

Use keep/rewrite/restyle/remove for questioned design patterns. A useful eyebrow, familiar font or conventional layout can stay. If a meaningful label competes with a heading, inspect its rendered hierarchy and accessible treatment before recommending a change. The fix-phase frontend-design skill follows the same rule.

Capture source, rendered, interactive and provider evidence only where actually available. A private source-only assessment cannot demonstrate a live checkout or keyboard journey. Partial/blocked topics and feature assessment limitations require `scope.partial=true` and appear in the rendered report. Optional recommendations and pending product choices alone do not imply an incomplete audit.

After reconciliation, update each profile finding reference to its surviving ID. Run the ordinary gate and renderer. The profile adds no separate report and grants no implementation, purchase, messaging or production-load authority. Fixes remain a separately authorised phase ordered through the existing remediation rules.

## New audit evidence and detection calibration

Before starting an audit, follow `skills/production-audit/references/evidence-assurance.md`. The controller must capture source deliveries and retain separate reviewer responses. With the read-only workers the worker reads each file itself, the controller registers `capture-source.mjs receipt` under the worker's agent id once it returns, and the gate accepts those receipts only beside the transcript audit's output (ADR 0022). Run the transcript audit before anything edits the repository: it compares what each worker was handed with the files on disk. New rendering requires those records. Use `--legacy` only for historical artifacts and retain the printed limitation. The same reference documents blinded benchmark preparation and scoring; regression counts are not detection accuracy. To check a benchmark worker's isolation afterwards, run `audit-transcript.mjs --transcripts <its session> --packet <packet>`: it needs no ledger and lists every read outside the packet. Give the session's file with its `subagents/` directory beside it, not the worker's file alone. If that session ran other workers, add `--packet-worker <agent id>` for the benchmark worker, or the others are judged against the packet too.

## Recording observations

Record an observation when a quotation cannot settle a claim: a search for the guard an absence finding says is missing, or a probe for behaviour at run time. The controller runs `observe.mjs <repo> <evidence-dir> <spec.json>`. A worker drafts the specification and the probe files and returns them as text; the controller saves them as returned and runs the tool. Workers never write the evidence directory, and as `seatrial-lens` or `seatrial-verifier` they cannot. Keep specifications outside the audited repository. A file written inside it changes the inventory and the tool refuses to record.

Decide before the audit whether the target may be executed in this environment. Probes run target code in a temporary copy with a scrubbed environment and no network block. If the answer is yes, start the session with `SEATRIAL_ALLOW_PROBES` set to the repository's absolute path (`SEATRIAL_ALLOW_PROBES=/path/to/target claude`). Without it `observe.mjs` refuses every probe before anything runs, prints `probe refused:` and exits 2; searches still record. If the answer is no, leave it unset, record `unavailable` with the reason and keep the finding on `source-quote`. The variable binds only an agent that leaves it alone: an agent with a shell can put it in its own command. After the run the transcript audit lists every probe `observe.mjs` executed with the allow it printed, marks a command that set the variable itself as "not established", lists every command that ran target code without the tool, and counts the probes the tool refused. Read that list against what you decided. For the observe arm of a benchmark, the allow names the packet directory: `benchmark.mjs prepare-v2` prints the command that starts the worker there, with the allow, as `start`.

Cite every observation, including the ones that conformed or errored. The gate fails a report that leaves one out. `skills/production-audit/references/observation-contract.md` has the formats, the gate rules and the web journey convention; `fixtures/observation/web-journey/` is a working browser example.

To pass findings to another tool, run `export-findings.mjs` with the same arguments as the renderer and give the consumer `references/findings-interchange.md`.
