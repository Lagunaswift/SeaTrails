# Decision log

Architecture decision records for seatrial. Each records one load-bearing decision: the problem it answers, the decision, what it costs, and where the code enforces it.

These were written as a retrospective record of decisions already present in the code, so future changes are made knowing *why* the current shape exists. If you change a decision, do not edit the old record — mark it superseded and add a new one.

## Reading order

The first four are the spine; the rest hang off them.

| # | Decision | One line |
|---|---|---|
| [0001](0001-skills-run-the-audit-scripts-gate-it.md) | Skills run the audit; scripts gate it | The audit is prose executed by an agent; determinism lives at the exit gate, not in the audit itself |
| [0002](0002-zero-dependency-integrity-harness.md) | Zero-dependency integrity harness | A pure-Node script stands between the audit and the delivered report, and assumes the auditor will cheat |
| [0003](0003-append-only-ledger-and-reconciliation.md) | Append-only ledger + reconciliation identity | Every raw finding ends in exactly one state: raw = reported + merged + dropped |
| [0004](0004-canonical-finding-schema.md) | One canonical finding schema | Every lens emits the same machine-checkable record with a stable, prefix-scoped id |
| [0005](0005-evidence-standard-for-verified.md) | Evidence standard for "verified" | Verified means quoted code — a file:line or backtick span, never "checked it" |
| [0006](0006-severity-movement-rules.md) | Severity movement rules | Severity can only move with a recorded reason; unverified critical/high cannot ship |
| [0007](0007-factual-vs-reasoning-confidence.md) | Factual vs reasoning confidence | Grep-level claims and inference chains are typed differently and trusted differently |
| [0008](0008-category-ownership-and-polish-caps.md) | Category ownership + polish caps | Lenses own categories; cosmetic and copy findings cap at medium — by consequence, not by lens |
| [0009](0009-synthesis-after-reconciliation.md) | Synthesis consumes the reconciled set | Attack chains build only on findings the audit still stands behind; re-narrated chains fold into their root cause |
| [0010](0010-data-class-triggered-compliance-duty.md) | Data-class-triggered compliance duty | Regulated data makes the compliance pass mandatory by data class, not by stated goal |
| [0011](0011-coverage-as-a-hard-gate.md) | Coverage as a hard gate | "All issues" gets a denominator; a partial audit must say so or it does not ship |
| [0012](0012-adversarial-regression-suite.md) | Adversarial regression suite | Every test case is a closed bypass; weakening the harness flips a test |
| [0013](0013-report-rendered-from-gated-data.md) | Report rendered from gated data | Counts the reader trusts are computed from report.json, and the headline is the gating set |
| [0014](0014-ai-slop-prose-gate.md) | AI-slop prose gate | Deterministic regexes hard-fail slop phrases in the deliverable |
| [0015](0015-design-audits-and-evidence-boundaries.md) | Design audits and evidence boundaries | Read-only design integrations, contained evidence, exact coverage and machine-readable gate results |
| [0016](0016-evidence-assurance-and-detection.md) | Evidence assurance and detection | Captured source delivery, independent finding review and separate detection calibration |
| [0017](0017-website-readiness-profile.md) | Website readiness profile | Existing lenses assess website topics; explicit optional decisions and evidence gaps stay in the gated report |
| [0018](0018-observation-records-and-evidence-kinds.md) | Observation records and evidence kinds | Findings name their kind of evidence; searches and probes are recorded against the snapshot and re-derived by the gate |
| [0020](0020-read-only-lens-and-verifier-workers.md) | Read-only lens and verifier workers | Lens and verifier workers are subagents with `Read`, `Grep` and `Glob` only; they return text and the orchestrator does everything that writes or runs |
| [0021](0021-post-run-transcript-audit.md) | Post-run transcript audit | What the workers returned is compared with the ledger after the run, from the host's session transcripts; a format the parser does not know is unverified, never clean |
| [0022](0022-receipts-backed-by-the-host-transcript.md) | Receipts backed by the host's transcript | A file counts as read by a worker when the lines the host recorded are every line of it; a capture receipt must match such a read, under the id the host gave the worker |
| [0023](0023-undeclared-regulated-data-backed-by-searches.md) | Undeclared regulated data backed by searches | Under assurance version 2, a stack profile with no regulated class cites six replayed searches for the regulated rows' field names, in a pinned form; a match fails the report |

Number 0019 is not used. It was written for a live hook layer and withdrawn before merge; the improvement memory records the attempt under P15.

[IMPROVEMENT-MEMORY.md](IMPROVEMENT-MEMORY.md) indexes these records by the failure each one addressed: what was tried, what it was expected to do, what happened and what it was tested on. It is append-only.

## Format

Each record: **Status · Date · Context · Decision · Consequences · Enforced by.** Keep them short. Cite enforcement as file + symbol (function or constant name) rather than line numbers, which drift.
