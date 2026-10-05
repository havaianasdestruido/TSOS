// Purity meter: share of tracked source bytes that are TypeScript (spec/13).
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { extname } from "node:path";

const IGNORED = new Set([".md", ".json", ".lock", ""]);
const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);

const bytes = new Map<string, number>();
for (const f of files) {
  const ext = extname(f);
  if (IGNORED.has(ext)) continue;
  bytes.set(ext, (bytes.get(ext) ?? 0) + statSync(f).size);
}
const total = [...bytes.values()].reduce((a, b) => a + b, 0);
const ts = bytes.get(".ts") ?? 0;
for (const [ext, n] of [...bytes].sort((a, b) => b[1] - a[1])) {
  console.log(`${ext.padEnd(6)} ${String(n).padStart(8)} B  ${((n / total) * 100).toFixed(2)}%`);
}
const pct = total === 0 ? 100 : (ts / total) * 100;
console.log(`TypeScript: ${pct.toFixed(2)}% (budget: >= 99.90%)`);
process.exit(pct >= 99.9 ? 0 : 1);
