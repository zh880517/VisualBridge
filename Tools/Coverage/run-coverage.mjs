import { spawnSync } from "node:child_process";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outputRoot = path.join(repositoryRoot, "output", "coverage");
// 各目录继承迁移前对应的行覆盖率下限。
const MINIMUM_LINE_COVERAGE = {
  kernel: 80,
  adapters: 50,
  mcp: 40,
};
const targets = [
  {
    name: "kernel",
    workspace: "@visualbridge/kernel-v2",
    directory: "Source/Kernel",
  },
  {
    name: "adapters",
    workspace: "@visualbridge/adapters-v2",
    directory: "Source/Adapters",
  },
  {
    name: "mcp",
    workspace: "@visualbridge/mcp-host-v2",
    directory: "Source/Hosts/MCP",
  },
];

const testFiles = (await readdir(path.join(repositoryRoot, "Tests"), { recursive: true }))
  .filter((file) => /\.test\.(?:[cm]?[jt]s)$/u.test(file)).sort().map((file) => path.join("Tests", file));
if (!testFiles.length) throw new Error("Tests 下没有发现测试");
const failures = [];
const coverageRows = [];
await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });

const summaryLines = ["VisualBridge test coverage", ""];

for (const target of targets) {
  const threshold = MINIMUM_LINE_COVERAGE[target.name];
  if (typeof threshold !== "number") {
    throw new Error(`Missing MINIMUM_LINE_COVERAGE entry for target '${target.name}'.`);
  }
  const report = runCommand(
    process.execPath,
    ["--experimental-test-coverage", "--test-reporter=tap", "--test-concurrency=1",
      "--test-coverage-include=**/" + target.directory + "/dist/**/*.js", "--test", ...testFiles],
    repositoryRoot,
  );
  const header = [
    `target: ${target.name}`,
    `workspace: ${target.workspace}`,
    `tests: ${testFiles.length}`,
    `exit: ${report.status ?? "unknown"}`,
    "",
  ].join("\n");
  const output = `${header}${report.output}`;
  await writeFile(path.join(outputRoot, `${target.name}.txt`), output, "utf8");

  const lineCoverage = parseLineCoverage(report.output);
  const coveragePassed = report.status === 0 && lineCoverage !== null && lineCoverage >= threshold;
  coverageRows.push({
    name: target.name,
    lines: lineCoverage,
    threshold,
    passed: coveragePassed,
    reason: report.status !== 0 ? "tests failed" : lineCoverage === null ? "coverage unavailable" : undefined,
  });

  if (report.status !== 0) {
    failures.push(`${target.name} tests`);
    summaryLines.push(`${target.name}: tests FAILED (exit ${report.status ?? "unknown"})`);
  } else if (lineCoverage === null) {
    failures.push(`${target.name} coverage`);
    summaryLines.push(`${target.name}: coverage report unavailable`);
  } else if (lineCoverage < threshold) {
    failures.push(`${target.name} line coverage`);
    summaryLines.push(`${target.name}: line coverage ${lineCoverage.toFixed(2)}% is below ${threshold}%`);
  } else {
    summaryLines.push(
      `${target.name}: passed (${testFiles.length} test files, line coverage ${lineCoverage.toFixed(2)}%)`,
    );
  }
  process.stdout.write(`\n===== ${target.name} =====\n${output}`);
}

summaryLines.push("", "Coverage thresholds:", "workspace   lines      threshold   result");
for (const row of coverageRows) {
  const lines = row.lines === null ? "n/a" : `${row.lines.toFixed(2)}%`;
  const result = row.passed ? "PASS" : `FAIL${row.reason ? ` (${row.reason})` : ""}`;
  summaryLines.push(`${row.name.padEnd(11)} ${lines.padEnd(10)} ${`${row.threshold}%`.padEnd(11)} ${result}`);
}

summaryLines.push("", failures.length === 0 ? "status: passed" : `status: failed (${failures.join(", ")})`);
await writeFile(path.join(outputRoot, "summary.txt"), `${summaryLines.join("\n")}\n`, "utf8");
process.stdout.write(`\n${summaryLines.slice(summaryLines.indexOf("Coverage thresholds:")).join("\n")}\n`);
process.stdout.write(`\nCoverage reports written to ${path.relative(repositoryRoot, outputRoot).replaceAll("\\", "/")}\n`);

if (failures.length > 0) {
  process.exitCode = 1;
}

function parseLineCoverage(output) {
  // 空报告可能仍会输出 all files 100%，必须出现实际的模块文件。
  if (!/^#\s+[^|]*\.js\s*\|/mu.test(output)) return null;
  const match = /^#\s+all files\s*\|\s*([0-9]+(?:\.[0-9]+)?)\s*\|\s*([0-9]+(?:\.[0-9]+)?)\s*\|\s*([0-9]+(?:\.[0-9]+)?)/mu.exec(output);
  return match ? Number.parseFloat(match[1]) : null;
}

function runCommand(executable, args, cwd) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.error) {
    return { status: typeof result.status === "number" ? result.status : 1, output: `${output}${result.error.stack ?? result.error.message}` };
  }
  return { status: result.status, output };
}
