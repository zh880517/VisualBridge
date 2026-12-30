using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    /// <summary>
    /// Editor Bridge 的自动化编排入口。Unity CLI 通过临时脚本调用 CLI 版本的方法，
    /// 并与隔离的 VS Code Extension Host 一起运行，写出结构化结果文件供编排测试读取。
    /// 旧的 RunE2E 仍保留为兼容入口，CLI 路径不主动退出 Editor。
    /// </summary>
    public static class VisualBridgeBridgeBatch
    {
        public const int SuccessExitCode = 0;
        public const int FailureExitCode = 1;

        private const int E2ETotalTimeoutMs = 180_000;

        /// <summary>不存在资源探针的单次预算：可读错误必须远早于它会变成"静默超时"。</summary>
        private const int E2EMissingProbeTimeoutMs = 5_000;

        [MenuItem("Tools/VisualBridge/Editor Bridge/Open Sample Document in VS Code")]
        private static void OpenSampleDocumentFromMenu()
        {
            var response = VisualBridgeEditorBridgeService.Instance.OpenDocumentWithRetry(
                "Config/Game.gamesettings", null, E2ETotalTimeoutMs, message => UnityEngine.Debug.Log($"[bridge] {message}"));
            UnityEngine.Debug.Log($"[bridge] open result: {(response.IsOk ? "ok" : response.ErrorCode)}");
        }

        /// <summary>
        /// 对存活的 VS Code 窗口执行 bridge open/reveal 往返。通过环境变量配置，
        /// 使同一方法既服务自动化 E2E 门槛也服务手工验证。
        /// </summary>
        public static void RunE2E()
        {
            EditorApplication.Exit(RunE2ECore());
        }

        /// <summary>
        /// Unity CLI 的临时脚本入口。CLI 负责 Editor 生命周期，方法只返回结果，
        /// 不主动退出 Editor，避免把一次脚本执行变成 batchmode 生命周期。
        /// </summary>
        public static int RunE2EForCli()
        {
            return RunE2ECore();
        }

        private static int RunE2ECore()
        {
            var documentPath = Environment.GetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_DOCUMENT") ?? "Config/Game.gamesettings";
            var referenceValue = Environment.GetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_REFERENCE") ?? "sample.unity.game.settings.default";
            var resultPath = Environment.GetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_RESULT");
            if (string.IsNullOrEmpty(resultPath))
            {
                UnityEngine.Debug.LogError("[bridge] VISUALBRIDGE_BRIDGE_E2E_RESULT is required for the bridge E2E run.");
                return FailureExitCode;
            }

            var result = new System.Text.StringBuilder();
            var exitCode = SuccessExitCode;
            try
            {
                var openResponse = VisualBridgeEditorBridgeService.Instance.OpenDocumentWithRetry(
                    documentPath, null, E2ETotalTimeoutMs, message => UnityEngine.Debug.Log($"[bridge] open: {message}"));
                result.Append($"open={(openResponse.IsOk ? "ok" : openResponse.ErrorCode)}\n");
                if (!openResponse.IsOk)
                {
                    exitCode = FailureExitCode;
                }

                // 不存在的资源必须在请求级失败为可读错误码，而不是耗尽重试预算变成静默超时
                // （这条探针同时覆盖"发现记录复用 + 会话续接"的重连路径）。
                var missingDocumentPath = Environment.GetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_MISSING_DOCUMENT")
                    ?? "Config/__visualbridge_missing__.gamesettings";
                var missingWatch = System.Diagnostics.Stopwatch.StartNew();
                var missingResponse = VisualBridgeEditorBridgeService.Instance.OpenDocumentWithRetry(
                    missingDocumentPath, null, E2EMissingProbeTimeoutMs, message => UnityEngine.Debug.Log($"[bridge] missing: {message}"));
                missingWatch.Stop();
                result.Append($"missing={(missingResponse.IsOk ? "ok" : missingResponse.ErrorCode)};elapsedMs={missingWatch.ElapsedMilliseconds}\n");
                if (missingResponse.IsOk)
                {
                    exitCode = FailureExitCode;
                }

                var revealResponse = VisualBridgeEditorBridgeService.Instance.RevealReferenceWithRetry(
                    referenceValue, false, null, E2ETotalTimeoutMs, message => UnityEngine.Debug.Log($"[bridge] reveal: {message}"));
                result.Append($"reveal={(revealResponse.IsOk ? "ok" : revealResponse.ErrorCode)}\n");
                if (!revealResponse.IsOk)
                {
                    exitCode = FailureExitCode;
                }
            }
            catch (Exception exception)
            {
                result.Append($"error={exception.Message}\n");
                exitCode = FailureExitCode;
            }

            try
            {
                File.WriteAllText(resultPath, result.ToString());
            }
            catch (Exception exception)
            {
                UnityEngine.Debug.LogError($"[bridge] failed to write the E2E result: {exception.Message}");
                return FailureExitCode;
            }

            return exitCode;
        }
    }
}
