# 0019 — Hooks hold the limits that show only in the tool call

**Status:** Accepted for the entry point, its scope and its failure behaviour. No hook is registered with Claude Code and no rule is written. How the hooks ship is undecided.
**Date:** 2026-11-30; the scope and friction budget added 2026-12-01.
**Extends:** 0002 (the gate sees only what reaches the artefacts), 0012 (attack-first suites).

## Context

ADR 0002 states the gate's boundary: it can only see what reaches the artefacts. Several limits the suite states are broken without leaving anything there. A ledger line removed before the gate reads the ledger. A source file edited during a report-mode audit. A `report.md` written by hand. A probe run where the operator never decided the target could be executed. A worker writing its own read receipt. In each case the final artefacts can be valid, so no case in `run-tests.mjs` can express the attack.

On 2026-11-30 the repository tracked no settings file, hook script or plugin manifest. Every limit of this kind was held by instruction.

Claude Code runs hooks: commands it starts at fixed points of a session with a JSON description of the event on stdin. A `PreToolUse` hook can refuse a tool call before it runs. That is the one place such a limit can be checked by a program.

Hooks have a cost the gate does not. The gate runs once, at the end, on request. A hook runs on every tool call of every session in the repository where it is registered. A review of a comparable hook-based kit reported what that weight does when nobody budgets for it: timeouts, collisions between sessions and hundreds of approval prompts. A guard written for an audit that also refuses ordinary edits on an ordinary day gets switched off, and then it guards nothing.

## Decision

**A sorting rule decides where a limit is enforced.** Ask where its violation is visible.

| The violation is visible in | It is enforced by |
|---|---|
| the final artefacts (`raw-findings.jsonl`, `report.json`, the evidence directory) | the gate |
| a diff of this repository | CI or the consistency checker |
| nothing except the tool call that made it | a hook |
| nobody's output, only their judgement | prose |

A limit goes to the first row that fits. A hook is the weakest of the three programs (see Limits), so a limit the gate can see stays in the gate.

**One entry point, one process per event.** `skills/production-audit/scripts/hooks/hook.mjs` reads the hook JSON on stdin and answers with an exit code, stdout and stderr. It takes the event name as its one argument, so it still knows what it guards when stdin is unreadable. Rules live in one registry, `RULES`, and every rule for an event runs inside the one invocation. An event therefore needs one registration, and no rule needs a hook of its own. This record ships the registry empty.

**A rule** is an object with an id (the limit it belongs to), the limit in words, its event, the exact tool names it applies to, its failure direction, and a synchronous `run(input, context)`. `context` carries the file system, the clock, the environment, the working directory and the active audit, so the suite runs a rule on recorded input with no Claude Code.

### Scope: inert outside an audit

With no active audit the entry point answers every input with exit 0 and no output, and writes nothing. That holds for input it cannot read, a malformed registry and every other fault. Nothing below this heading applies until an audit is active.

| Question | Answer |
|---|---|
| What makes an audit active | A marker file named `.seatrial-audit-active.json` in the audit directory |
| Who writes it | The orchestrator, at Stage 0 |
| Who removes it | The operator, by hand, when the engagement ends |
| What it holds | A JSON object, by convention `{"seatrial_audit": 1, "started_at": "<ISO 8601>"}`. The frame reads nothing from it. Existence is the switch, so a damaged marker cannot switch the hooks off |
| Where the frame looks | The project root and the directories directly inside it |
| What the project root is | `CLAUDE_PROJECT_DIR`; if that is unset, the working directory of the hook process |
| Two markers in one project | The frame cannot tell which directory is the audit's. It refuses every tool call until the operator removes one, and does not block a stop |

The project root is not taken from `cwd` in the hook input, for two reasons. `cwd` follows the agent's `cd`, so the agent could step outside the audit. And when stdin is malformed there is no `cwd` to read, while the question "is an audit active" still has to be answered before the frame decides whether malformed input denies. `CLAUDE_PROJECT_DIR` stays where the session started. A pointer file was the alternative: it allows an audit directory anywhere, and it makes Stage 0 write two files, with the hooks inert if the second is forgotten. One file in a place the frame can find without help was preferred, at the cost stated under Limits.

While the marker exists the frame itself denies a `Write` or `Edit` of it, including through a symlink, a `Write` that plants a second one, and a `Bash` or `PowerShell` command that names it, runs `git clean`, or removes or moves the audit directory or a directory above it. This protection is part of the frame. It is not a rule and does not count towards the ceiling below.

### What it prints and exits with

| Event | Outcome | stdout | stderr | exit |
|---|---|---|---|---|
| `PreToolUse` | deny | `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":…}}` | the reason | 2 |
| `PreToolUse` | ask | the same object with `"ask"` | empty | 0 |
| `PostToolUse`, `Stop` | block | `{"decision":"block","reason":…}` | the reason | 2 |
| any | no decision | empty | empty | 0 |

A refusal is sent both ways. The reference's own advice is to pick one, exit codes or JSON on exit 0. JSON on exit 0 alone fails open when anything else reaches stdout: the output is then read as plain text and the call proceeds. Exit 2 with stderr blocks whatever stdout holds, and the reference defines the combination: with valid JSON and exit 2 the call stays blocked and the JSON's reason is used. `ask` has no exit-code form and depends on a clean stdout.

When several rules decide one call, deny outranks ask and every refusing rule's reason is printed.

**Rules narrow and never widen.** A guard may return `deny` or `ask` on `PreToolUse` and `block` on `PostToolUse` and `Stop`. `allow` is refused as a rule fault: an allow skips the permission prompt, and a guard that can do that is a second permission system nobody reviews.

**The frame never asks.** Every decision the frame makes on its own is a deny, a block or nothing. A prompt comes only from a rule that returns `ask`.

### What a fault does

All of this is while an audit is active.

| Fault | `PreToolUse` | `PostToolUse` | `Stop` |
|---|---|---|---|
| stdin unreadable: empty, not JSON, not an object, no `hook_event_name`, a tool event with no `tool_name` or a `tool_input` that is not an object, or never closed | deny | block | **not blocked**: exit 1, fault on stderr |
| a guard fails (direction `closed`) | deny | block | block |
| a recorder fails (direction `open`) | nothing blocked; marked partial | the same | the same |
| the registry is malformed or over its ceiling, the event argument disagrees with stdin, or a second argument is given | deny | block | block |
| the frame itself throws | deny | block | block |
| two markers | deny | block | not blocked: exit 1 |
| stdin unreadable and no event argument | exit 2, fault on stderr, on whatever event it was | | |
| stdin unreadable on an event the frame has no rules for | exit 1, fault on stderr | | |

A rule fails when it throws, returns a Promise, returns `allow` or another decision its event does not take, gives no reason, or changes its input.

**Each rule states its failure direction, and the registry refuses one that does not.** A guard is `closed`: its error refuses the call. A recorder is `open`: its error blocks nothing, goes to stderr, and is written into that invocation's friction record, which is what marks the run partial. A recorder that returns a decision is treated as failed. A limit that needs both registers twice under one id, a guard on one event and a recorder on another.

Unreadable stdin on `Stop` does not block, for three reasons. Claude Code writes hook stdin and the agent cannot alter or repair it, so the fault is not an attack path. A block would cost up to eight model continuations at the end of every turn and enforce nothing. And the reference exempts `Stop` hooks from `onFailure` for the same reason, in its words because "Claude can't repair a hook that won't run". A guard's fault on `Stop` does block: a rule reads files the agent can write, so a crash there is within the agent's reach.

**An unknown tool gets no decision.** A rule runs only for the tool names it lists, because `tool_input` has a different shape for every tool. The cost is stated under Limits.

**stdin is read to its end, as it arrives.** Claude Code starts the hook process and writes the input afterwards. The first version read stdin once, synchronously. Started that way it found the pipe empty and denied calls it had never seen: 7 of 20 simultaneous spawns, and 20 of 20 when the write came 200 ms late. The entry point now reads until stdin closes, including when no audit is active, where an early exit would break the writer's pipe. It gives up after five seconds and treats a stdin that never closed as unreadable.

### The budget every rule is held to

| # | Requirement | How the frame meets it |
|---|---|---|
| 1 | Inert outside an audit | No marker, no decision and no write, for any input |
| 2 | One process per event | One entry point, one registry; all rules for an event run in the one invocation |
| 3 | No prompt in the normal path | The frame never returns `ask`; prompts are counted |
| 4 | A latency ceiling | An invocation finishes within 100 ms at the median and 500 ms at worst, asserted over 40 spawns of the real entry point, with an audit active and without |
| 5 | Safe under parallel workers | The frame writes one file per invocation, created exclusively, and never reads, appends to or locks a shared file. It gives rules no shared log |
| 6 | A stated failure direction | `direction` is required on every rule and applied when it fails |
| 7 | A ceiling on count | The registry refuses more than eight limits. A ninth needs an entry in the improvement memory showing a failure the eight did not stop |
| 8 | Friction is measured | Each invocation in an active audit leaves one record; `hook.mjs stats <audit-dir>` adds them up |

**The latency figure includes Node start-up**, because that is what Claude Code waits for: the clock runs from before the process is spawned until it has exited. On the machine this was built on, over seven runs of 40 spawns each, the median was 36 to 40 ms and the worst 47 to 62 ms, the same with an audit active and without. A bare `node -e ""` took about 23 ms there, so roughly two thirds of the figure is Node starting. The hook's own account, from process start to writing its record, was 30 to 32 ms at the median. No CI runner was measured. The ceiling is the stated one; if a runner cannot meet it the suite fails there and the number is the finding.

**A friction record** is one JSON object in a file of its own under `<audit-dir>/hook-friction/`:

```json
{"v":1,"at":"2026-11-30T09:30:00.000Z","event":"PreToolUse","tool":"Write","agent":null,"decision":"deny","by":["H2"],"partial":[],"fault":null,"ms":30.9}
```

`agent` is the `agent_id` of the subagent the call came from, or null for the main session. `by` lists the rules behind the decision, or `frame`. `partial` lists recorders that failed. `ms` is the time from the start of the hook process to the record. `stats` reports invocations, denials, blocks, prompts, faults, recorder failures, records it could not read, and total, median and worst hook time. A record that cannot be written changes no decision and says so on stderr.

**The suite locks the behaviour.** `test-hooks.mjs` spawns the real entry point, and drives test-only rules through the same `cli()` by running itself as the hook process. `hook.mjs` has no switch that loads rules from outside itself. A rule's cases are written before the rule: a refusal, its nearest legitimate call, and the same refusal with no active audit.

## The hooks reference, as read on 2026-11-30

Source: `https://code.claude.com/docs/en/hooks`. Section names are given so a later reader can recheck each fact. Where a later reading disagrees, the reference wins and the affected checks in `test-hooks.mjs` change with it.

**Input** (Common input fields; PreToolUse input; PostToolUse input; Stop input)

- Every event carries `session_id`, `transcript_path`, `cwd` and `hook_event_name`. `permission_mode` is on most events. `prompt_id`, `scratchpad_dir` and `effort` may be absent.
- `agent_id` and `agent_type` are present when the hook fires inside a subagent, and `agent_id` is unique to it. The reference describes `agent_id` only for subagents and in-process teammates; its main-session examples carry none.
- `PreToolUse` adds `tool_name`, `tool_input` and `tool_use_id`. An MCP tool also carries `mcp_server`.
- `tool_input` by tool: `Write` `{file_path, content}`; `Edit` `{file_path, old_string, new_string, replace_all}`; `Read` `{file_path, offset, limit}`; `Bash` `{command, description, timeout, run_in_background}`; `Glob` `{pattern, path}`; `Grep` `{pattern, path, glob, output_mode, -i, multiline}`. The reference has no table for `NotebookEdit`.
- For `Write`, `Edit` and `Read`, `file_path` is absolute: `~` and relative spellings are expanded before hooks run. On Windows it arrives with backslashes.
- `PostToolUse` adds `tool_response`, the tool's structured output, and `duration_ms`. It runs after a successful call; a failed call fires `PostToolUseFailure`. The reference shows `tool_response` for `Write` (`{filePath, type}`) and gives none for `Read`.
- `Stop` adds `stop_hook_active`, `last_assistant_message`, `background_tasks` and `session_crons`. It fires when the main agent finishes responding, at the end of every turn. It does not fire on a user interrupt. A subagent finishing fires `SubagentStop`.

**Output** (Exit code output; JSON output; PreToolUse decision control; Stop decision control)

- Exit 0 with nothing on stdout is no decision: the call goes through the normal permission flow. Silence does not approve it.
- stdout counts as JSON only when it is one object with nothing around it but whitespace.
- `PreToolUse` decides through `hookSpecificOutput`, which must carry `hookEventName`: `permissionDecision` is `allow`, `deny`, `ask` or `defer`, with `permissionDecisionReason`. A deny reason is shown to Claude, an ask reason to the user. Across hooks, deny outranks defer, ask and allow. Permission deny and ask rules are still evaluated whatever a hook returns.
- Exit 2 blocks a `PreToolUse` call with stderr as the reason. If valid JSON is also printed its reason is used, and the call stays blocked even if that JSON says allow.
- Any other exit code is a non-blocking error and the call goes ahead, unless valid JSON was printed, in which case the JSON decides.
- `Stop` and `PostToolUse` take a top-level `{"decision":"block","reason":…}`. Exit 2 on `Stop` keeps Claude working with stderr as the reason. Exit 2 on `PostToolUse` shows stderr to Claude; the tool has already run.
- On `Stop`, exit 2 with a blank stdout and a stderr containing "No such file" or "can't open" is treated as a missing script and does not block. The frame prints its block object on stdout, so its stdout is never blank on a block.
- After eight consecutive continuations caused by stop hooks, Claude Code overrides the next block and ends the turn. The count resets when Claude calls a tool.
- In a `-p` run with nobody to answer, an `ask` is denied and Claude reads the reason in the tool result.

**Failure** (Timeouts; Block the action when a hook fails)

- A command hook's default timeout is 600 seconds. A `PreToolUse` hook that times out does not block the call.
- `"onFailure": "block"` on a command hook (Claude Code v2.1.295 or later) makes a failure do what exit 2 does on that event. A failure is: cannot start, an exit code other than 0 or 2, a timeout, or JSON output that cannot be parsed. Without it a missing or crashing hook lets the call through.
- `onFailure` has no effect on `Stop` hooks.

**Where hooks run** (Hook locations; Reference scripts by path; Hooks in skills and agents; Disable or remove hooks; Workspace trust)

- Hooks from settings files, managed policy settings and plugins also run inside subagents, with `agent_id` and `agent_type` in the input. The reference does not say this of hooks in a skill's frontmatter.
- A skill's frontmatter hooks register when the skill is invoked and are removed on exit, `/clear` or `/resume`.
- `CLAUDE_PROJECT_DIR` is the project root where the session started, and it stays there when Claude changes directory or enters a worktree; `cwd` in the hook input follows Claude. The reference documents it as a placeholder in hook commands and uses it as an environment variable inside an example hook script. It does not state outright that every hook process receives it in its environment.
- `"disableAllHooks": true` in a settings file turns off every hook that is not managed, and edits to settings files are picked up while the session runs. A `ConfigChange` hook can block a settings change.
- In an interactive session, hooks from settings files wait for the workspace trust dialog.

**What `PreToolUse` does not see** (PreToolUse; Common fields; FileChanged)

- A file named with `@` in a prompt is inserted with no tool call, so no hook fires for it.
- A matcher on `Bash` does not match the `PowerShell` tool, which carries shell commands on Windows.
- The `if` filter on Bash commands is best-effort, and the reference says to use the permission system for a hard allow or deny.
- `FileChanged` fires after a watched file changes, whatever changed it. It cannot block.

## Limits

- **Hooks bind Claude Code only.** Another executor runs on instruction, as before.
- **A hook that does not answer does not block.** A missing script, a crash before the answer or a timeout lets a `PreToolUse` call through unless its registration sets `"onFailure": "block"`. The entry point cannot fix this from inside; the registration must.
- **A `Stop` hook is not a gate.** It cannot be made to block on failure, it does not fire on an interrupt, and Claude Code ends the turn after eight blocked stops in a row. A stop rule tells the agent why it should not finish and costs it turns. The renderer's own validation (ADR 0016) remains the control on delivery.
- **An audit directory the frame cannot find leaves the hooks inert.** It must be the project root or a directory directly inside it. One two levels down, or outside the project, is not seen, and nothing says so at the time. `hook.mjs stats <audit-dir>` reporting zero invocations after tool calls is the sign.
- **Without `CLAUDE_PROJECT_DIR` the frame trusts the process's working directory.** If that follows the agent's `cd`, a `cd` out of the project makes the audit read as inactive. Whoever registers the hooks confirms the variable reaches the hook process.
- **Matching a Bash command is matching text.** The marker protection does not catch a glob, a variable, a `cd` into the audit directory first, or another program that deletes. It errs the other way too: a removal or move command with `.` as an operand at the project root is refused. Later rules that read `tool_input.command` share the limit. Pair each Bash refusal with a permission rule, and keep operating-system ownership of the evidence directory where forgery matters.
- **A tool no rule lists is not guarded.** An MCP file tool, `NotebookEdit` or a tool added later passes untouched until a rule names it. The marker protection has the same gap.
- **The marker cannot hold anything that changes during the audit**, because the frame refuses writes to it. A rule that must remember an answer for the rest of the audit keeps it elsewhere.
- **Friction records are measurements, not evidence.** They sit in the audit directory, which the agent can write. An agent can delete them. They are one small file per tool call, so an audit of a few thousand calls leaves a few thousand files.
- **A recorder's failure reaches the friction record and stderr and nothing else.** No gate rule yet turns a non-zero `recorder_failures` into a report that must declare itself partial. That belongs with the first recorder.
- **`PostToolUse` cannot undo a call.** It records; `PreToolUse` prevents.
- **Hooks can be switched off** from a settings file the agent may be able to write. The registration has to account for that.
- **`ask` fails open on a spoiled stdout**, having no exit-code form.
- **The latency figures come from one machine.** The suite asserts the ceiling wherever it runs.
- **The suite's input is transcribed, not captured.** The builders in `test-hooks.mjs` follow the reference's tables and examples. No hook has run inside Claude Code from this repository. The first registered session should dump its stdin and compare.

## Left for registration

The entry point cannot do these from inside. Whoever registers the hooks has to.

- Register each event once, as `node <path>/hook.mjs <Event>`. The file is not executable, and without the argument an unreadable stdin on `Stop` is treated as strictly as one on `PreToolUse`.
- Set `"onFailure": "block"` on every `PreToolUse` registration.
- Match `PowerShell` wherever `Bash` is matched.
- Confirm `CLAUDE_PROJECT_DIR` is in the hook's environment.
- Have Stage 0 write the marker. The orchestrator does not do so yet.
- Decide what stops the agent switching hooks off, and where the hooks must fire inside subagents use a route the reference documents for that: a settings file, managed settings or a plugin.

## Consequences

- The copy that installs the skills now carries `scripts/hooks/hook.mjs`. It is inert three times over: the copy registers nothing, no audit marker exists until an orchestrator writes one, and the registry is empty.
- A session with no audit pays one Node start per matched tool call once hooks are registered, about 37 ms here, and gets no refusal and no prompt.
- A false refusal stops legitimate work, and an agent that is refused wrongly will look for the check to loosen. Every refusal needs its nearest legitimate call beside it in the suite.
- The ceiling of eight forces a choice when a ninth limit appears. That is its purpose.
- One more file and one more suite to maintain, under the same discipline as the gate. The suite takes about ten seconds here, most of it spawning Node a few hundred times.

## Rejected

| Edit | Reason |
|---|---|
| Deny with JSON on exit 0 only, as the reference advises | Fails open when anything else is written to stdout |
| Block a `Stop` on unreadable stdin | The agent cannot repair it; eight wasted continuations a turn; enforces nothing |
| Let a rule return `allow` | Skips the permission prompt; a guard must not grant |
| A wildcard that runs a rule for every tool | `tool_input` differs per tool; a rule that misreads an unknown shape fails closed on calls it has no business judging |
| A flag or variable that loads rules from a path, for tests | A door in a guard. The suite runs itself as the hook process instead |
| Guarding every session, audit or not | A settings-file install would refuse ordinary edits in the target repository, and the hooks would be switched off |
| Finding the audit from `cwd` in the hook input | Follows the agent's `cd`; unreadable when stdin is malformed |
| A pointer file naming the audit directory | Two files for Stage 0 to write, and inert hooks if the second is forgotten |
| One shared friction log, appended to | Hook processes run in parallel; a shared file needs a lock or loses lines |
| Reading stdin once, synchronously | Finds the pipe empty when the writer is a moment behind, and denies calls it never saw |

## Enforced by

- `skills/production-audit/scripts/hooks/hook.mjs` — `run`, `cli`, `readStdin`, `findAudit`, `markerFault`, `readInput`, `evaluate`, `respond`, `refuse`, `record`, `stats`, `registryFaults`, `isEntryPoint`, `EVENTS`, `RULES`, `MARKER`, `SPOOL`, `MAX_LIMITS`, `STDIN_DEADLINE_MS`.
- `skills/production-audit/scripts/test-hooks.mjs` — 120 checks at this record; exit 1 on any flip.
- `.github/workflows/tests.yml` — runs the suite on every push and pull request.
- `.claude/skills/release-check/scripts/check-consistency.mjs` — section 13 fails a suite that the workflow does not run.
