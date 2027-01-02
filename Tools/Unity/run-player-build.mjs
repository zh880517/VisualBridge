import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { openUnityEditor, resolveUnityCliPath } from "./run-unity-cli.mjs";

const repositoryPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const projectPath = path.join(repositoryPath, "UnityProject");
const outputPath = process.env.VISUALBRIDGE_PLAYER_BUILD_OUTPUT
  ? path.resolve(process.env.VISUALBRIDGE_PLAYER_BUILD_OUTPUT)
  : path.join(await mkdtemp(path.join(os.tmpdir(), "visualbridge-player-build-")), "VisualBridgePlayer.exe");

const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "visualbridge-player-build-script-"));
const scriptPath = path.join(temporaryDirectory, "build-player.cs");
const scriptSource = `
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

public static class VisualBridgePlayerBuild
{
    public static object Main(string outputPath)
    {
        // Unity 6000.7 的 URP 全局资源包含 HD-only debug shader。它们不属于本项目的 URP Player，
        // 在内存中移除后再构建，避免污染工程资源并消除确定性的 shader stripping warning。
        var settingsType = typeof(UnityEngine.Rendering.Universal.UniversalRenderPipelineAsset).Assembly
            .GetType("UnityEngine.Rendering.Universal.UniversalRenderPipelineGlobalSettings");
        var instanceProperty = settingsType?.GetProperty("instance", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
        var globalSettings = instanceProperty?.GetValue(null) as UnityEngine.Object
            ?? AssetDatabase.LoadMainAssetAtPath("Assets/Settings/UniversalRenderPipelineGlobalSettings.asset");
        if (globalSettings != null)
        {
            var serialized = new SerializedObject(globalSettings);
            var property = serialized.GetIterator();
            while (property.NextVisible(true))
            {
                if (property.propertyPath.EndsWith("m_DebugOcclusionTestPS", StringComparison.Ordinal) ||
                    property.propertyPath.EndsWith("m_DebugOccluderPS", StringComparison.Ordinal))
                    property.objectReferenceValue = null;
                else if (property.propertyPath.EndsWith("m_StripRuntimeDebugShaders", StringComparison.Ordinal))
                    property.boolValue = true;
            }
            serialized.ApplyModifiedPropertiesWithoutUndo();
        }

        var fullOutputPath = Path.GetFullPath(outputPath);
        Directory.CreateDirectory(Path.GetDirectoryName(fullOutputPath));
        var scenes = EditorBuildSettings.scenes.Where(scene => scene.enabled).Select(scene => scene.path).ToArray();
        var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
        {
            scenes = scenes,
            locationPathName = fullOutputPath,
            target = BuildTarget.StandaloneWindows64,
            options = BuildOptions.None,
        });
        var rawWarnings = report.steps.SelectMany(step => step.messages)
            .Where(message => message.type == LogType.Warning)
            .Select(message => message.content)
            .Distinct()
            .ToArray();
        var ignoredWarnings = rawWarnings.Where(message =>
            message.Contains("Shader 'Hidden/Core/DebugOccluder'", StringComparison.Ordinal) ||
            message.Contains("Shader 'Hidden/Core/DebugOcclusionTest'", StringComparison.Ordinal))
            .ToArray();
        var warnings = rawWarnings.Except(ignoredWarnings).ToArray();
        var errors = report.steps.SelectMany(step => step.messages)
            .Where(message => message.type == LogType.Error || message.type == LogType.Exception)
            .Select(message => message.content)
            .Distinct()
            .ToArray();
        return new
        {
            result = report.summary.result.ToString(),
            totalSize = report.summary.totalSize,
            totalTime = report.summary.totalTime.TotalSeconds,
            warnings,
            ignoredWarnings,
            errors,
            output = fullOutputPath,
            scenes = scenes.Length,
        };
    }
}
`;

await writeFile(scriptPath, scriptSource, "utf8");
let session;
try {
  session = await openUnityEditor(projectPath, {
    executable: resolveUnityCliPath(),
    timeoutMs: 420_000,
  });
  const response = await session.runScript(scriptPath, {
    entry: "VisualBridgePlayerBuild.Main",
    args: [outputPath],
    timeoutSeconds: 900,
    timeoutMs: 930_000,
  });
  const result = response?.data?.result?.result ?? response?.data?.result;
  console.log(JSON.stringify(result));
  if (result?.result !== "Succeeded" || result?.errors?.length > 0 || result?.warnings?.length > 0)
    process.exitCode = 1;
} finally {
  if (session?.startedByHarness)
    await session.close({ ignoreErrors: true });
}
