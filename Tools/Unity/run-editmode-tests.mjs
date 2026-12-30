import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { withUnityEditor } from "./run-unity-cli.mjs";

const repositoryPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const projectPath = path.join(repositoryPath, "UnityProject");
const filter = process.env.VISUALBRIDGE_UNITY_TEST_FILTER;
const timeoutSeconds = Number.parseInt(process.env.VISUALBRIDGE_UNITY_TEST_TIMEOUT ?? "1200", 10);

const response = await withUnityEditor(projectPath, async (session) => {
  console.log(`[unity-cli] running EditMode tests${filter ? ` with filter '${filter}'` : ""}`);
  const testResponse = await session.test({
    mode: "editor",
    filter,
    timeoutSeconds,
  });
  // Test Runner 完成后还会短暂清理异步状态，先读取一次最终摘要再关闭 Editor，避免留下锁文件。
  await session.command(["test", "status", "--detail", "summary"]);
  return testResponse;
}, { timeoutMs: (timeoutSeconds + 120) * 1_000 });

const results = response?.data?.result;
const failed = Array.isArray(results)
  ? results.filter((result) => result.status && result.status !== "Passed" && result.status !== "Skipped")
  : [];
if (failed.length > 0) {
  throw new Error(`Unity CLI reported ${failed.length} failed EditMode test(s): ${failed.map((result) => result.fullName).join(", ")}`);
}

console.log(`[unity-cli] EditMode tests passed (${Array.isArray(results) ? results.length : 0} result(s)).`);
