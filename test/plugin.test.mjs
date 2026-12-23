import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const read = (file) => readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const readme = read("README.md");

test("fork notice renders as a GitHub alert and credits upstream", () => {
  const banner = readme.split("\n\n")[1];
  assert.match(banner, /^> \[!IMPORTANT\]\n/);
  assert.match(banner, /fn5\/CodeCheck.*independent fork/);
  assert.match(banner, /github.com\/Commonwealth-Bank-of-Australia\/CodeCheck/);
  assert.match(read("LICENSE.txt"), /Commonwealth Bank of Australia/);
});

test("both marketplaces install the same plugin, release and icon", () => {
  const claude = json(".claude-plugin/plugin.json");
  const codex = json(".codex-plugin/plugin.json");
  const a = json(".claude-plugin/marketplace.json");
  const b = json(".agents/plugins/marketplace.json");
  assert.equal(a.name, "fn5-codecheck");
  assert.equal(a.name, b.name);
  assert.equal(a.plugins[0].source, "./");
  assert.deepEqual(b.plugins[0].source, { source: "local", path: "./" });
  for (const item of [a.plugins[0], b.plugins[0], claude, codex]) {
    assert.equal(item.name, "codecheck");
  }
  assert.equal(claude.version, codex.version);
  assert.match(claude.version, /^\d+\.\d+\.\d+$/);
  assert.equal(codex.skills, "./skills/");
  assert.equal(claude.icon, codex.interface.logo);
  const png = readFileSync(claude.icon);
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  assert.equal(png.readUInt32BE(16), png.readUInt32BE(20));
  assert.ok(
    png.readUInt32BE(16) >= 512 &&
      png.readUInt32BE(16) <= 2048 &&
      png.length < 2 * 1024 * 1024,
  );
  assert.deepEqual(json(".mcp.json"), { mcpServers: {} });
  for (const command of ["claude plugin install", "codex plugin add"]) {
    assert.ok(readme.includes(command + " " + claude.name + "@" + a.name));
  }
});

test("skills have valid metadata and every role has a linked, self-contained brief", () => {
  const orchestrator = read("skills/codecheck/SKILL.md");
  for (const name of ["codecheck", "finding-authoring"]) {
    const body = read("skills/" + name + "/SKILL.md");
    const frontMatter = parse(body.match(/^---\n([\s\S]*?)\n---\n/)[1]);
    assert.equal(frontMatter.name, name);
    assert.equal(typeof frontMatter.description, "string");
    assert.ok(frontMatter.description.trim().length > 0);
  }
  const dir = "skills/codecheck/references/agents";
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    assert.ok(orchestrator.includes(file.slice(0, -3)), file);
    const role = read(join(dir, file));
    for (const heading of [
      "## Your brief",
      "## Method",
      "## Your answer",
      "## Examined",
    ]) {
      assert.ok(role.includes(heading), file + " missing " + heading);
    }
  }
  for (const match of orchestrator.matchAll(
    /\x60([a-z-]+(?:-hunter|-reviewer|-scope))\x60/g,
  )) {
    assert.ok(existsSync(join(dir, match[1] + ".md")), match[1]);
  }
});

test("local documentation links and README anchors resolve", () => {
  const files = [
    "README.md",
    "SECURITY.md",
    "docs/verification.md",
    ...readdirSync("skills", { recursive: true })
      .filter((f) => f.endsWith(".md"))
      .map((f) => join("skills", f)),
  ];
  const headings = new Set(
    [...readme.matchAll(/^#+ (.+)$/gm)].map((m) =>
      m[1]
        .toLowerCase()
        .replace(/[^\w -]/g, "")
        .replaceAll(" ", "-"),
    ),
  );
  for (const file of files) {
    for (const [, href] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (href.startsWith("#")) {
        if (file === "README.md") assert.ok(headings.has(href.slice(1)), href);
      } else if (!href.includes("://")) {
        assert.ok(
          existsSync(join(dirname(file), href.split("#")[0])),
          file + " -> " + href,
        );
      }
    }
  }
});
