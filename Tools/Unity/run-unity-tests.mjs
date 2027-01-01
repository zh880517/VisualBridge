import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { openUnityEditor, resolveUnityCliPath } from "./run-unity-cli.mjs";

const repositoryPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const projectPath = path.join(repositoryPath, "UnityProject");
const filter = process.env.VISUALBRIDGE_UNITY_TEST_FILTER;
const testTimeoutSeconds = Number.parseInt(process.env.VISUALBRIDGE_UNITY_TEST_TIMEOUT ?? "1200", 10);
const compilerScript = `
using System;
using System.IO;
using UnityEngine;
using VisualBridge.Editor;

public static class VisualBridgeCliCompilers
{
    public static object Main(string requestedMode)
    {
        var root = Directory.GetParent(Application.dataPath).FullName;
        var check = string.Equals(requestedMode, "check", StringComparison.OrdinalIgnoreCase);
        var structured = VisualBridgeStructuredCompiler.Compile(root, check ? VisualBridgeStructuredCompileMode.Check : VisualBridgeStructuredCompileMode.Generate);
        var entity = VisualBridgeEntityCompiler.Compile(root, check ? VisualBridgeEntityCompileMode.Check : VisualBridgeEntityCompileMode.Generate);
        var table = VisualBridgeTableCompiler.Compile(root, check ? VisualBridgeTableCompileMode.Check : VisualBridgeTableCompileMode.Generate);
        var graph = VisualBridgeGraphCompiler.Compile(root, check ? VisualBridgeGraphCompileMode.Check : VisualBridgeGraphCompileMode.Generate);
        return new
        {
            mode = requestedMode,
            structured = new { changed = structured.DriftDetected, outputs = structured.Outputs.Count, stale = structured.StaleOutputs.Count },
            entity = new { changed = entity.DriftDetected, outputs = entity.Outputs.Count, stale = entity.StaleOutputs.Count },
            table = new { changed = table.DriftDetected, outputs = table.Outputs.Count, stale = table.StaleOutputs.Count },
            graph = new { changed = graph.DriftDetected, outputs = graph.Outputs.Count, stale = graph.StaleOutputs.Count },
        };
    }
}
`;

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "visualbridge-unity-cli-tests-"));
const compilerPath = path.join(temporaryDirectory, "VisualBridgeCliCompilers.cs");
let session;
try {
  session = await openUnityEditor(projectPath, {
    executable: resolveUnityCliPath(),
    timeoutMs: (testTimeoutSeconds + 180) * 1_000,
  });

  console.log(`[unity-cli] running EditMode tests${filter ? ` with filter '${filter}'` : ""}`);
  const testResponse = await session.test({
    mode: "editor",
    filter,
    timeoutSeconds: testTimeoutSeconds,
  });
  const results = testResponse?.data?.result;
  const failed = Array.isArray(results)
    ? results.filter((result) => result.status && result.status !== "Passed" && result.status !== "Skipped")
    : [];
  if (failed.length > 0) {
    throw new Error(`Unity CLI reported ${failed.length} failed EditMode test(s): ${failed.map((result) => result.fullName).join(", ")}`);
  }
  console.log(`[unity-cli] EditMode tests passed (${Array.isArray(results) ? results.length : 0} result(s)).`);

  await writeFile(compilerPath, compilerScript, "utf8");
  console.log("[unity-cli] running four-domain compiler check");
  const compilerResponse = await session.runScript(compilerPath, {
    entry: "VisualBridgeCliCompilers.Main",
    args: ["check"],
    timeoutSeconds: 300,
  });
  const compilerResult = compilerResponse?.data?.result?.result;
  if (!compilerResult) {
    throw new Error("Unity CLI compiler script returned no result.");
  }
  console.log(`[unity-cli] compiler result ${JSON.stringify(compilerResult)}`);
  const drift = [compilerResult.structured, compilerResult.entity, compilerResult.table, compilerResult.graph]
    .filter((domain) => domain?.changed || domain?.stale > 0);
  if (drift.length > 0) {
    throw new Error(`Unity CLI compiler check found drift in ${drift.length} domain(s).`);
  }
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
  if (session?.startedByHarness) {
    await session.close();
  }
}
