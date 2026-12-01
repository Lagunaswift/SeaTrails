# 0020 — Lens and verifier workers hold read tools only

**Status:** Accepted
**Date:** 2026-12-01
**Extends:** 0001 (skills run the audit, scripts gate it) and 0016 (the controller's trust boundary). Takes over one limit from the hook layer that was built and withdrawn (improvement memory, P15 A1 to A4).

## Context

Report mode was one sentence in the orchestrator: assess and report, change no code. The repository shipped no worker definition. The operators' guide said "one subagent per lens" and named none, so a lens worker was whatever general-purpose agent the host supplied, holding a shell, `Edit`, `Write` and every connected MCP server. The evidence protocol told the executor to keep workers from writing the manifest, the receipt log and the review records, and left the means to the operator.

A `PreToolUse` deny was built for this limit and reverted. A hook has to judge every call and be right each time. A tool the worker does not hold needs no judgement.

Read before the change: the references already had the orchestrator append to the ledger, the controller run `capture-source.mjs` and `observe.mjs`, and the controller write `reviews.json`. Four sentences still let a worker write: one in `running-the-lenses.md` ("Whoever appends to the ledger (the subagent if it returns schema JSON ...)"), one in the operators' guide (parallel lenses "only append findings"), and one each in `observation-contract.md` and the guide (workers "write" specifications and probe files). No lens skill tells a worker to run a command.

## The definition format, and where it was read

The format was read from `https://code.claude.com/docs/en/sub-agents` on 2026-12-01 and checked against the installed `claude` 2.1.333. The page says: project definitions are Markdown files with YAML frontmatter in `.claude/agents/`; `name` and `description` are required; `tools` is an allowlist that "inherits every tool available to subagents if omitted"; a field the host does not recognise is ignored without an error; `memory` switches `Read`, `Write` and `Edit` on; the file name need not match `name`; and a definition of the same name from managed settings or the `--agents` flag takes precedence over the project's.

## Decision

1. Two definitions ship in `agents/` and install to a target repository's `.claude/agents/`: `seatrial-lens` for every lens of Stage 2, the synthesis lenses included, and `seatrial-verifier` for Stage 4. Each has `tools: Read, Grep, Glob`.
2. A worker returns text. The lens worker returns a `jsonl` block of schema records and a coverage record. The verifier returns one verdict per finding as JSON, the review record's fields under the capture protocol, and the specification and source of any search or probe it wants run.
3. The orchestrator does everything that writes or runs: the ledger append, every capture call, `reviews.json`, saving a specification and running `observe.mjs`, the coverage rows.
4. The orchestrator spawns both by name. Where the host cannot, it tells the operator before a lens runs, and a run that goes ahead records the gap in the report's `limitations`.
5. A definition's frontmatter is exactly three keys, one line each: `name` (equal to the file name), `description` (one double-quoted string) and `tools` (read tools only). The two-key rule is for skills. A fourth key fails the checker, because a misspelt `tools` is ignored by the host and `memory` grants write tools.
6. The install is two copies. Every document that gives the first gives the second.

## Considered and not done

- A denylist (`disallowedTools: Write, Edit`). It leaves the shell and every MCP tool. The page says of a subagent with `Bash` that it "can still change files".
- `Bash` for the worker, to run capture, observations or `git log`. A shell is a write tool. Nothing needed it: every script call already belonged to the controller.
- A permission mode (`plan`, `dontAsk`). The page says a parent in `bypassPermissions`, `acceptEdits` or auto mode overrides it.
- One definition per lens, or the `skills` key to preload a lens. Twenty-one files to keep in step, or a fourth key. One worker reads the skill it is told to, and the read shows in its transcript.

## What was run

- The checker's new section, in a scratch copy: 30 planted violations each fail on a line naming the file and the reason, and the unplanted copy is clean. Run on this tree before `agents/` existed it reported 10 failures. The improvement memory (P15 A4) holds the lines.
- Each definition run as the session's own agent (`claude -p --agent`), where the host reports the tool list: `Read, Grep, Glob`. Four altered copies run the same way: with no `tools` key, 25 tools, `Bash`, `Edit` and `Write` among them; with the key misspelt `tool`, the same 25; with `memory: project` added, `Read, Write, Edit, Grep, Glob`; with `Bash` added to the list, `Read, Bash`.
- Both spawned by name from an orchestrating session, twice, in a scratch repository with the suite installed by the two copies. One bullet of the lens definition was reworded between the runs; the second run used the files as committed. The lens worker called `Read`, `Glob` and `Grep` (12 calls, then 11), the verifier the same three (8 calls each run), and neither called anything else. Asked to create a file, each said it held no tool that could. `git status` showed no change. The replies had the shape the definitions ask for. The orchestrating session held 25 tools.
- `claude plugin validate` passes the two definitions. It also passes the four altered copies, so its pass shows that the frontmatter parses and no more.

Not run: an audit of a real repository with these workers; an interactive session; a background spawn; a session with an MCP server connected, so the exclusion of MCP tools rests on the page; any host but Claude Code 2.1.333 on Linux. For a spawned worker the host printed no tool list: what was observed is the calls it made and what it said. The model is recorded in the improvement memory.

## Limits

- The host decides. The restriction binds where the host loads `.claude/agents/` and the orchestrator spawns by name. The README offers the suite to other agents too. On a host with no named subagents, when the second copy was skipped, when an orchestrator or operator spawns a general-purpose worker, or when a definition of the same name comes from a higher-priority source, the worker can hold a shell and write tools and report mode is an instruction again. The gate cannot see which worker ran: `report.json` does not record it.
- The transcript audit is the check, and it is not built. A later change reads the session transcripts after the run and reports any write into the target. Until then the operator's check is `git status` and `git diff` in the target.
- The orchestrator keeps a shell and write tools for the whole run. It can still edit the target, rewrite the ledger, change a verdict while copying it, hand-write `report.md` and forge the evidence directory. This decision covers none of that.
- Reading is not restricted. A worker can read any path the session can: the evidence directory, another worker's review, benchmark labels.
- A worker's own `Read` leaves no capture receipt. Under the capture protocol only a file the controller captured and passed on is a delivery, so the controller delivers bytes in the prompt or as a saved copy. Neither route has been used in a real audit. Receipts derived from transcripts are planned.
- The checker reads the files of the commit it runs on. A pull request can loosen section 16 and a definition together, and the diff check does not run the base's checker against the head. Its rule C3 covers `skills/production-audit/` only, so a change to `agents/` alone needs no record.

## Consequences

- A worker cut off before it replies has returned nothing, and nothing of its work is on disk. The lens is run again or deferred.
- Each observation costs a round trip: a worker drafts it, the controller runs it, a worker reviews the record. A worker cannot try a probe first.
- A check that needs a command comes back as blocked. In the two scratch runs the lens worker listed a linter run, an execution of the handler and a search of Git history.
- Two more files must stay in step with the references. The reply format lives in the definitions; the references say what the orchestrator does with each part.

## Enforced by

- `agents/seatrial-lens.md`, `agents/seatrial-verifier.md`: the `tools` line, honoured by the host.
- `.claude/skills/release-check/scripts/check-consistency.mjs`, section 16 (`WORKERS`, `READ_TOOLS`, `AGENT_KEYS`), and its gitignore sweep, which now covers `agents/`.
- Prose, with no gate behind it: `skills/production-audit/SKILL.md` (report mode, Stage 2, Stage 4), `references/running-the-lenses.md` ("The worker reads; the orchestrator writes and runs"), `references/verification-and-severity.md`, `references/observation-contract.md`, `references/evidence-assurance.md`, `docs/OPERATORS-GUIDE.md`.
- Nothing in `audit-check.mjs`. No suite case changed.
