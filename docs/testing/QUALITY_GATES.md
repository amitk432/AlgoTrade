# Quality gates and defect triage

The central config declares required suites and numerical pass/flaky thresholds. Successful quality aggregation requires valid evidence from the named inputs and a successful document-level CI result. Failures or flaky/skipped results in a mandatory suite fail the gate. A missing or corrupt source yields an incomplete outcome if no confirmed failure already makes it a no-go. The production workflow also requires successful quality and defensive security runs on the exact commit.

Pass percentage divides passed cases by passed, failed and flaky cases. Execution completion is reported cases with those three statuses divided by all unique cases present in the submitted reports. Missing evidence remains explicit because absent reports cannot support an overall planned-case count. Coverage percentages in the config are targets for subsequent enforcement. They are not release exemptions.

| Severity | Criteria |
|---|---|
| P0 | Unsafe exposure, lost protection, material financial misstatement, broken account isolation or critical authentication failure |
| P1 | Major business flow, release or operational control failure |
| P2 | Secondary functionality or accessibility issue with a workable path |
| P3 | Cosmetic, text or low-impact issue |

Record defect ID, title, environment, commit, test ID, requirement, priority, severity, preconditions, steps, expected and actual behavior, restricted evidence, owner, root cause and regression reference. Diagnostic retries are visible. Critical safety failures remain release-gating until repaired. Owners must document unresolved requirements and approved risk acceptance outside test output.

Keep execution trends only where a retention and case identity policy exists. Wall-clock duration, escaped defects and change failure rate require historical records. The reports publish summed test time separately from wall-clock timing when the runner supplies it.
