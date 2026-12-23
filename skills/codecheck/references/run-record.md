# Run record v1

Use this optional JSON format when the user requests a run record or an export.
Keep the standard Markdown report available for human triage. Return a single
JSON object without Markdown fences when a machine-readable response is
requested. Do not write to the target tree. Use the
[example record](example-run.json) and [JSON Schema](run-record.schema.json)
from the **installed** plugin. The example is synthetic.

## Recording work

- Set `version` to 1. Record `scope.root` as a repository-relative directory
  without a trailing slash, or `.` for the repository root. Use `scope.snapshot`
  to name the review mode, endpoints or local token, count and any uncertainty.
  In `scope.inventory`, give the assessed IDs and source or label them best
  effort.
- `scope.only` holds the allowed CWE IDs for an explicit restriction. An empty
  list means broad review. Put any priority IDs in `scope.priorities` and assign
  them first. Represent an exact requested ID in the assignment even when a
  parent family is used for context.
- Add a row to `plan` **before** each assignment. Use a unique short `id`, a
  `role` and a `target` describing the paths and any limits. Use `scope` for the
  survey, `family` with `cwes` for each specialist, and `review` with `findings`
  for a reviewer batch. Broad reviews also require `open`, `design` and
  `malicious` passes. Track follow-ups separately with the appropriate role.
  Include `requiredPaths` for files assigned for a full read. Use exact
  root-relative paths, without globs.
- Add matching `answers` by assignment ID. Include `state`, `examined` and
  `omissions` with reasons. Each examined entry contains `path` and `extent`.
  Use `whole`, `search` or a one-based inclusive range such as `lines 5-20`.
  Repeat an entry for disjoint ranges. A search alone cannot complete an
  assignment. Reviewer reads must cover the cited lines. If a task never
  replied, leave its plan row intact. Use a known host outcome such as
  `declined`, `timeout` or `truncated` when available. Never invent a
  completion. Review answers include `verdicts` keyed by finding ID, with values
  `confirms`, `refutes` or `open`.
- Set `status` to `complete`, `partial`, `blocked` or `empty` using the report
  rules. Include the threat model, exclusions, skipped work, unread paths and
  material assumptions in `limitations`. A missing final answer is incomplete.

## Findings and decisions

Include a stable ID within the run, a reusable rule ID such as
`CC-template-escaping`, title, root-relative POSIX path, positive line number,
in-scope CWEs, redacted evidence and the final decision with its reasoning.
Explain disagreements. Keep each candidate's verdicts even when discarded.

| Kind               | Required details                                                                                                                                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fail`             | Confidence, reachability and the 11-metric CVSS 4.0 base vector. An optional `suppression` contains only the proposed reason. A deliberate minor-item exception needs a `reviewSkipped` reason. |
| `open` or `review` | Use `unknown` for the missing fact or disagreement and `resolve` for what would settle it. Omit metrics, proof and suppression.                                                                 |
| `discarded`        | Cite file and line evidence in the decision. Omit metrics and suppression.                                                                                                                      |

## Validation and export

Use the fork's `tools/cli.mjs` in a trusted environment outside the review. The
checker validates structure and reconciles the recorded plan, scope, verdicts
and outcomes. It cannot see undisclosed tasks, verify source reads or judge the
evidence. Compare with the host's task log. Exit code 0 from `check` indicates
completion regardless of the number of findings. Code 2 indicates an incomplete,
blocked or empty run. Code 1 indicates invalid input or a command error. The
`sarif` command refuses non-complete records.

The exporter preserves result kind, review counts, uncertainty and decisions. It
encodes root-relative paths as repository-relative URI segments and computes a
numeric CVSS-B score from the supplied vector for confirmed findings only. The
rule ID stays independent of the finding number and location. Discards remain in
run properties with the original ledger and limitations.

An external suppression proposal stays on a `fail` result. The
[SARIF suppression object](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html)
has its own required kind. For example,

```json
{
  "kind": "external",
  "status": "underReview",
  "justification": "used in tests"
}
```

No proposal is accepted automatically. The result message also mentions the
proposal. Some viewers filter suppressions, omit open items or hide custom
properties. Verify the intended viewer with synthetic records before depending
on it. Retain the original record and Markdown privately.
