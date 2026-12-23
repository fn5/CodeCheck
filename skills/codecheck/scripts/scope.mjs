// Run from the review directory. Only emit metadata, never source text.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";

const usage = [
  "node scope.mjs commit REV [--parent N]",
  "node scope.mjs branch TARGET HEAD",
  "node scope.mjs pr TARGET HEAD",
  "node scope.mjs range BASE HEAD",
  "node scope.mjs local | staged",
].join("\n");

const env = {
  ...process.env,
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_NO_LAZY_FETCH: "1",
  GIT_ALLOW_PROTOCOL: "",
  GIT_TERMINAL_PROMPT: "0",
  LC_ALL: "C",
};

function git(...args) {
  return gitWithInput("", ...args);
}

function gitWithInput(input, ...args) {
  const result = spawnSync(
    "git",
    [
      "--no-pager",
      "--literal-pathspecs",
      "-c",
      "core.warnAmbiguousRefs=true",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.untrackedCache=false",
      ...args,
    ],
    { env, input, maxBuffer: 64 * 1024 * 1024, stdio: "pipe" },
  );
  if (result.error) throw result.error;
  // Git may pick a tag over a same-named branch and still exit successfully.
  const diagnostic = result.stderr.toString().trim();
  if (result.status !== 0 || diagnostic) {
    throw new Error(diagnostic || "Git could not resolve " + args[0]);
  }
  // Reject undecodable paths instead of returning two different names as one.
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    result.stdout,
  );
}

function commit(ref) {
  if (!ref || ref.startsWith("-"))
    throw new Error("Expected a commit reference");
  return git(
    "rev-parse",
    "--verify",
    "--end-of-options",
    ref + "^{commit}",
  ).trim();
}

// A local diff can invoke clean filters or silently skip index entries.
function checkWorktree() {
  const entries = names(git("ls-files", "-v", "-z", "--", "."));
  if (entries.some((entry) => /^[Sa-z]/.test(entry))) {
    throw new Error("Cannot verify skip-worktree or assume-unchanged entries");
  }
  const paths = entries.map((entry) => entry.slice(2) + "\0").join("");
  const attrs = names(
    gitWithInput(paths, "check-attr", "-z", "--stdin", "filter"),
  );
  for (let i = 2; i < attrs.length; i += 3) {
    if (!["unspecified", "unset", "set"].includes(attrs[i])) {
      throw new Error(
        "Use a clean snapshot for paths with Git content filters",
      );
    }
  }
}

function endpoints(mode, args) {
  if (
    mode === "commit" &&
    (args.length === 1 || (args.length === 3 && args[1] === "--parent"))
  ) {
    const head = commit(args[0]);
    // Read the actual commit header. rev-list hides parents at shallow boundaries.
    const header = git("cat-file", "commit", head).split("\n\n", 1)[0];
    const parents = Array.from(
      header.matchAll(/^parent ([0-9a-f]+)$/gm),
      (m) => m[1],
    );
    if (parents.length > 1 && !args[2])
      throw new Error("Merge commit requires --parent N");
    if (!parents.length && args.length === 1) {
      return {
        base: git("hash-object", "-t", "tree", "--stdin").trim(),
        head,
        parent: null,
      };
    }
    const parent = Number(args[2] ?? 1);
    if (
      String(parent) !== (args[2] ?? "1") ||
      !Number.isInteger(parent) ||
      !parents[parent - 1]
    )
      throw new Error("Invalid parent number");
    return { base: commit(parents[parent - 1]), head, parent };
  }
  if (["pr", "branch", "range"].includes(mode) && args.length === 2) {
    const target = commit(args[0]);
    const head = commit(args[1]);
    if (mode === "range") return { base: target, head };
    const bases = git("merge-base", "--all", target, head).trim().split("\n");
    if (bases.length !== 1 || !bases[0])
      throw new Error("Need a unique merge base");
    return { base: bases[0], head, target };
  }
  if (["local", "staged"].includes(mode) && !args.length) {
    if (git("ls-files", "-u", "-z", "--", "."))
      throw new Error("Unresolved index entries");
    if (mode === "local") checkWorktree();
    return {
      base: commit("HEAD"),
      head: mode === "local" ? "worktree" : "index",
    };
  }
  throw new Error(usage);
}

function names(output) {
  return output ? output.slice(0, -1).split("\0") : [];
}

// Include contents, not just the list of paths. Never dereference a link.
async function worktreeToken(raw, changes, untracked) {
  const hash = createHash("sha256").update(raw);
  const paths = changes.filter((c) => c.status !== "D").map((c) => c.path);
  for (const path of paths.concat(untracked)) {
    let dir = ".";
    for (const part of path.split("/").slice(0, -1)) {
      dir = join(dir, part);
      if (!lstatSync(dir).isDirectory())
        throw new Error("Unexpected path component");
    }
    const stat = lstatSync(path);
    const content = createHash("sha256");
    if (stat.isSymbolicLink()) {
      content.update(readlinkSync(path, "buffer"));
    } else if (stat.isFile()) {
      for await (const chunk of createReadStream(path)) content.update(chunk);
    } else {
      throw new Error(
        "Unsupported local entry (nested repository or special file)",
      );
    }
    hash.update(JSON.stringify([path, stat.mode, content.digest("hex")]));
  }
  return hash.digest("hex");
}

async function scope([mode, ...args]) {
  const prefix = git("rev-parse", "--show-prefix").replace(/\n$/, "");
  const revisions = endpoints(mode, args);
  const { base, head } = revisions;
  const local = mode === "local";
  const staged = mode === "staged";
  const compare = local ? [base] : staged ? ["--cached", base] : [base, head];
  const raw = git(
    "diff",
    "--raw",
    "-z",
    "--no-abbrev",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--ignore-submodules=none",
    "--relative",
    ...compare,
    "--",
    ".",
  );
  const fields = names(raw);
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) {
    const [before, after, , , status] = fields[i].split(" ");
    if (!fields[i + 1] || !/^[ADMT]$/.test(status))
      throw new Error("Unexpected Git diff entry");
    changes.push({
      status,
      path: fields[i + 1],
      before: before.slice(1),
      after,
    });
  }
  const untracked = local
    ? names(git("ls-files", "--others", "--exclude-standard", "-z", "--", "."))
    : [];
  const count = new Set([...changes.map((c) => c.path), ...untracked]).size;
  const token = local
    ? await worktreeToken(raw, changes, untracked)
    : staged
      ? createHash("sha256").update(raw).digest("hex")
      : undefined;
  return { mode, prefix, ...revisions, count, changes, untracked, token };
}

try {
  const args = process.argv.slice(2);
  console.log(
    args[0] === "--help" ? usage : JSON.stringify(await scope(args), null, 2),
  );
} catch (error) {
  console.error("Unresolved scope:", error.message);
  process.exitCode = 1;
}
