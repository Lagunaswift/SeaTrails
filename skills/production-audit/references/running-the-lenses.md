# Stage 2: Running the lenses

With the applicable lenses chosen, run each over the codebase. The orchestrator does not reinvent each lens's analysis, it invokes each specialist skill's discipline and collects what it finds. The job at this stage is to run them consistently, cite every finding to file and line, and tag each with its owning lens so the later merge and consolidation can work.

## Skill-loading protocol

Before running any lens, the orchestrator (or each subagent if running in parallel) **must** load the lens's backing skill. This is what turns ad-hoc analysis into structured, repeatable auditing.

1. **Consult the lens registry** (`references/lens-registry.md`). Look up the lens by name. The registry tells you: (a) the backing skill file path, (b) the id prefix, (c) a summary of its passes, (d) what the lens owns, (e) the reference files to read.
2. **Read the backing skill file.** Every lens now has a dedicated `SKILL.md` (the 19 atomic lenses — code-audit, ai-saas-security, scaling-audit, release-and-ops, data-privacy, frontend-robustness, performance, accessibility, email-deliverability, seo-discoverability, mobile-and-responsive, analytics-and-instrumentation, internationalisation, anti-slop-writing, code-quality, dependency-audit, infrastructure-config, impeccable-audit, taste-audit — plus the 2 synthesis lenses, soc2-compliance and adversary-emulation). Read that file and follow its methodology — its passes, priorities, severity guidance, and overlap notes. Do not approximate or guess what a skill covers; the skill is the authority on its own method.
3. **Read the lens's reference files.** Each rich skill has a `references/` directory (6–7 files) that expand its passes. Read the ones relevant to the surfaces present. The registry lists them per lens.
4. **Synthesis lenses read the ledger — but adversary-emulation reads the *reconciled* one.** soc2-compliance runs after the atomic lenses and takes `raw-findings.jsonl` as its primary input. **adversary-emulation** runs after Stages 3–4 (merge + verification) and takes the **reconciled, verified** finding set as input — not the raw pre-reconciliation ledger. Chains must only reference findings that survived reconciliation; the harness hard-fails any chain whose component id was dropped or merged away (see `ledger-and-reconciliation.md`). Give the adversary-emulation subagent the reconciled findings, not the raw ledger.
5. **Spawn each lens as the subagent `seatrial-lens`, by that name**, and include the skill-loading instruction in its prompt. Tell the subagent: "Read `.claude/skills/{skill-name}/SKILL.md` and its references before starting. Follow its passes in order, adapted to the detected stack (`stack-adaptation.md`). Emit findings in the canonical schema (`finding-schema.md`) — that schema **overrides** any output format the backing skill describes." The definition (`.claude/agents/seatrial-lens.md`) says the same and fixes the reply format; the sentence stays in the prompt because a host that did not load the definition gives the worker nothing else. Add what only you know: the lens, the audit directory, the stack profile, the areas and files assigned, the shared product context and, for a synthesis lens, where its input is.

The skill-loading protocol is not optional. A subagent that "runs a security pass" without reading `code-audit/SKILL.md` and its 11 sub-skill references will produce shallow, incomplete findings. The skills encode what to look for, where, and how to calibrate severity — they are the difference between an audit and a grep.

For design lenses, load `design-review-context.md` once and share the established brief and evidence limits. Run both where applicable, but merge independently found duplicates by root cause. Source-only review is not a rendered or interactive test. Keep upstream editing/setup commands outside audit scope.

## The worker reads; the orchestrator writes and runs

`seatrial-lens` holds `Read`, `Grep` and `Glob`. It cannot append to a file, create one or run a command, so every step of this stage that does one of those is the orchestrator's:

| Step | Who does it |
|---|---|
| Read the lens skill, its references and the target's source | The worker |
| Return findings as JSONL text, one schema record per line, with a coverage record | The worker |
| Append each returned line to `raw-findings.jsonl`, with `>>` | The orchestrator, as each worker returns |
| Register `capture-source.mjs receipt` for each file a worker read whole, under the worker's agent id | The orchestrator, after the worker returns (`evidence-assurance.md`) |
| Save an observation specification and its probe files; run `observe.mjs` | The orchestrator (`observation-contract.md`) |
| Write the coverage rows and the roll-call | The orchestrator, from each worker's coverage record |
| A check that needs a command, a build or a browser | Nobody inside the worker. It comes back under `blocked`; record it as a gap, or settle it with an observation you run |

The worker's reply is the only copy of its findings until you append them. Append before you read on, before you spawn the next batch and before you write any note about what the lens found. A worker cut off before it replies has returned nothing: run the lens again or defer it.

After the run, `audit-transcript.mjs` reads the session transcripts and compares every record a worker returned with the ledger, and it reports any write to the ledger that was not an append (`ledger-and-reconciliation.md`, "The transcript audit"). Create the ledger with `>>` or `Write` and append with `>>`. It matches whole records, so append each line as returned; a reply you rewrote on the way in is listed as altered, and a reply with no `jsonl` block cannot be checked at all. Given `--repo`, it also reports a file a worker lists under `files_examined` and read only in part, and a lens whose worker never received its `SKILL.md`: the worker read the file whole, or your prompt held its text. Naming the path in the prompt is not delivery. A lens you run yourself needs the skill read whole in your own session.

The restriction binds where the host loads `.claude/agents/` and you spawn by name. Where it does not (the definitions were not installed, the host has no named subagents, or a general-purpose worker was spawned), the worker may hold a shell and write tools, and report mode rests on this instruction alone. Say so in the report's `limitations`.

## Run each lens under its own discipline

For each selected lens, apply that skill's actual method, do not approximate it. `code-audit` runs its six passes (security, correctness, debugging probe, tests, structure, UI/UX); `scaling-audit` runs its six (durability, SPOFs, concurrency, dependencies, cost, observability); and so on. Each lens knows its own passes and priorities; the orchestrator's contribution is running them all and then doing the cross-lens work the individual lenses cannot. Read each lens's SKILL.md and references as you run it, rather than working from memory of what it covers.

## Priority order of the run

Run in roughly descending order of how catastrophically a miss bites, so the most important analysis happens first and is freshest:
1. `code-audit` (security/correctness) and `ai-saas-security`: breaches and broken logic.
2. `scaling-audit` and `release-and-ops`: data loss, outages, unshippable releases.
3. `data-privacy`: legal and trust exposure, often high-stakes.
4. `frontend-robustness`: user-facing breakage on real conditions.
5. `performance`, `accessibility`, `mobile-and-responsive`: usability and reach.
6. `email-deliverability`, `seo-discoverability`, `internationalisation`, `analytics-and-instrumentation`, `anti-slop-writing`: reach, discoverability, measurement, and copy quality.
7. `code-quality`: line-level quality, deferred implementations, and AI-code tells.
8. `dependency-audit`: supply chain — lock files, version pinning, postinstall scripts, CI scanning.
9. `infrastructure-config`: deployment config — Docker, Terraform, K8s, CI/CD, reverse proxy, secrets files.

The order is a guide, not a constraint; what matters is that all selected lenses run and nothing is dropped because attention flagged late.

## The citation standard

Every finding must be cited to **file and line** (e.g. `src/app/api/email/route.ts:40`), the same standard the reference audit holds. A finding without a location is not actionable and not verifiable. When a finding spans several places, cite the primary site and list the others. This citation is also what makes Stage 4's adversarial verification possible, you cannot re-check a claim you cannot locate.

## Adapt every lens to the detected stack

Stage 0 produced a stack profile (see `stack-adaptation.md`). The lens skills are written with concrete examples that are often Next.js/Firebase-flavoured — those are illustrations of universal questions, not the questions themselves. Before running a lens, translate its checks to the stack in front of you: "Firestore transaction" → "SQL transaction / row lock" on a Postgres app; "`loading.tsx`" → the framework's async-state mechanism, or "not applicable" on a headless API. Add the stack-specific checks the JS-flavoured lenses under-emphasise (SQL injection on any SQL stack, unsafe deserialization on Python/Java, goroutine/context issues on Go). Use the translation table in `stack-adaptation.md`. The intent is portable; the vocabulary is not — apply the intent, and say in scope which checks were translated or skipped as inapplicable.

## The canonical schema overrides each backing skill's own output format

This is critical and easy to get wrong. The specialist lens skills (`scaling-audit`, `data-privacy`, `performance`, etc.) are general-purpose skills that predate this orchestrator. Each ends with its own "What to produce" section describing a *prioritised report* or a loose `id, title, file:line, issue, consequence, severity, fix` shape. **When a skill is run as a production-audit lens, the canonical schema (`finding-schema.md`) overrides that.** Read the backing skill for its *methodology* (what to look for, where, how to rate); ignore its *output-format* instruction and emit the canonical schema instead. The schema is what the ledger stores and what `audit-check.mjs` validates — a finding in any other shape is rejected by the harness, so loose-format output is not optional drift, it is a build failure.

Worked transform — a `scaling-audit` finding as the skill might phrase it, lifted into the schema:

> *Skill-style:* "SCALE-3: workout + PB write isn't atomic (src/lib/workouts.ts:88) — a crash between them corrupts the PB. High. Fix: use a transaction."

becomes the schema record:

```jsonc
{ "id": "SCALE-003", "lens": "scaling-audit", "pass": "Concurrency & load", "title": "Workout + personal-best write is not atomic",
  "category": "scaling", "location": { "file": "src/lib/workouts.ts", "line": 88, "others": [] },
  "issue": "The workout doc and its derived PB are written in two separate calls with no transaction.",
  "consequence": "A crash or concurrent write between them leaves the PB inconsistent with the workout — silent data corruption.",
  "severity": "high", "confidence_type": "factual",
  "verification": { "status": "unverified", "evidence": "", "verifier_disagreed": false, "note": "" },
  "fix": "Wrap both writes in a single transaction/batch.", "dedup": { "merged_from": [], "also_seen_by_lenses": [] },
  "added_post_verification": false }
```

Note the lifts: 2-digit `SCALE-3` → 3-digit `SCALE-003` (the harness requires ≥3 digits and the prefix must match the lens — see the prefix table in `finding-schema.md`); free-text location → structured `location`; bare "High" → `severity` + an empty `verification` block to be filled in Stage 4; plus `lens`, `category`, `confidence_type`. The worker does this lift before it replies: `seatrial-lens` returns schema records and the orchestrator appends them as returned. Where a reply arrived in a looser shape, the orchestrator lifts each item into the schema without dropping or merging any. Because the harness validates every ledger record, a missed lift surfaces as a hard failure, not silent drift.

## Capture each finding in the canonical schema, append to the ledger

Every finding is recorded in the canonical schema defined in `finding-schema.md` — not an ad-hoc restatement of it. At minimum every finding carries: a schema `id` (lens prefix + 3+ digits), the owning `lens`, the `category`, a `title`, the `location` (file + line), the `issue`, the `consequence`, a preliminary `severity`, the `confidence_type` (factual vs reasoning — this matters for how it's later verified), the `fix`, and an empty `verification` block (filled in Stage 4).

As each lens returns findings, **append them verbatim to `raw-findings.jsonl`** (the ledger — see `ledger-and-reconciliation.md`), one JSON object per line. This append happens as each lens returns, not reconstructed afterward from a summary. A lens worker never appends: it returns its findings as structured schema objects, one per line of its `jsonl` block, and the orchestrator appends them to the ledger **without summarising or dropping any** — summarisation on the way into the ledger is exactly how criticals were lost in past runs. Consolidation is Stage 3's job and it records its decisions as dispositions; it never silently shrinks the set.

Keep findings atomic, one issue per finding, so they can be merged, verified, and ranked individually. A finding that bundles three separate issues cannot be cleanly deduplicated or severity-rated.

## Roll-call: confirm every selected lens actually ran

Before leaving Stage 2, do a roll-call against the lens set chosen in Stage 1: for each selected lens, confirm it ran and returned findings (or explicitly returned none with a note on why). A lens that was selected but never ran is a silent coverage hole — the worst kind, because the report implies it was covered. Record per-lens status in the coverage matrix (`coverage-matrix.md`). A lens producing zero findings is a valid, reportable result ("ran, found nothing"); a lens that never ran is a gap that must be named.

## Run report mode throughout
No code changes at this stage (or any stage; fixing is a separate phase). The lenses are run in assessment mode, producing findings, not edits. A worker spawned as `seatrial-lens` holds no tool that could make one. You hold them, and after the run the transcript audit reports every write that landed in the repository outside the audit directory, a worker's included, and names any worker of that type that called a shell (`ledger-and-reconciliation.md`, "The boundaries of a session"). This keeps the audit non-destructive and lets the user choose what to fix, in what order, after seeing the whole picture.

## What to produce from this stage
The `raw-findings.jsonl` ledger: every finding from every lens, in the canonical schema, one per line, appended as the lenses ran. Each is tagged with its owning lens, cited to file:line, with a preliminary severity, a confidence_type, and a fix. This is the unconsolidated input to Stage 3 (merge) and Stage 4 (verify). It will be longer and rougher than the final report, that is expected; the consolidation stages turn it into the deliverable — operating *on* the ledger and recording dispositions, never silently shrinking it. Plus the coverage matrix roll-call confirming which selected lenses actually ran.

## The honest framing
Run every applicable lens under its own real discipline (read each skill, do not approximate it), in descending order of stakes, citing every finding to file and line and tagging it with the lens that found it. Keep findings atomic. The output here is deliberately raw and over-long, the value the orchestrator adds comes next, in merging the duplicates, verifying the serious ones, and consolidating to the few things that matter. This stage's job is just to find everything, accurately located, so the later stages have clean material to work from.

## Connection to other stages
The file:line citations enable Stage 4's verification. The per-finding lens tags enable Stage 3's cross-lens merge. The atomic findings enable severity calibration and ranking. Run thoroughly here so consolidation has everything it needs.

## Captured evidence for new audits

Follow `evidence-assurance.md` for source delivery receipts, exact quotation checks, finding-bound independent review records and the combined delivery gate. Coverage counts come from captured deliveries. Semantic support remains a review judgement and must include counterevidence.

The orchestrator runs every capture call; a worker cannot. A file the worker opened with its own `Read` has no receipt and is not a delivery, whatever the worker's coverage record says. `evidence-assurance.md` states what to do with one.
