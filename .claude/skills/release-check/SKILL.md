---
name: release-check
description: "Use this skill before committing or merging any change to this repo — especially changes under skills/. Trigger on 'release check', 'pre-merge check', 'is this ready to commit', 'validate the repo', or at the end of any task that touched the suite. It runs the harness regression suite and the cross-file consistency checker, then walks the judgement checks a script cannot do."
---

# Release check for seatrial

The suite's registration data is spread across files that must agree (harness enums, finding schema, lens registry, orchestrator docs, README counts). This repo's characteristic failure is drift between them — every past lens addition left at least one stale count behind. The check is two scripts, a third that judges a pull request's diff, and a short judgement pass.

## 1. The scripts (hard gates)

```bash
node skills/production-audit/scripts/run-tests.mjs
node .claude/skills/release-check/scripts/check-consistency.mjs
node .claude/skills/release-check/scripts/test-consistency.mjs   # only if you changed check-consistency.mjs
```

All must exit 0. `test-consistency.mjs` copies the tree to a temporary directory, plants a violation of each rule in sections 7 and 20 to 22, and its nearest legitimate change, and requires the exact failure lines and no others. The consistency checker cross-references:

- harness `LENSES` / `CATEGORIES` / `LENS_CATEGORIES` / `LENS_PREFIXES` ↔ `finding-schema.md` enums and prefix table ↔ `lens-registry.md` entries ↔ directories on disk;
- README's "N skills total (L lenses + 1 orchestrator + C craft)" arithmetic, lens table, and adversarial-case count ↔ reality;
- `ARCHITECTURE.md` and `running-the-lenses.md` counts;
- every skill's frontmatter, under `skills/` and `.claude/skills/` (section 7): exactly the top-level keys `name` and `description`, once each, with indented and blank lines read as part of the key above them; the name matches the directory;
- dead `references/*.md` links inside production-audit;
- every suite in `skills/production-audit/scripts/` (`run-tests.mjs` and each `test-*.mjs`) ↔ a `run: node` step in `.github/workflows/tests.yml`;
- the mutation check: `mutate-gate.mjs` has its own CI step, every entry in `mutation-survivors.json` still names a mutant, and the README's figures equal the mutant count, its split into whole functions and failure sites, the record's length and the difference (the sweep itself runs in CI, not here);
- the diff check: `check-diff.mjs` and its self-test `test-diff.mjs` each have a CI step, the job that runs the check fetches full history and passes the base sha and the pull request body through `env`, no `run:` command interpolates a `${{ }}` expression, and the workflow does not use `pull_request_target`;
- the worker definitions in `agents/` (section 16): the directory holds `seatrial-lens.md` and `seatrial-verifier.md` and nothing else; each has frontmatter of exactly three one-line keys, with `name` equal to the file name, `description` one double-quoted string and `tools` listing only `Read`, `Grep` and `Glob`; each name appears in the orchestrator's Stage 2 or Stage 4 text, in that stage's reference and in the operators' guide; no worker name in the product docs lacks a definition; every install step that copies `skills/` also copies `agents/` into `.claude/agents/`; nothing under `agents/` is caught by `.gitignore`. The two-key frontmatter rule is for skills. A definition needs `tools`, because without it the worker inherits every tool, and any fourth key fails. The section reads files and cannot show that a host honours them (ADR 0020);
- the watch list (section 17): the failure classes `audit-transcript.mjs` counts are the classes in the first column of the table under "Watch list" in `docs/decisions/IMPROVEMENT-MEMORY.md`, name for name, so a row the script prints can be appended to a class the table has;
- the install leaves the benchmark behind (section 18): every install step that copies `skills/` is followed in the same file by an `rm` under `.claude/skills/` that covers every file matched by `LABEL_MATERIAL` in `audit-transcript.mjs` (today `scripts/benchmark/`, `benchmark.mjs` and `test-benchmark.mjs`), and every path that `rm` names exists under `skills/`. The section reads the documents and does not run the install;
- dangling skill names in "Skills this leans on" / "Relationship to other skills" sections;
- no dependency (section 20): no file named `package.json` among the files Git tracks or would track; every static import, `export … from`, `require('…')` and `import('…')` with a literal specifier in a JavaScript file names a `node:` builtin or a path starting `./` or `../` (a builtin without the prefix fails); `createRequire` only in a file `REQUIRE_ALLOWED` names, for the packages it lists with its reason (today the web-journey probe and `test-observation.mjs`, for `playwright`); every Python import in the standard library of the `python3` on the path, or a script beside the file. The JavaScript is read as tokens, so text in strings, templates, regular expressions and comments is data. A specifier computed at run time is not judged, and with no Python 3.10 or later the Python half warns;
- the repository's own prose (section 21): the gate's `SLOP_HARD` list, read from `audit-check.mjs`, over every Markdown file Git tracks or would track, with wrapped lines joined. `SLOP_QUOTED` names the files that quote the patterns, each with its reason and its phrases; a match anywhere else, a phrase a listed file is not listed for, and a listed phrase the file no longer holds each fail. `SLOP_WARN` is not run;
- the checker's self-test, `test-consistency.mjs`, has a CI step (section 22).

No standing warnings are expected — a clean run is `0 failure(s), 0 warning(s)`. Any warning or failure needs fixing or an allowlist entry *with a comment saying why*. If the checker exits 2, a parse anchor disappeared: a doc changed shape, and either the doc or the checker needs a deliberate update — do not paper over it.

## 2. The diff check (a pull request, judged by the base's cases)

```bash
node .claude/skills/release-check/scripts/check-diff.mjs --base main     # commit first: it compares commits, not the working tree
node .claude/skills/release-check/scripts/test-diff.mjs                  # only if you changed check-diff.mjs
```

A pull request carries its own copy of the suites, so it can weaken a check and delete the case that locked it in one diff. `check-diff.mjs` judges the change by what the base held. CI runs it on every pull request in the `diff` job; on a push it finds no base and says so. With no `--base` it does the same locally. Its header states the rules in full. In short:

- **B1.** The base's `run-tests.mjs`, `test-*.mjs` and `fixtures/` are laid over the head's `skills/production-audit/` in a temporary directory and run there. A base case that fails is printed by name.
- **C1.** Every case a base suite lists is still listed by the head's copy with the same expectation, no counting suite counts fewer, and `mutation-survivors.json` gains no entry. Deleting an entry is free: that is what locking a survivor looks like.
- **C2.** A change to `audit-check.mjs`, `observation.mjs` or `assurance.mjs` raises some suite's case count. A rename, or one case out and one in, raises nothing. Comment lines, blank lines and trailing whitespace are not a change.
- **C3.** A change under `skills/production-audit/` touches `docs/HANDOVER.md` or `docs/decisions/`.

Reading a failure. Each `✖` line names one thing and prints the line that would declare it. There are two declarations, written on a line of their own in the pull request body or as a commit trailer:

- `Case-change:` followed by the exact name the failure printed. It excuses that one item. For a suite that stopped at an assertion, the name is the suite's file and the excuse covers every check after the stop, because none of them ran.
- `No-record:` followed by a reason. It satisfies C3.

Before you write either, decide whether the failure is right. A base case that fails against your gate usually means the gate got weaker; fix the gate. A `Case-change:` line is for a behaviour change you can defend to a reviewer, who sees the line and the reason beside it. The script checks that the claim names the right thing. It cannot check that the claim is true.

Exit 2 means it could not judge: a base commit missing from a shallow clone, or a base whose own suites are red. It never exits 0 in that state.

What it does not hold: the workflow and this script are read from the pull request's head, so a pull request that removes the `diff` job is not judged. That needs a required status check in the repository's settings. A push straight to main is not judged either.

`node .claude/skills/release-check/scripts/check-diff.mjs --history main` applies C3 to each past commit, and `--first-parent` to each merged unit. It is a report on history, not a gate.

## 3. Judgement checks (a script cannot do these)

- **Prose quality.** Reread everything you wrote against `skills/anti-slop-writing/SKILL.md` — the banned words, the banned sentence patterns, the formatting tells (bolded-phrase bullet openers, em-dash overuse), and the contact tells ("The Root Problem": received truisms where a named specific belongs, everything weighted equally, no cost admitted, the predictable arc). This repo's product is judgement expressed in prose; slop in the repo undercuts the pitch.
- **British English** in repo-authored files (the vendored `ui-ux-pro-max` and `stripe-best-practices` keep their upstream voice).
- **No leakage.** No real app names, live findings, secrets, or credential values anywhere — the `.gitignore` blocks audit artifacts, but prose can leak too. Check examples you invented are generic.
- **Detection precision** for any new check: would two people flag the same lines from your wording? Vague detection is the one thing `CONTRIBUTING.md` promises to bounce.
- **Docs moved with the code.** Harness behaviour changes → `finding-schema.md` / `ledger-and-reconciliation.md` / `verification-and-severity.md` / `report-format.md` updated in the same commit. Load-bearing decision changed → new ADR in `docs/decisions/` superseding the old. Suite shape changed → `docs/HANDOVER.md` state section refreshed.
- **`.gitignore` negation trap.** New files under `docs/` need their own `!docs/...` negation or they silently stay untracked (`git status` must show them).

## 4. Commit hygiene

Logical units: product-skill changes, harness+tests changes, and maintainer-docs changes commit separately. Commit messages name the lens/check touched, in the imperative, like the existing history ("Add dependency-audit and infrastructure-config lenses", "Wire new lenses into the audit pipeline"). One check per PR (the public contribution contract); maintainers batching a coherent feature may group, but the PR body then lists each piece.
