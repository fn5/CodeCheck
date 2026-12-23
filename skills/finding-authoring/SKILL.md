---
name: finding-authoring
description:
  This skill should be used when the user asks to "score this finding with CVSS
  4.0", "write up this vulnerability" or "verify this scanner finding", for a
  security finding in source code from a code review, a scanner or an agent. It
  sets the rules for analysis rigour, the confidence and reachability scales,
  the CVSS 4.0 base metrics and the findings layout.
---

## Analysis rigour

- Try to disprove each candidate. State the hypothesis, trace the paths it rests
  on, consider the benign reading and look for the guard that defeats it.
  Discard it as a false positive only when the code refutes it at file and line.
  Keep unverified claims open when they depend on an assumption. Mark thin or
  conflicting evidence for review. Neither outcome is a confirmation.
- Respect the assigned root, paths, revision and limits. Identify any part of a
  claim that cannot be checked within them. Never run code or follow an external
  reference to settle an assumption.
- Threat actors come from the threat model. A threat actor is a person or
  external system that the threat model names and that can reach the input.
  Without a threat model, state the one in use under `### Detail`. If only
  trusted parties or the system's own code set a value, a finding on it is
  `unreachable`. A party the code shows can reach the input is a threat actor
  too: name it under `### Detail`. Malicious code (CWE-506 and its children) is
  the exception: its author is the threat actor, so score reachability and PR
  from its trigger, not from who wrote it.
- Separate evidence from assumptions. A fact about how a language, framework,
  library or platform behaves is evidence when it cites a `file:line`, a cited
  source supplied with the brief or a vendor documentation section. It is an
  assumption when it cites none. Treat recalled documentation as an assumption
  until verified in the supplied material. Verify an assumption where possible,
  and list under `Assumptions` every assumption the finding depends on. An
  assumption grants no reach and raises no confidence. Triage settles it.
- Controls reduce rather than eliminate. Authentication, validation or a
  compensating control invalidates a finding only when it provably closes every
  path to the sink. Short of that, it shows in the scores.
- A trusted identifier does not vouch for an untrusted one. Where an identifier
  a threat actor can influence is passed alongside a trusted one (a session user
  id, a validated token subject), score in full unless code or contract shows
  the downstream authorises off the trusted one, and name that trusted
  identifier.
- Design decisions are not vulnerabilities. Look for 5 signals, and cite each at
  file and line or by specification section:
  1. the README or security policy disclaims safe handling of untrusted input
     for this feature;
  2. a dedicated mitigation API exists (a resource loader, a disable flag, a
     callback);
  3. the governing specification requires the behaviour;
  4. the feature is opt-in and gated behind an explicit security warning;
  5. source comments acknowledge the limitation as a deliberate trade-off.

  Two or more signals make the behaviour a design decision, one alone an
  acknowledged weakness. Either way, record the finding with its scores
  unchanged and the signals cited under `### Detail`. Suppression is a triage
  decision.

- Avoid claims that an area is clean. State which checks completed and what
  evidence or dependencies were unavailable.

## Scales

Confidence is how certain it is that the finding is real.

- `high`: confirmed in the code, with a traced path and supporting evidence.
- `medium`: several indicators hold, but a critical detail is unconfirmed.
- `low`: plausible, but essential evidence is missing or the path does not
  match.

Reachability is how untrusted input reaches the sink. Record a finding at any
level. Authentication does not lower it: it sets PR.

- `reachable`: under normal operation.
- `conditional`: only if one barrier fails, such as one degraded state (memory
  exhausted, a full disk) or one bypassed defence-in-depth control. Choose it
  when the code does not settle the question. Do not choose it just because a
  barrier rests on an assumption.
- `unreachable`: no viable path, the system must already be compromised by
  another weakness, or several independent controls must fail together.

## CVSS 4.0

For a confirmed finding, give the eleven base metrics in canonical order. Leave
numeric calculation to the exporter. For an open or disputed finding, use
`pending` for the vector, confidence and reachability. Never invent a metric to
satisfy a template.

- An attack that needs no account is `PR:N`. Where the attack needs an account,
  PR is `N` only when open self-registration, with no approval, payment or
  invitation, gives it as part of the attack. Authentication never raises AC.
- AC is `H` only when the attack must evade an exploit mitigation or first
  obtain a target-specific secret that reconnaissance cannot reveal.
- A required non-default configuration does not set AT: score as if it were set,
  and state it under `### Detail`.
- There is no Scope metric. A data store or service only this application uses
  is part of the vulnerable system (VC, VI, VA), even when it looks external
  because its schema is not in the code under review.
- A deployment's own control (a WAF, a firewall rule, a proxy rate limit) stays
  out of the vector. Name it under `### Detail`.
- Score a chain at its end state.

## Findings layout

Use Markdown by default. Number findings from 1. Use `Kind: fail` for confirmed
findings, including proposals for suppression. Keep the scoring fields separate
so they can be removed for independent review. The orchestrator adds the rule,
suppression, review history and decision. Omit agent identities. Redact secrets,
identifiers and sensitive data in all excerpts.

```markdown
## Finding 1: A restricted setting is visible in diagnostic output

- Kind: fail
- Path: src/diagnostics.py:14
- CWE: CWE-532
- Confidence: high
- Reachability: reachable
- CVSS: CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N
- Assumptions: none

### Detail

Affected party, relevant boundary, observed behaviour and impact.

### Evidence

Minimal redacted observation and file and line references.

### Flow

Relevant locations in order, with a short description of each.

### Related locations

Other relevant file and line references, or none.

### Proof of concept

Static evidence demonstrating the behaviour. State the prerequisites and
expected observation. Do not execute code, include payloads or claim a test ran.
```

### Open and disputed items

Use `Kind: open` when a decision depends on a missing fact. Use `Kind: review`
when the evidence is too thin or divided. Keep the path, CWEs, observations and
known parts of the flow. Write `pending` for confidence, reachability and CVSS.
State the assumption or disagreement and add `### What would settle it` with the
specific setting, document or check needed. Omit reproduction steps and proof of
concept. Label any retained illustrative observation **unverified**. Never carry
a tentative rating into the final report.

For example, an open item might cite a template call at `src/view.py:14`. The
deployment configuration is unavailable. The missing fact is whether automatic
escaping applies to this template. A maintainer can settle it with the effective
setting for that deployment.

Write in plain en-GB. Name the observed impact or uncertainty in the title.
`Path` is relative to the review root, with a one-based line number. Use the
most specific supported CWE within the assigned scope.
