import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { CVSS } from "@turingpointde/cvss.js";

const schema = new URL(
  "../skills/codecheck/references/run-record.schema.json",
  import.meta.url,
);
const validate = new Ajv({ ownProperties: true }).compile(
  JSON.parse(readFileSync(schema, "utf8")),
);
const general = ["open", "design", "malicious"];

function index(rows, label) {
  const byId = new Map();
  for (const row of rows) {
    if (byId.has(row.id)) throw new Error("Duplicate " + label + " " + row.id);
    byId.set(row.id, row);
  }
  return byId;
}

function uri(path) {
  const parts = path.split("/");
  if (
    /[\x00-\x1f\\:]/.test(path) ||
    parts.some((p) => !p || p === "." || p === "..")
  ) {
    throw new Error(
      "Expected a relative path without traversal or drive prefix",
    );
  }
  return parts.map(encodeURIComponent).join("/");
}

function checkFinding(f) {
  uri(f.path);
  const scored = ["confidence", "reachability", "cvss"];
  if (f.kind === "fail") {
    if (!scored.every((k) => f[k]))
      throw new Error(f.id + " needs confirmed metrics");
  } else if ([...scored, "suppression", "reviewSkipped"].some((k) => k in f)) {
    throw new Error(
      f.id +
        " only confirmed items may have metrics, suppression or skipped review",
    );
  }
  if (["open", "review"].includes(f.kind)) {
    if (!f.unknown || !f.resolve)
      throw new Error(f.id + " needs an unknown and how to resolve it");
  } else if (f.unknown || f.resolve) {
    throw new Error(f.id + " has unresolved evidence");
  }
}

function coverage(task, answer, gaps) {
  const reads = new Map();
  for (const { path, extent } of answer?.examined ?? []) {
    uri(path);
    if (extent === "search") continue;
    if (!reads.has(path)) reads.set(path, []);
    if (extent === "whole") reads.get(path).push([1, Infinity]);
    else {
      const [start, end] = extent.slice(6).split("-").map(Number);
      if (start > end || !Number.isSafeInteger(end))
        throw new Error(task.id + " invalid line range");
      reads.get(path).push([start, end]);
    }
  }
  if (answer && !reads.size) gaps.push(task.id + " no coverage");
  for (const path of task.requiredPaths ?? []) {
    uri(path);
    if (!reads.get(path)?.some(([, end]) => end === Infinity)) {
      gaps.push(task.id + " missing whole file: " + path);
    }
  }
  return reads;
}

// Reconcile a declared plan against actual replies. A missing row cannot count as a pass.
export function check(record) {
  if (!validate(record)) {
    const { instancePath, message, params } = validate.errors[0];
    throw new Error(
      (instancePath || "/") + " " + message + " " + JSON.stringify(params),
    );
  }
  const { scope, plan, findings, status } = record;
  if (scope.root !== ".") uri(scope.root);
  const tasks = index(plan, "assignment");
  const answers = index(record.answers, "answer");
  const byFinding = index(findings, "finding");
  const gaps = [];
  if (status === "empty") {
    if (plan.length || answers.size || findings.length)
      throw new Error("Empty comparison with review work");
    return { status, gaps };
  }
  const allowed = new Set(scope.only);
  function checkLimits(ids) {
    for (const id of ids) {
      if (allowed.size && !allowed.has(id))
        throw new Error(id + " outside restricted scope");
    }
  }
  checkLimits(scope.priorities ?? []);
  const roles = new Set(plan.map((p) => p.role));
  if (!roles.has("scope")) gaps.push("Missing scope pass");
  for (const role of general) {
    if (allowed.size && roles.has(role))
      throw new Error("General pass in restricted scope");
    if (!allowed.size && !roles.has(role))
      gaps.push("Missing general pass: " + role);
  }
  const assigned = new Set();
  const reviewed = new Set();
  for (const id of answers.keys()) {
    if (!tasks.has(id)) throw new Error("Unplanned answer " + id);
  }
  for (const p of plan) {
    if (p.role === "family") {
      if (!p.cwes?.length) throw new Error(p.id + " needs assigned CWEs");
      checkLimits(p.cwes);
      p.cwes.forEach((id) => assigned.add(id));
    } else if (p.cwes) throw new Error(p.id + " unexpected CWEs");
    const a = answers.get(p.id);
    const reads = coverage(p, a, gaps);
    if (!a) gaps.push(p.id + " missing answer");
    else {
      if (a.state !== "complete") gaps.push(p.id + " " + a.state);
      if (a.omissions.length) gaps.push(p.id + " omissions");
    }
    if (p.role !== "review") {
      if (p.findings || a?.verdicts)
        throw new Error(p.id + " unexpected review fields");
      continue;
    }
    if (!p.findings) throw new Error(p.id + " needs assigned findings");
    const verdicts = a?.verdicts ?? {};
    for (const id of Object.keys(verdicts)) {
      if (!p.findings.includes(id))
        throw new Error(p.id + " unassigned verdict " + id);
    }
    for (const id of p.findings) {
      if (!byFinding.has(id)) throw new Error(p.id + " unknown finding " + id);
      const { path, line } = byFinding.get(id);
      if (
        !reads.get(path)?.some(([start, end]) => start <= line && line <= end)
      ) {
        gaps.push(p.id + " missing cited line for " + id);
      }
      reviewed.add(id);
      if (!Object.hasOwn(verdicts, id))
        gaps.push(p.id + " missing verdict for " + id);
    }
  }
  for (const id of new Set([...scope.only, ...(scope.priorities ?? [])])) {
    if (!assigned.has(id)) gaps.push("Missing assignment for " + id);
  }
  for (const f of findings) {
    checkLimits(f.cwes);
    checkFinding(f);
    if (reviewed.has(f.id) && f.reviewSkipped)
      throw new Error(f.id + " review was assigned");
    if (!reviewed.has(f.id) && !f.reviewSkipped)
      gaps.push(f.id + " missing independent review");
  }
  return {
    status: status === "complete" && gaps.length ? "partial" : status,
    gaps,
  };
}

function result(f, root, votes) {
  const { id, ruleId, kind, title, path, line, suppression, ...details } = f;
  const independentReview = f.reviewSkipped
    ? { skipped: f.reviewSkipped }
    : {
        confirms: votes.filter((v) => v === "confirms").length,
        refutes: votes.filter((v) => v === "refutes").length,
        open: votes.filter((v) => v === "open").length,
      };
  const message = [title, details.evidence, details.decision];
  if (details.unknown) message.push(details.unknown, details.resolve);
  if (suppression)
    message.push("Proposed suppression (under review): " + suppression);
  if (details.cvss) {
    details.cvssBaseScore = CVSS(details.cvss).getScore();
    if (!Number.isFinite(details.cvssBaseScore))
      throw new Error(id + " invalid CVSS score");
  }
  const file = root === "." ? path : root + "/" + path;
  return {
    ruleId,
    kind,
    level: kind === "fail" ? "warning" : "none",
    message: {
      text: message.join("\n").replaceAll("{", "{{").replaceAll("}", "}}"),
    },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: uri(file) },
          region: { startLine: line },
        },
      },
    ],
    properties: { id, independentReview, ...details },
    ...(suppression && {
      suppressions: [
        { kind: "external", status: "underReview", justification: suppression },
      ],
    }),
  };
}

export function sarif(record) {
  const { status, gaps } = check(record);
  if (status !== "complete")
    throw new Error("Cannot export " + status + " run. " + gaps.join(", "));
  const { scope, plan, answers, limitations, findings } = record;
  const discarded = findings.filter((f) => f.kind === "discarded");
  const votes = new Map(findings.map((f) => [f.id, []]));
  for (const answer of answers) {
    for (const [id, vote] of Object.entries(answer.verdicts ?? {})) {
      votes.get(id).push(vote);
    }
  }
  const results = findings
    .filter((f) => f.kind !== "discarded")
    .map((f) => result(f, scope.root, votes.get(f.id)));
  const rules = Array.from(new Set(results.map((r) => r.ruleId)), (id) => ({
    id,
  }));
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: { driver: { name: "CodeCheck (fn5 fork)", rules } },
        properties: { status, scope, plan, answers, limitations, discarded },
        results,
      },
    ],
  };
}
