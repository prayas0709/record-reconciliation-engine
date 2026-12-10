#!/usr/bin/env node
// CLI front end for the same engine the web demo uses.
//   node tools/reconcile.mjs data/source.csv data/target.csv [--truth data/truth.json] [--auto 0.86] [--review 0.6]
// Writes a JSON report to stdout: counts, metrics (when a truth file is given) and every pair.
import { readFileSync } from "node:fs";
import { matchRows, evaluate, parseCsv } from "../assets/engine.js";

const [sourcePath, targetPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const flag = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
if (!sourcePath || !targetPath) {
  console.error("usage: node tools/reconcile.mjs <source.csv> <target.csv> [--truth truth.json] [--auto 0.86] [--review 0.6]");
  process.exit(1);
}

const source = parseCsv(readFileSync(sourcePath, "utf8"));
const target = parseCsv(readFileSync(targetPath, "utf8"));
const result = matchRows(source, target, {
  autoThreshold: Number(flag("auto", 0.86)),
  reviewThreshold: Number(flag("review", 0.6)),
});

const report = {
  source_rows: source.length,
  target_rows: target.length,
  auto_matched: result.pairs.filter((p) => p.status === "auto").length,
  needs_review: result.pairs.filter((p) => p.status === "review").length,
  unmatched_source: result.unmatchedSource.length,
  unmatched_target: result.unmatchedTarget.length,
  pairs: result.pairs.map(({ sourceId, targetId, score, status, diffs }) => ({ sourceId, targetId, score, status, diffs })),
};

const truthPath = flag("truth", null);
if (truthPath) report.metrics = evaluate(result, JSON.parse(readFileSync(truthPath, "utf8")));

console.log(JSON.stringify(report, null, 1));
