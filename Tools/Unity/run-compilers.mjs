import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { withUnityEditor } from "./run-unity-cli.mjs";

const repositoryPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const projectPath = path.join(repositoryPath, "UnityProject");
const modeIndex = process.argv.indexOf("--mode");
const mode = modeIndex >= 0 ? process.argv[modeIndex + 1] : "check";
if (mode !== "generate" && mode !== "check") {
  throw new Error(`Unsupported Unity CLI compiler mode '${mode}'. Use generate or check.`);
}

const scriptSource = `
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
        var assetIndex = VisualBridgeUnityAssetIndex.Generate(root, check);
        return new
        {
            mode = requestedMode,
            structured = new { changed = structured.DriftDetected, outputs = structured.Outputs.Count, stale = structured.StaleOutputs.Count },
            entity = new { changed = entity.DriftDetected, outputs = entity.Outputs.Count, stale = entity.StaleOutputs.Count },
            table = new { changed = table.DriftDetected, outputs = table.Outputs.Count, stale = table.StaleOutputs.Count },
            graph = new { changed = graph.DriftDetected, outputs = graph.Outputs.Count, stale = graph.StaleOutputs.Count },
            assetIndex = new { changed = assetIndex.Changed, assets = assetIndex.AssetCount, path = assetIndex.Path },
        };
    }
}
`;

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "visualbridge-unity-cli-compiler-"));
const scriptPath = path.join(temporaryDirectory, "VisualBridgeCliCompilers.cs");
try {
  await writeFile(scriptPath, scriptSource, "utf8");
  const response = await withUnityEditor(projectPath, async (session) => {
    console.log(`[unity-cli] running four-domain compiler ${mode}`);
    return await session.runScript(scriptPath, {
      entry: "VisualBridgeCliCompilers.Main",
      args: [mode],
      timeoutSeconds: 300,
    });
  }, { timeoutMs: 420_000 });

  const result = response?.data?.result?.result;
  if (!result) {
    throw new Error("Unity CLI compiler script returned no result.");
  }
  console.log(`[unity-cli] compiler result ${JSON.stringify(result)}`);
  if (mode === "check") {
    const drift = [result.structured, result.entity, result.table, result.graph, result.assetIndex]
      .filter((domain) => domain?.changed || domain?.stale > 0);
    if (drift.length > 0) {
      throw new Error(`Unity CLI compiler check found drift in ${drift.length} domain(s).`);
    }
  }
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
