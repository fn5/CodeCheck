import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../skills/codecheck/scripts/scope.mjs", import.meta.url),
);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "codecheck-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  Object.assign(env, {
    HOME: dir,
    XDG_CONFIG_HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    LC_ALL: "C",
  });
  const opts = { cwd: dir, env, encoding: "utf8", stdio: "pipe" };
  const git = (...args) => execFileSync("git", args, opts).trim();
  const write = (name, text = "fixture\n") =>
    writeFileSync(join(dir, name), text);
  const commit = (name) => {
    write(name);
    git("add", "--", name);
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  const from = (cwd, ...args) =>
    JSON.parse(
      execFileSync(process.execPath, [script, ...args], { ...opts, cwd }),
    );
  const scope = (...args) => from(dir, ...args);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "user.name", "Fixture");
  const root = commit("common.txt");
  return { dir, git, write, commit, root, from, scope };
}
const paths = (result) => result.changes.map((entry) => entry.path);

test("a commit on main is compared to its parent, including the first commit", (t) => {
  const { scope, root, commit, git } = fixture(t);
  const tip = commit("last.txt");
  assert.deepEqual(paths(scope("commit", root)), ["common.txt"]);
  assert.equal(scope("commit", root).parent, null);
  assert.equal(scope("commit", tip).base, root);
  assert.deepEqual(paths(scope("commit", "main")), ["last.txt"]);
  assert.equal(scope("range", tip, tip).count, 0);
  assert.equal(git("status", "--porcelain"), "");
});

test("a PR uses its own target and a commit includes only that commit, even off checkout", (t) => {
  const { dir, git, commit, scope, write, root } = fixture(t);
  git("switch", "-qc", "release");
  const release = commit("release.txt");
  git("switch", "-qc", "topic");
  commit("first.txt");
  const head = commit("second.txt");
  git("switch", "-q", "release");
  const target = commit("other.txt");
  git("switch", "-q", "topic");
  const clean = scope("pr", target, head);
  assert.equal(clean.base, release);
  assert.equal(clean.target, target);
  assert.deepEqual(paths(clean), ["first.txt", "second.txt"]);
  assert.deepEqual(paths(scope("commit", head)), ["second.txt"]);
  assert.equal(scope("branch", "main", "topic").base, root);
  assert.deepEqual(paths(scope("range", target, head)), [
    "first.txt",
    "other.txt",
    "second.txt",
  ]);
  git("switch", "-q", "main");
  assert.deepEqual(scope("pr", "release", "topic"), clean);
  git("switch", "-q", "topic");
  write("local.txt");
  git("add", "local.txt");
  unlinkSync(join(dir, "second.txt"));
  write("notes.txt");
  const before = git("status", "--porcelain");
  assert.deepEqual(scope("pr", target, head), clean);
  const local = scope("local");
  assert.deepEqual(paths(local), ["local.txt", "second.txt"]);
  assert.deepEqual(
    local.changes.map((c) => c.status),
    ["A", "D"],
  );
  assert.deepEqual(local.untracked, ["notes.txt"]);
  assert.equal(local.count, 3);
  assert.deepEqual(paths(scope("staged")), ["local.txt"]);
  assert.deepEqual(scope("staged").untracked, []);
  assert.equal(git("status", "--porcelain"), before);
});

test("local and index drift detect content changes at the same paths", (t) => {
  const { git, scope, write } = fixture(t);
  write("common.txt", "one");
  git("add", "common.txt");
  write("extra.txt");
  const staged = scope("staged");
  const first = scope("local");
  write("common.txt", "two");
  const second = scope("local");
  assert.notEqual(first.token, second.token);
  assert.deepEqual(scope("staged"), staged);
  write("extra.txt", "different");
  assert.notEqual(scope("local").token, second.token);
  git("add", "common.txt");
  assert.notEqual(scope("staged").token, staged.token);
});

test("only paths inside the review directory count, preserving whitespace and symlink metadata", (t) => {
  const { dir, git, write, from } = fixture(t);
  const sub = join(dir, "src");
  mkdirSync(sub);
  write(".gitignore", "*.ignore\n");
  write("src/a\tb\nc");
  git("add", ".");
  git("commit", "-qm", "scope");
  const pinned = from(sub, "commit", "HEAD");
  assert.equal(pinned.prefix, "src/");
  assert.deepEqual(paths(pinned), ["a\tb\nc"]);
  write("src/file.ignore");
  write("outside");
  write("src/ two words ");
  symlinkSync("../outside", join(sub, "link"));
  const local = from(sub, "local");
  assert.deepEqual(local.untracked, [" two words ", "link"]);
  write("outside", "unrelated");
  assert.deepEqual(from(sub, "local"), local);
});

test("merge commits require a valid parent and shallow history is never a root", (t) => {
  const { dir, git, commit, scope, from } = fixture(t);
  git("switch", "-qc", "topic");
  commit("topic.txt");
  git("switch", "-q", "main");
  commit("main.txt");
  git("merge", "--no-ff", "-qm", "merge", "topic");
  assert.throws(() => scope("commit", "HEAD"), /requires --parent/);
  assert.throws(
    () => scope("commit", "HEAD", "--parent", "3"),
    /Invalid parent/,
  );
  assert.deepEqual(paths(scope("commit", "HEAD", "--parent", "1")), [
    "topic.txt",
  ]);
  assert.deepEqual(paths(scope("commit", "HEAD", "--parent", "2")), [
    "main.txt",
  ]);
  const shallow = join(dir, "shallow");
  git("clone", "-q", "--depth=1", "file://" + dir, shallow);
  assert.throws(
    () => from(shallow, "commit", "HEAD", "--parent", "1"),
    /Unresolved scope/,
  );
});

test("unknown revisions, ambiguous arguments and unsafe local comparisons fail closed", (t) => {
  const { git, scope, write } = fixture(t);
  assert.throws(() => scope("pr", "missing", "HEAD"), /Unresolved scope/);
  assert.throws(() => scope("commit", "--help"), /Expected a commit/);
  assert.throws(() => scope("branch", "HEAD"), /node scope.mjs/);
  git("update-index", "--assume-unchanged", "common.txt");
  assert.throws(() => scope("local"), /assume-unchanged/);
  git("update-index", "--no-assume-unchanged", "common.txt");
  write(".gitattributes", "*.txt filter=custom\n");
  assert.throws(() => scope("local"), /content filters/);
  assert.equal(scope("commit", "HEAD").count, 1);
});

test("a tag and branch with the same name cannot silently select the wrong revision", (t) => {
  const { git, commit, root, scope } = fixture(t);
  git("tag", "release", root);
  const tip = commit("next.txt");
  git("branch", "release", tip);
  git("config", "core.warnAmbiguousRefs", "false");
  assert.throws(() => scope("commit", "release"), /ambiguous/);
  assert.equal(scope("commit", "refs/heads/release").head, tip);
  assert.equal(scope("commit", "refs/tags/release").head, root);
});

test("unresolved conflicts block local and staged modes but leave committed reads available", (t) => {
  const { git, write, scope, root } = fixture(t);
  git("switch", "-qc", "other");
  write("common.txt", "other\n");
  git("commit", "-qam", "other");
  git("switch", "-q", "main");
  write("common.txt", "main\n");
  git("commit", "-qam", "main");
  assert.throws(() => git("merge", "other"));
  assert.throws(() => scope("staged"), /Unresolved index/);
  assert.throws(() => scope("local"), /Unresolved index/);
  assert.equal(scope("commit", "HEAD").base, root);
});
