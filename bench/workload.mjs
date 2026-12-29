// Shared-workload benchmark (#185): the ten inputs every runtime's
// benchmark pins (asciichem-ruby benchmarks/README.md). Measures parse
// and parse + toText over fixed time budgets, so a fast and a slow
// engine both get stable per-input numbers. The benchmark workflow
// runs this on a clean runner; the numbers feed the site's
// performance guide.
//
// Run manually (after `npm run build`):
//   node bench/workload.mjs
//
// BENCH_SECONDS (default 2) sets the time budget per suite.
import { readFileSync } from "node:fs";
import { parse } from "../dist/index.js";

const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const WORKLOAD = ["H_2O", "Ca^2+", "SO_4^2-", "(R)-CH_3CH(OH)COOH",
  "2H_2 + O_2 -> 2H_2O", "N_2 + 3H_2 <=>[Fe][400C] 2NH_3",
  "C1-C-C-C-C-C1", "CH_3-CH_2-OH",
  '^14C @name("carbon-14") @cas("14104-86-4")',
  "A ->[heat] B ->[cool] C"];

const BUDGET_MS = Number(process.env.BENCH_SECONDS ?? 2) * 1000;

function measure(label, fn) {
  for (const s of WORKLOAD) fn(s); // warm-up + correctness gate
  let iterations = 0;
  const t0 = process.hrtime.bigint();
  let elapsed = 0;
  while (elapsed < BUDGET_MS) {
    for (const s of WORKLOAD) fn(s);
    iterations += 1;
    elapsed = Number(process.hrtime.bigint() - t0) / 1e6;
  }
  const perInputMs = elapsed / (iterations * WORKLOAD.length);
  const ops = 1000 / perInputMs;
  console.log(`${label}:`.padEnd(12) +
    `${String(iterations).padStart(6)} batches of 10 in ` +
    `${(elapsed / 1000).toFixed(2)} s → ` +
    `${(perInputMs * 1000).toFixed(1).padStart(7)} µs/input ` +
    `(${ops.toFixed(0)} inputs/s)`);
}

console.log(`AsciiChem ${version} — Node ${process.version} ` +
  `${process.platform}-${process.arch} — shared workload (${WORKLOAD.length} inputs), ` +
  `${BUDGET_MS / 1000} s per suite`);
measure("parse", (s) => parse(s));
measure("round-trip", (s) => parse(s).toText());
