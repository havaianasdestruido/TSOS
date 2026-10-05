import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("step 01: repository is >= 99.9% TypeScript", () => {
  // purity.ts exits non-zero when the budget is violated
  execFileSync("node", ["--experimental-strip-types", "--no-warnings", "tools/purity/purity.ts"], { stdio: "pipe" });
  assert.ok(true);
});
