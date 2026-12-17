// Node's JUnit reporter is a built-in stream. Let node:test preserve the exit code.
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";

const output = resolve(process.argv[2] ?? "../automation-testing/reports/frontend-junit.xml");
mkdirSync(dirname(output), { recursive: true });
const result = spawnSync(process.execPath, [
  "--test", "--test-reporter=spec", "--test-reporter-destination=stdout",
  "--test-reporter=junit", `--test-reporter-destination=${output}`, "tests/*.test.ts",
], { stdio: "inherit" });
process.exit(result.status ?? 2);
