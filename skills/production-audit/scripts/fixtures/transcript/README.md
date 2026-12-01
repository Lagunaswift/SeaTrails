# Transcript fixtures

Synthetic sessions for `audit-transcript.mjs`, run by `test-transcript.mjs`.

**Every byte here is invented.** The app (`sample-booking-app`), its paths, the three findings, the session id, the agent ids and the timestamps were written for these fixtures. No record was copied from a real session. Never put a real transcript in this directory: a transcript holds a user's prompts, file contents and paths.

## The format they follow

Claude Code **2.1.333**, as read from real transcripts on 2026-12-01. `references/ledger-and-reconciliation.md` holds the notes on that format. Two shapes of it appear:

- **headless** (`entrypoint: "sdk-cli"`): the parent's tool result for the `Agent` call carries the worker's reply in `toolUseResult.content`, and the worker's own file ends with the same text.
- **hosted** (`entrypoint: "remote_mobile"`): the `Agent` call returns `async_launched`, the worker ends with a `SubagentHandback` tool call, and the parent receives the reply in a later record under `origin.handbackReportText`.

What the fixtures leave out: a real record carries more keys than these (token usage, effort, request references, classifier context). The fixtures keep the envelope and every key the audit reads. The model name is `fixture-model`, and the host's hand-back sentence is shortened.

## Layout

```
<fixture>/
  transcripts/<session-id>.jsonl                              the orchestrating session
  transcripts/<session-id>/subagents/agent-<id>.jsonl         one worker
  transcripts/<session-id>/subagents/agent-<id>.meta.json     the host's note on that worker
  audit/raw-findings.jsonl                                    the ledger as the run left it
  audit/report.json                                           a report the gate passes for that ledger
```

In every fixture one `seatrial-lens` worker returns the same three findings, `QUAL-001` to `QUAL-003`.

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

Run one yourself, from the repository the suite is installed in:

```bash
F=.claude/skills/production-audit/scripts/fixtures/transcript/lost-finding
node .claude/skills/production-audit/scripts/audit-transcript.mjs --transcripts $F/transcripts --audit-dir $F/audit   # exit 1, prints QUAL-003
```

## Changing them

The directories are generated. `build.mjs` holds one spec per fixture and the record builders; `node build.mjs --write` regenerates all nine and `node build.mjs --check` reports any that differ. `test-transcript.mjs` fails when a committed file differs from its spec, and builds its other variants (malformed replies, the remaining shell forms, unknown record types) from the same builders without committing them.

To add a record shape, read it from a real transcript first, note the Claude Code version, and add it to the builder with invented content.
