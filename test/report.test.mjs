import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { check, sarif } from "../tools/report.mjs";

const example = JSON.parse(
  readFileSync(
    new URL("../skills/codecheck/references/example-run.json", import.meta.url),
  ),
);
const record = () => structuredClone(example);
const vector =
  "CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N";

function confirmed() {
  const r = record();
  const f = r.findings[0];
  delete f.unknown;
  delete f.resolve;
  Object.assign(f, {
    kind: "fail",
    title: "Synthetic confirmed item",
    decision: "Verified in a test fixture",
    confidence: "high",
    reachability: "reachable",
    cvss: vector,
  });
  r.answers[2].verdicts.F1 = "confirms";
  return r;
}

function noFindings() {
  const r = record();
  r.plan.pop();
  r.answers.pop();
  r.findings = [];
  return r;
}

function addTask(r, task, answer = {}) {
  r.plan.push({ target: "view.py", ...task });
  r.answers.push({ ...r.answers[0], id: task.id, ...answer });
}

function incomplete(r, reason) {
  const summary = check(r);
  assert.equal(summary.status, "partial");
  assert.match(summary.gaps.join(" "), reason);
  assert.throws(() => sarif(r), /Cannot export partial/);
}

test("zero findings require a complete, reconciled plan", () => {
  const r = noFindings();
  assert.deepEqual(check(r), { status: "complete", gaps: [] });
  assert.deepEqual(sarif(r).runs[0].results, []);
  addTask(r, { id: "H2", role: "family", cwes: ["CWE-79"] });
  r.answers.pop();
  incomplete(r, /H2 missing answer/);
});

test("declines, timeouts, truncation, omissions and empty coverage cannot pass", () => {
  for (const state of [
    "declined",
    "timeout",
    "truncated",
    "failed",
    "partial",
  ]) {
    const r = noFindings();
    r.answers[1].state = state;
    incomplete(r, new RegExp(state));
  }
  const r = noFindings();
  r.answers[1].examined = [];
  incomplete(r, /no coverage/);
  r.answers[0].omissions.push("unread file");
  incomplete(r, /S1 omissions/);
  delete r.answers[1].examined;
  assert.throws(() => check(r), /examined/);
});

test("explicit partial, blocked and empty states never produce SARIF", () => {
  for (const status of ["partial", "blocked", "empty"]) {
    const r = { ...record(), status, plan: [], answers: [], findings: [] };
    assert.equal(check(r).status, status);
    assert.throws(() => sarif(r), /Cannot export/);
  }
});

test("restricted assignments, follow-ups and findings stay within the named IDs", () => {
  const r = record();
  r.scope.only.push("CWE-89");
  incomplete(r, /Missing assignment for CWE-89/);
  addTask(r, { id: "H2", role: "family", cwes: ["CWE-89"] });
  assert.equal(check(r).status, "complete");
  r.findings[0].cwes.push("CWE-22");
  assert.throws(() => check(r), /outside restricted scope/);
  r.findings[0].cwes.pop();
  r.plan.at(-1).cwes = ["CWE-22"];
  assert.throws(() => check(r), /outside restricted scope/);
  r.plan.pop();
  r.answers.pop();
  addTask(r, { id: "H3", role: "open" });
  assert.throws(() => check(r), /General pass in restricted scope/);
});

test("priority alone keeps the three general passes and the requested class", () => {
  const r = noFindings();
  r.scope.only = [];
  r.scope.priorities = ["CWE-79"];
  incomplete(r, /Missing general pass/);
  for (const role of ["open", "design", "malicious"])
    addTask(r, { id: role, role });
  assert.equal(check(r).status, "complete");
  r.scope.priorities.push("CWE-89");
  incomplete(r, /Missing assignment for CWE-89/);
});

test("missing reviewers, verdicts and unknown IDs are not deliberate skips", () => {
  const r = record();
  r.answers[2].verdicts = {};
  incomplete(r, /missing verdict/);
  r.answers.pop();
  incomplete(r, /missing answer/);
  r.plan.pop();
  incomplete(r, /missing independent review/);
  r.answers.push(r.answers[0]);
  assert.throws(() => check(r), /Duplicate answer/);
  r.answers.pop();
  r.answers.push({ ...r.answers[0], id: "stray" });
  assert.throws(() => check(r), /Unplanned answer/);
});

test("open and disputed cases retain the unknown and resolution without metrics", () => {
  for (const kind of ["open", "review"]) {
    const r = record();
    const f = r.findings[0];
    f.kind = kind;
    const result = sarif(r).runs[0].results[0];
    assert.equal(result.kind, kind);
    assert.equal(result.level, "none");
    assert.equal(result.properties.unknown, f.unknown);
    assert.equal(result.properties.resolve, f.resolve);
    assert.equal(result.properties.cvssBaseScore, undefined);
    f.cvss = vector;
    assert.throws(() => check(r), /only confirmed/);
    delete f.cvss;
    delete f.resolve;
    assert.throws(() => check(r), /how to resolve/);
  }
});

test("review history survives split decisions, deliberate skips and discards", () => {
  const r = confirmed();
  addTask(
    r,
    { id: "R2", role: "review", findings: ["F1"] },
    { verdicts: { F1: "refutes" } },
  );
  const [result] = sarif(r).runs[0].results;
  assert.deepEqual(result.properties.independentReview, {
    confirms: 1,
    refutes: 1,
    open: 0,
  });
  assert.equal(result.properties.decision, r.findings[0].decision);
  r.findings[0].reviewSkipped = "Minor, fully evidenced";
  assert.throws(() => check(r), /review was assigned/);
  r.plan.splice(2);
  r.answers.splice(2);
  assert.equal(
    sarif(r).runs[0].results[0].properties.independentReview.skipped,
    r.findings[0].reviewSkipped,
  );
  const discard = record();
  const f = discard.findings[0];
  f.kind = "discarded";
  delete f.unknown;
  delete f.resolve;
  discard.answers[2].verdicts.F1 = "refutes";
  const run = sarif(discard).runs[0];
  assert.deepEqual(run.results, []);
  assert.deepEqual(run.properties.discarded, [f]);
});

test("confirmed results preserve external proposals and compute CVSS-B from the vector", () => {
  const r = confirmed();
  const f = r.findings[0];
  f.suppression = "used in tests";
  f.path = "test folder/foo#1%.py";
  r.answers[2].examined[0].path = f.path;
  const [result] = sarif(r).runs[0].results;
  assert.equal(result.kind, "fail");
  assert.deepEqual(result.suppressions, [
    { kind: "external", status: "underReview", justification: f.suppression },
  ]);
  assert.match(result.message.text, /under review/);
  assert.equal(result.properties.cvss, vector);
  assert.equal(result.properties.cvssBaseScore, 4.8);
  assert.equal(
    result.locations[0].physicalLocation.artifactLocation.uri,
    "src/test%20folder/foo%231%25.py",
  );
  assert.equal(result.locations[0].physicalLocation.region.startLine, 14);
  f.cvss = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H";
  assert.equal(sarif(r).runs[0].results[0].properties.cvssBaseScore, 10);
  f.cvss = vector + "/E:U";
  assert.throws(() => check(r), /cvss/);
  f.cvss = vector;
  f.suppression = "accepted";
  assert.throws(() => check(r), /suppression/);
});

test("reject invalid paths, lines, extra fields and conflicting identifiers", () => {
  for (const path of [
    "../root",
    "a/../b",
    "/abs",
    "file:///home",
    "a\\b",
    "C:/bad",
    "a//b",
  ]) {
    const r = record();
    r.findings[0].path = path;
    assert.throws(() => sarif(r), /relative path/);
  }
  const r = record();
  r.findings[0].line = 0;
  assert.throws(() => check(r), /line/);
  r.findings[0].line = 1;
  r.plan.push(r.plan[0]);
  assert.throws(() => check(r), /Duplicate assignment/);
  r.plan.pop();
  r.findings.push(r.findings[0]);
  assert.throws(() => check(r), /Duplicate finding/);
  r.extra = true;
  assert.throws(() => check(r), /additional properties/);
});

test("CLI reads stdin and distinguishes invalid, incomplete and complete input", () => {
  const run = (command, input) =>
    spawnSync(process.execPath, ["tools/cli.mjs", command, "-"], {
      encoding: "utf8",
      input,
    });
  assert.equal(run("check", "").status, 1);
  assert.equal(run("check", JSON.stringify(noFindings())).status, 0);
  const partial = JSON.stringify({ ...record(), status: "partial" });
  assert.equal(run("check", partial).status, 2);
  const refusal = run("sarif", partial);
  assert.equal(refusal.status, 1);
  assert.equal(refusal.stdout, "");
  assert.equal(
    JSON.parse(run("sarif", JSON.stringify(confirmed())).stdout).version,
    "2.1.0",
  );
});

if (process.env.SARIF_SCHEMA) {
  test("SARIF 2.1.0 schema accepts all exported kinds and requires the suppression kind", () => {
    const schema = JSON.parse(readFileSync(process.env.SARIF_SCHEMA, "utf8"));
    const valid = addFormats(new Ajv({ strict: false })).compile(schema);
    const proposal = confirmed();
    proposal.findings[0].suppression = "used in tests";
    const review = record();
    review.findings[0].kind = "review";
    for (const r of [noFindings(), record(), review, confirmed(), proposal]) {
      assert.ok(valid(sarif(r)), JSON.stringify(valid.errors));
    }
    const invalid = sarif(proposal);
    delete invalid.runs[0].results[0].suppressions[0].kind;
    assert.equal(valid(invalid), false);
    assert.equal(valid.errors[0].params.missingProperty, "kind");
  });
}

test("coverage belongs to the specific assignment, path and line range", () => {
  const r = record();
  const file = r.answers[1].examined[0];
  file.extent = "lines 1-20";
  incomplete(r, /H1 missing whole file/);
  file.extent = "whole";
  const review = r.answers[2].examined[0];
  review.extent = "search";
  incomplete(r, /R1 no coverage/);
  review.extent = "lines 1-13";
  incomplete(r, /R1 missing cited line for F1/);
  review.extent = "lines 14-15";
  assert.equal(check(r).status, "complete");
  review.extent = "lines 15-14";
  assert.throws(() => check(r), /invalid line range/);
});
