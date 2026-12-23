# Fork improvement plan

The starting point is
[upstream v0.0.1](https://github.com/Commonwealth-Bank-of-Australia/CodeCheck/tree/3231a0def630ff7f1529de47af2ea763d23b8217).
The priorities below address review reliability. Each has an acceptance check.

| Order | Change                                  | Acceptance check                                                                                                                                                 |
| ----- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Distinguish the fork                    | Both marketplaces install the same version under `fn5-codecheck`. The README credits the original publisher.                                                     |
| 2     | Resolve the requested Git comparison    | A single commit on the default branch includes its own changes. A release-targeted PR excludes earlier release work. Local edits never change committed results. |
| 3     | Respect explicit limits                 | Compare “prioritise CWE-89” with “CWE-89 only”. The second request assigns no unrelated passes, including follow-ups.                                            |
| 4     | Account for incomplete work             | Missing, declined and truncated answers remain visible. Reading a path for one assignment cannot complete another.                                               |
| 5     | Preserve uncertainty and review history | Open items identify the missing fact and how to resolve it. Disagreement, skipped review and proposed suppressions survive export.                               |
| 6     | Check integration                       | Run the offline suite, validate synthetic exports against SARIF 2.1.0 and smoke-test local installation in each host.                                            |

## Manual checks before relying on a run

- Compare the report with the host's task history. Interrupt one assignment and
  one entire run. Confirm the first is labelled partial and the second is
  treated as missing, even with zero findings.
- On a disposable text-only repository, compare paths and object IDs with Git.
  Change a local file without renaming it during a local review and check for
  drift. Repeat with a pinned commit and confirm source reads use the commit.
- Give the same path to two assignments. Withhold one answer. Check that the
  ledger shows separate outcomes. Repeat with a restricted request and inspect
  the briefs as well as the report.
- Withhold a configuration value. The report should state what is unknown, leave
  unsupported metrics pending and avoid claiming a reproduction.
- Before adopting an external viewer, inspect a synthetic confirmed, open,
  disputed and proposed-for-suppression result there. Retain the original record
  if the viewer hides any distinctions.

These checks concern scope and reporting. Evaluating detection quality requires
a separate authorised benchmark with known outcomes, human adjudication,
repeated runs and recorded model versions, time and cost.

## Plugin packaging

From a clean checkout, use disposable profiles in both hosts. Follow the README
install steps and confirm both skills are discoverable. Compare the installed
`skills/` directory with the checkout, including the scope helper, JSON schema
and example. In Claude Code, `claude plugin validate .` checks the marketplace
and listing assets.

The shared icon is drawn in [assets/codecheck.svg](../assets/codecheck.svg).
Regenerate the 512-pixel listing PNG with an FFmpeg build that supports librsvg.

```sh
ffmpeg -i assets/codecheck.svg -frames:v 1 -y assets/icon.png
```
