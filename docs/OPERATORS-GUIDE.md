# Operator's guide — running seatrial well

How to run the full audit suite against a target repo with a capable agent (Claude Opus 4.8 or better) and get the trustworthy-report behaviour the architecture was built for. The orchestrator's own docs (`skills/production-audit/SKILL.md` + `references/`) are the contract; this guide is the operational layer around them: installation, subagent orchestration, budgeting, and what to do when the gate fails.

## 1. Install into the target repo

The suite is drop-in: copy the skills tree into the target repo's `.claude/skills/`.

```bash
# from the seatrial repo root
cp -R skills/. /path/to/target-repo/.claude/skills/
```

Every internal path in the suite (`node .claude/skills/production-audit/scripts/...`, registry skill paths) assumes exactly this location. Nothing needs installing beyond the copy: the gate/render scripts are zero-dependency Node 16+, and `ui-ux-pro-max` (only needed in the fix phase) wants a stock Python 3.

The copy includes `production-audit/scripts/hooks/hook.mjs`, an entry point for Claude Code hooks. The copy registers no hook and the entry point holds no rule yet, so nothing in the target repo's session is guarded by it (ADR 0019). The limits in this guide are still held by the gate and by instruction.

When hooks are registered, they act only while an audit is active: a file named `.seatrial-audit-active.json` in the audit directory, which must be the project root or a directory directly inside it. The orchestrator is meant to write it at Stage 0 and does not yet. You delete it by hand when the engagement ends; while it exists the hooks refuse to let the agent remove it. `node .claude/skills/production-audit/scripts/hooks/hook.mjs stats <audit-dir>` prints what the hooks cost that audit: invocations, denials, prompts and time. The records it reads sit in `<audit-dir>/hook-friction/`, one small file per tool call.

In the **target** repo, make sure audit artifacts can't be committed: seatrial's own `.gitignore` lines are the model (`*report*.json`, `*report*.md`, the audit dir). The report names real findings about a live app — treat it like a pentest report.

## 2. Session setup

- Create an audit directory (e.g. `audit/`) in the target repo for `raw-findings.jsonl` and `report.json`.
- Invoke the `production-audit` skill ("run a full production audit of this repo"). The agent walks Stages 0–5; there is deliberately no end-to-end command.
- Keep the target repo checked out locally — the gate's `--repo` flag validates every cited file:line against it, and you always want that on.

## 3. Orchestrating the lenses with subagents

Stage 0 (stack profile — including `data_classes`, which arms the compliance gate) and Stage 1 (lens selection, stated scope) are cheap: do them in the main context, and record them in `report.json` immediately.

Stage 2 is the bulk of the run and is where a strong operator model pays for itself. The pattern that works:

- **One subagent per lens**, run in parallel batches by registry priority (priority 1 first: code-audit, ai-saas-security; then 2: scaling, ops, privacy, dependency, infrastructure; then 3–5). Parallel atomic lenses are safe — they only append findings; nothing reconciles until Stage 3.
- **The subagent prompt is scripted** by `references/running-the-lenses.md` §5 and it is not optional. Each subagent must be told: read `.claude/skills/<lens>/SKILL.md` and its references first; follow its passes adapted to the stack profile (pass the profile in); emit findings in the canonical schema with the lens's prefix; the schema **overrides** the backing skill's own output-format prose. A subagent that skips the skill produces ad-hoc findings — the quality difference is the entire point of the suite.
- **Append, never summarise.** Each finding goes into `raw-findings.jsonl` as discovered, verbatim, in schema shape. The historical failure this prevents: a run that compressed ~60 findings to ~45 in a summarising step and lost criticals. Have subagents return their findings as JSONL and append mechanically.
- **Ids must be unique across the run** — prefixes keep lenses disjoint; let each subagent number from 001 within its prefix.
- **Synthesis ordering is hard:** `soc2-compliance` runs after the atomic lenses (it reads the ledger). `adversary-emulation` runs **only after Stage 3–4 reconciliation is frozen** — hand it the reconciled, verified finding set, never the raw ledger. The harness hard-fails chains that reference dropped/merged ids, so running it early wastes the whole pass.

Stage 3 (merge) and Stage 4 (adversarial verification) want fresh eyes: a verifier subagent per critical/high finding, prompted to *disprove* it against the actual code, returning the structured verdict (status + evidence quote + note). Reasoning-typed findings get their inference attacked, not just their citation. Record verdicts into the findings; move refuted ones to `dropped` with reasons.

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

### When the gate fails

The failure messages name the invariant. The common ones:

| Failure says | It means | The fix |
|---|---|---|
| unverified critical/high | Stage 4 didn't reach it | verify it against the code, or cap it at medium with a note |
| lost finding / reconciliation mismatch | a raw id has no disposition | decide: reported, merged (record in survivor's `merged_from`), or dropped (with reason) |
| severity laundering | report severity < ledger severity, silently | either restore the severity or record the calibration (`verifier_disagreed: true` + note) |
| junk evidence | "verified" without quoted code | quote the actual code: file:line or a backtick span, ≥12 chars |
| category not plausible for lens | mis-binned finding | file it under a category the lens owns (see `LENS_CATEGORIES`) |
| chain references dropped/merged id | chain built pre-reconciliation | re-synthesise (refute-orphan) or rewrite to the survivor id (merge-orphan) — the message says which |
| compliance duty | regulated `data_classes` with no compliance coverage | run the soc2-compliance duty pass, or record a `category: compliance` finding |
| coverage | files examined < total without `scope.partial` | declare the partial honestly, and name the gap in "what could not be assessed" |
| coverage matrix | a run lens has no matrix row, `areas_total` missing, or a row names a lens that never ran | state each run lens's per-area coverage; deferred lenses get empty rows, never-selected lenses get none |
| slop prose | a banned phrase in the deliverable | rewrite the sentence; the message quotes the match |

The one thing never to do: weaken the check that fired. In this repo that flips a regression test; in a target repo it silently unmakes the guarantee the report ships under.

## 6. What a good run looks like

- Stack profile recorded, `data_classes` honestly populated.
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

Before starting an audit, follow `skills/production-audit/references/evidence-assurance.md`. The controller must capture source deliveries and retain separate reviewer responses. New rendering requires those records. Use `--legacy` only for historical artifacts and retain the printed limitation. The same reference documents blinded benchmark preparation and scoring; regression counts are not detection accuracy.

## Recording observations

Record an observation when a quotation cannot settle a claim: a search for the guard an absence finding says is missing, or a probe for behaviour at run time. The controller runs `observe.mjs <repo> <evidence-dir> <spec.json>`; workers write the specification and probe files and never the evidence directory. Keep specifications outside the audited repository. A file written inside it changes the inventory and the tool refuses to record.

Decide before the audit whether the target may be executed in this environment. Probes run target code in a temporary copy with a scrubbed environment and no network block. If the answer is no, record `unavailable` with the reason and keep the finding on `source-quote`.

Cite every observation, including the ones that conformed or errored. The gate fails a report that leaves one out. `skills/production-audit/references/observation-contract.md` has the formats, the gate rules and the web journey convention; `fixtures/observation/web-journey/` is a working browser example.

To pass findings to another tool, run `export-findings.mjs` with the same arguments as the renderer and give the consumer `references/findings-interchange.md`.
