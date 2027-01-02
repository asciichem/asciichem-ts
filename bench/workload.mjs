// Shared-workload benchmark (benchmark contract v1).
//
// Reads the vendored bench/workload.json (byte-identical with
// asciichem-tests/benchmarks/workload.json), checks every input's
// canonical Text output, and measures parse and parse + toText.
//
// The benchmark workflow runs this on a clean runner and uploads the
// asciichem-benchmark/v1 JSON artifact; the numbers feed the site's
// performance guide.
//
// Run manually (after `npm run build`):
//   node bench/workload.mjs
//
// Environment:
//   BENCH_WORKLOAD  workload JSON path (default bench/workload.json)
//   BENCH_SECONDS   total timing budget per suite (default 2)
//   BENCH_SAMPLES   timed samples per input (default 5)
//   BENCH_JSON      write the asciichem-benchmark/v1 result to this path
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, release } from "node:os";
import { parse } from "../dist/index.js";

const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const workloadPath =
  process.env.BENCH_WORKLOAD ?? new URL("./workload.json", import.meta.url);
const workload = JSON.parse(readFileSync(workloadPath, "utf8"));
const inputs = workload.inputs ?? [];
const BUDGET = Number(process.env.BENCH_SECONDS ?? 2);
const SAMPLES = Number(process.env.BENCH_SAMPLES ?? 5);

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function stats(samplesUs) {
  const sorted = [...samplesUs].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = samplesUs.reduce((sum, value) => sum + value, 0) / n;
  const median =
    n % 2
      ? sorted[(n - 1) / 2]
      : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const variance =
    samplesUs.reduce((sum, value) => sum + (value - mean) ** 2, 0) / n;
  return {
    samplesUs: samplesUs.map(round3),
    meanUs: round3(mean),
    medianUs: round3(median),
    minUs: round3(sorted[0]),
    maxUs: round3(sorted[n - 1]),
    stdevUs: round3(Math.sqrt(variance)),
  };
}

function measureSuite(name, items, budget, samples, fn) {
  const slot = budget / (samples * items.length);
  if (!(slot > 0)) {
    throw new Error(`BENCH_SECONDS too small: sample slot ${slot} s`);
  }
  const perInput = new Map(items.map((item) => [item.id, []]));
  for (let sample = 0; sample < samples; sample += 1) {
    for (const item of items) {
      const source = item.source;
      let iterations = 0;
      const start = process.hrtime.bigint();
      let elapsed = 0;
      while (elapsed < slot) {
        fn(source);
        iterations += 1;
        elapsed = Number(process.hrtime.bigint() - start) / 1e9;
      }
      perInput.get(item.id).push((elapsed * 1e6) / iterations);
    }
  }
  const entries = items.map((item) => ({
    id: item.id,
    source: item.source,
    ...stats(perInput.get(item.id)),
  }));
  const perInputUs =
    entries.reduce((sum, entry) => sum + entry.medianUs, 0) / entries.length;
  return {
    name,
    inputs: entries,
    perInputUs: round3(perInputUs),
    inputsPerSecond: perInputUs > 0 ? round3(1e6 / perInputUs) : 0,
  };
}

if (inputs.length === 0) {
  throw new Error(`benchmark workload ${String(workloadPath)} has no inputs`);
}

// Warm-up and correctness gate: every input must parse and its
// canonical Text output must match the shared workload's expectedText.
for (const item of inputs) {
  const actual = parse(item.source).toText();
  if (actual !== item.expectedText) {
    throw new Error(
      `benchmark correctness gate failed for ${item.id}: ` +
        `expected ${JSON.stringify(item.expectedText)}, got ${JSON.stringify(actual)}`,
    );
  }
}
for (const item of inputs) parse(item.source);

console.log(
  `AsciiChem ${version} — Node ${process.version} ${process.platform}-${process.arch} — ` +
    `workload ${workload.id} (${inputs.length} inputs), ` +
    `${BUDGET} s/suite, ${SAMPLES} samples`,
);

const parseSuite = measureSuite("parse", inputs, BUDGET, SAMPLES, (source) =>
  parse(source),
);
const roundTripSuite = measureSuite(
  "round-trip",
  inputs,
  BUDGET,
  SAMPLES,
  (source) => parse(source).toText(),
);

for (const suite of [parseSuite, roundTripSuite]) {
  console.log(`${suite.name}:`);
  for (const entry of suite.inputs) {
    console.log(
      `  ${entry.id.padEnd(24)} ${entry.medianUs.toFixed(1).padStart(7)} µs median ` +
        `(min ${entry.minUs.toFixed(1)}, max ${entry.maxUs.toFixed(1)}, ` +
        `sd ${entry.stdevUs.toFixed(1)})`,
    );
  }
  console.log(
    `${`${suite.name}:`.padEnd(12)}${suite.perInputUs.toFixed(1).padStart(7)} µs/input ` +
      `(${suite.inputsPerSecond.toFixed(0)} inputs/s)`,
  );
}

const result = {
  schema: "asciichem-benchmark/v1",
  implementation: "asciichem-ts",
  version,
  runtime: `Node ${process.version}`,
  platform: `${process.platform}-${process.arch} (${release()})`,
  cpu: cpus()[0]?.model?.trim() || process.arch,
  timestamp: new Date().toISOString(),
  commit: process.env.GITHUB_SHA ?? "",
  workload: { id: workload.id, schema: workload.schema },
  budgetSeconds: BUDGET,
  samples: SAMPLES,
  suites: [parseSuite, roundTripSuite],
};
const jsonPath = process.env.BENCH_JSON;
if (jsonPath) {
  writeFileSync(jsonPath, `${JSON.stringify(result, null, 2)}\n`);
}
