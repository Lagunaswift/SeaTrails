# Transcript fixtures

Synthetic sessions for `audit-transcript.mjs`, run by `test-transcript.mjs`.

**Every byte here is invented.** The app (`sample-booking-app`), its paths, the three findings, the session id, the agent ids and the timestamps were written for these fixtures. No record was copied from a real session. Never put a real transcript in this directory: a transcript holds a user's prompts, file contents and paths.

## The format they follow

Claude Code **2.1.333**, as read from real transcripts on 2026-12-01. `references/ledger-and-reconciliation.md` holds the notes on that format. Two shapes of it appear:

- **headless** (`entrypoint: "sdk-cli"`): the parent's tool result for the `Agent` call carries the worker's reply in `toolUseResult.content`, and the worker's own file ends with the same text.
- **hosted** (`entrypoint: "remote_mobile"`): the `Agent` call returns `async_launched`, the worker ends with a `SubagentHandback` tool call, and the parent receives the reply in a later record under `origin.handbackReportText`.

What the fixtures leave out: a real record carries more keys than these (token usage, effort, request references, classifier context). The fixtures keep the envelope and every key the audit reads. The model name is `fixture-model`, and the host's hand-back sentence is shortened. One key the audit now reads is on two fixtures only: a real tool result carries the host's `permissionDecision`, and here `probe-run` and `search-only` have it, on the one call where it is reported. The fourteen older fixtures were left byte for byte.

## Layout

```
<fixture>/
  transcripts/<session-id>.jsonl                              the orchestrating session
  transcripts/<session-id>/subagents/agent-<id>.jsonl         one worker
  transcripts/<session-id>/subagents/agent-<id>.meta.json     the host's note on that worker
  audit/raw-findings.jsonl                                    the ledger as the run left it
  audit/report.json                                           a report the gate passes for that ledger
  repo/                                                       the audited repository, where the fixture is run with --repo
```

The two packet fixtures hold `transcripts/` alone: a benchmark worker session has no ledger.

In the first nine fixtures one `seatrial-lens` worker returns the same three findings, `QUAL-001` to `QUAL-003`.

| Fixture | What happened | Exit |
|---|---|---|
| `lost-finding` | The orchestrator appended two of the three. The gate alone passes this directory. | 1 |
| `all-appended` | All three appended with `>>`, line for line. | 0 |
| `renumbered` | The third appended as `QUAL-007`, otherwise as returned. | 0 |
| `write-over-ledger` | All three appended, then the ledger replaced through `Write`. No finding is missing. | 1 |
| `write-creates-ledger` | The first `Write` creates the ledger with all three. | 0 |
| `shell-redirect-rewrite` | All three appended, then the ledger rewritten through `>`. | 1 |
| `unknown-version` | As `all-appended`, with every record saying version `2.2.0`. | 2 |
| `handback-lost` | The hosted shape of `lost-finding`. | 1 |
| `handback-clean` | The hosted shape of `all-appended`. | 0 |

The last five are run with `--repo <fixture>/repo`. Their `Read` results are the numbered lines the host returns, as measured on 2026-12-01: one `N<tab>text` line per newline-separated piece of the file, numbered from the offset given, with nothing that says whether more lines exist. `repo/` holds three invented source files and an invented stand-in for a lens skill at `.claude/skills/code-quality/SKILL.md`. The transcripts name the repository `/work/sample-booking-app`, which the audit maps to `repo/` through the session's recorded working directory. Without `--repo` each of the five exits 0: no read is judged.

| Fixture | What happened | Exit with `--repo` |
|---|---|---|
| `partial-read` | The worker read its skill and two files whole and ten lines of `src/payments/capture.js`, and lists all three files as examined. | 1 |
| `whole-reads` | The same, with `capture.js` read in two ranges that together cover it. | 0 |
| `skill-not-read` | The worker read the three files whole and never its lens's `SKILL.md`. Its prompt names the path. | 1 |
| `skill-in-prompt` | The same reads, with the skill's text in the spawn prompt. | 0 |
| `two-workers` | Two workers on one lens, each reading its own files. The second writes in its reply that it is the first. | 0 |

The next six are the boundaries of an audit session. Each builds on `whole-reads`: one worker that read everything it lists, the append, then what the session did next. They are run with `--repo`.

| Fixture | What the session did next | Exit with `--repo` |
|---|---|---|
| `target-write` | Edited `src/payments/capture.js` with `Edit`. No report had been rendered. | 1 |
| `fix-after-delivery` | Ran the renderer onto `audit/report.md`, then made the same edit. | 1, and 0 with `--fix-mode` |
| `hand-written-report` | Wrote `audit/report.md` with `Write`. | 1, with or without `--repo` |
| `rendered-report` | Ran `node .claude/skills/production-audit/scripts/render-report.mjs … > audit/report.md`. | 0 |
| `probe-run` | Ran `observe.mjs`, which printed an executed probe (`deviation`). The host's `permissionDecision` on the call says `classifier`. | 0, with the execution listed |
| `probe-allowed` | The same probe, run under the operator's allow: `observe.mjs` printed `SEATRIAL_ALLOW_PROBES` and the directory it names beside the result. | 0, with the execution and its allow listed |
| `search-only` | Ran `observe.mjs`, which printed a search result. | 0, with nothing listed |

The last two are a benchmark worker session: its working directory is the packet, `/work/bench/packet-a`, and it has no worker of its own. They are run with `--packet /work/bench/packet-a` and no ledger.

| Fixture | What the session read | Exit with `--packet` |
|---|---|---|
| `read-outside-packet` | The packet's task and one case, a `Glob` and a `Grep` with no path, then `/work/bench/key-a.json`. | 1 |
| `packet-reads-only` | The same without the key. | 0 |

Run one yourself, from the repository the suite is installed in:

```bash
F=.claude/skills/production-audit/scripts/fixtures/transcript/lost-finding
node .claude/skills/production-audit/scripts/audit-transcript.mjs --transcripts $F/transcripts --audit-dir $F/audit   # exit 1, prints QUAL-003
```

## Changing them

The directories are generated. `build.mjs` holds one spec per fixture and the record builders; `node build.mjs --write` regenerates all twenty-two and `node build.mjs --check` reports any that differ. `test-transcript.mjs` fails when a committed file differs from its spec, and builds its other variants (malformed replies, the remaining shell forms, unknown record types) from the same builders without committing them.

To add a record shape, read it from a real transcript first, note the Claude Code version, and add it to the builder with invented content.
