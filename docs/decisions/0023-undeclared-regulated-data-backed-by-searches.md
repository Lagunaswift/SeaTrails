# 0023 — A stack profile with no regulated class is backed by six replayed searches

**Status:** Accepted
**Date:** 2026-12-01
**Extends:** 0010 (data-class-triggered compliance duty) and 0018 (observation records). Closes part of the hole 0010 states. Leaves the hole 0017 states open, for the reasons below.

## Context

ADR 0010 makes the compliance duty mandatory when `stack_profile.data_classes` holds a regulated class, and says what that rests on: "a run that never populates `data_classes` never triggers the gate". Since ADR 0018 a report under `assurance_version: 2` can cite a search the gate replays against the captured snapshot. A claim of absence can therefore be checked: not that the auditor looked, but that a stated pattern finds nothing in the inventory.

Run on 2026-12-01 against the unchanged gate: a repository whose only file declares a `dateOfBirth` field, captured and audited under version 2 with `data_classes: []` and no search, passed with "all hard invariants hold". Writing `["personal"]` instead passed the same way, because the duty keys off regulated classes only.

The hooks audit proposed two such rules: G1 for an empty `data_classes`, and G2 for a report that does not select the website profile, which 0017 says the gate cannot detect.

## Decision

1. **The trigger.** Under `assurance_version: 2`, when `stack_profile` has a `data_classes` key and no entry matches `REGULATED_CLASS_RE`. `[]`, `["personal"]` and any list of unregulated tokens are the same claim: the code holds no regulated data. A report that leaves the key out is warned about and not judged.
2. **The searches.** `stack_profile.data_class_searches` cites one search per regulated row of `stack-adaptation.md`'s table: health, the other special categories, children, financial, government id, precise location. Each is recorded with subject `data-classes`, the pattern pinned in `REGULATED_FIELD_SEARCHES`, flags `i`, no `include` and `expect: "absent"`, and holds on replay. A missing search, a different form and a match each fail the report.
3. **The list is fixed.** The gate compares patterns as strings, so a report cannot drop an entry or narrow the scan. The patterns come from the table's signals. Eight signals that code holding no such data uses as ordinary identifiers are dropped or written as the compound field name; `stack-adaptation.md` names them. One search per row because the whole list is 384 characters and a search pattern holds 300. The reference prints the list as JSON for the operator, and the consistency checker holds it to the gate's.
4. **A match has two answers.** Declare the class, which brings the duty pass of 0010. Or, for a file that holds no code or data, restart capture with it excluded for a stated reason; the report prints every exclusion. The gate takes no note in place of either.
5. **Accounting is unchanged.** The searches are observations like any other: each is cited exactly once, on the entry whose subject it carries. A legacy report that names `data_class_searches` makes an observation-backed claim and fails.

## Considered and not done

- **G2, the website profile.** Two reasons, both measured at `59d1376`. The trigger would be a missing field, `scope.review_profiles`, and every version 2 report in the base branch's `test-observation.mjs` lacks it; `check-diff.mjs` runs that suite against the head, so the rule would fail the base's own cases. And a fixed list of route and template patterns matches repositories that are not websites: a list written for the measurement matched 17 lines in 7 files of this repository, which serves no pages, and one route line. Which patterns mark a user-facing website is a guess this repository has no corpus to test. Handover follow-up 50.
- **G1 when `data_classes` is absent.** The same base suite builds version 2 reports with no `stack_profile`. Follow-up 49.
- **Exempting only the rows whose class is declared.** A report that declares `financial` is not searched for health fields. Mapping each declared token to the rows it answers is a decision of its own. Follow-up 48.
- **A note that excuses a match.** A cheating report would write one over its schema file. The exclusion route costs a restart and is printed.

## Consequences

- An empty or unregulated `data_classes` is no longer a free path past the duty for a field the list names.
- The rule sees text. Prose that names a field fails a search as a schema does. Measured once, on this repository's 528 tracked files, an audit suite whose prose discusses these fields: all six searches match, health 78 lines in 30 files and `symptom` alone 43, all of them debugging prose. No application repository has been measured, so how often an honest application audit meets a match from prose is not known.
- A field named outside the list (`birthday`, `nhsNumber`) passes. A file excluded from capture is not searched.
- The operator runs six more searches per audit that declares no regulated class.

## Enforced by

- `skills/production-audit/scripts/audit-check.mjs`: `REGULATED_FIELD_SEARCHES`, `checkDataClassSearches`.
- `skills/production-audit/scripts/observation.mjs`: `checkObservations` (accounting for `stack_profile.data_class_searches`), `claimsObservations`.
- `skills/production-audit/references/stack-adaptation.md`: the list, the exits and the limits; `observation-contract.md` and `report-format.md`: the field.
- `skills/production-audit/scripts/test-observation.mjs`: the date-of-birth fixture and its neighbours; `run-tests.mjs`: the legacy case.
- `.claude/skills/release-check/scripts/check-consistency.mjs`: section 19.
