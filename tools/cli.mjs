import { readFileSync } from "node:fs";
import { check, sarif } from "./report.mjs";

try {
  const [command, file, ...extra] = process.argv.slice(2);
  if (!["check", "sarif"].includes(command) || !file || extra.length) {
    throw new Error("Usage: node tools/cli.mjs check|sarif <record.json|->");
  }
  const record = JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
  const output = command === "check" ? check(record) : sarif(record);
  console.log(JSON.stringify(output, null, 2));
  if (command === "check" && output.status !== "complete") process.exitCode = 2;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
