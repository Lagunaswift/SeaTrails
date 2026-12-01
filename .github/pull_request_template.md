## New check / lens / change

**id:**

**What it catches (one line):**

**Seen in a real codebase?** (yes/no — it's why this exists)

### Checklist
- [ ] One check per PR
- [ ] All sections filled in
- [ ] `How to detect` is precise enough that two people would flag the same lines
- [ ] Severity ranked by likely damage, not category alarm
- [ ] Credential checks record the *type*, never the secret value
- [ ] No real app names, file paths, or live findings anywhere in the contribution

### Declarations

<!--
CI judges this pull request by the base branch's test cases (the `diff` job, check-diff.mjs).
Most pull requests need nothing here. If that job fails and the failure is intended, put the
line it printed below this comment, on a line of its own. Text inside this comment is not read.

  Case-change: the exact name the failure printed (a case, a suite file, or a survivor entry)
      One line per item. Say above why the case no longer holds. The reviewer accepts or refuses the claim.

  No-record: why a change under skills/production-audit/ needs no line in docs/HANDOVER.md
      and no file in docs/decisions/. An empty reason fails.
-->
