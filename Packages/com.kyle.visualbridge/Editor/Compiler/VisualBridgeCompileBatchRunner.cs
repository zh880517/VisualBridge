using System;
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    /// <summary>四域 Compile 的唯一 batch/menu 编排入口。领域 Compiler 只负责生成和检查语义。</summary>
    internal static class VisualBridgeCompileBatchRunner
    {
        public static void RunBatch<TMode, TResult, TOutput>(
            string domain,
            string projectRoot,
            TMode mode,
            bool isCheck,
            Func<string, TMode, TResult> compile,
            Func<TResult, bool> drift,
            Func<TResult, IReadOnlyList<TOutput>> outputs,
            Func<TResult, IReadOnlyList<string>> staleOutputs,
            Func<TOutput, bool> changed,
            Func<TOutput, string> outputPath,
            Func<TOutput, string> outputHash)
        {
            try
            {
                var result = compile(projectRoot, mode);
                LogResult(domain, isCheck, result, drift, outputs, staleOutputs, changed, outputPath, outputHash);
                EditorApplication.Exit(isCheck && drift(result) ? 2 : 0);
            }
            catch (Exception exception)
            {
                Debug.LogError("VisualBridge " + domain + " compile failed: " + exception);
                EditorApplication.Exit(1);
            }
        }

        public static void RunMenu<TMode, TResult, TOutput>(
            string domain,
            string projectRoot,
            TMode mode,
            bool isCheck,
            Func<string, TMode, TResult> compile,
            Func<TResult, bool> drift,
            Func<TResult, IReadOnlyList<TOutput>> outputs,
            Func<TResult, IReadOnlyList<string>> staleOutputs,
            Func<TOutput, bool> changed,
            Func<TOutput, string> outputPath,
            Func<TOutput, string> outputHash)
        {
            try
            {
                var result = compile(projectRoot, mode);
                LogResult(domain, isCheck, result, drift, outputs, staleOutputs, changed, outputPath, outputHash);
                if (isCheck && drift(result))
                {
                    EditorUtility.DisplayDialog("VisualBridge", domain + " compiled data has drift. See the Console for details.", "OK");
                }
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorUtility.DisplayDialog("VisualBridge", domain + " compile failed. See the Console for details.", "OK");
            }
        }

        private static void LogResult<TResult, TOutput>(
            string domain,
            bool isCheck,
            TResult result,
            Func<TResult, bool> drift,
            Func<TResult, IReadOnlyList<TOutput>> outputs,
            Func<TResult, IReadOnlyList<string>> staleOutputs,
            Func<TOutput, bool> changed,
            Func<TOutput, string> outputPath,
            Func<TOutput, string> outputHash)
        {
            foreach (var output in outputs(result))
            {
                var status = changed(output) ? isCheck ? "drift" : "generated" : "unchanged";
                Debug.Log("VisualBridge " + domain + " compiled output " + status + ": " + outputPath(output) + " (" + outputHash(output) + ")");
            }

            foreach (var staleOutput in staleOutputs(result))
            {
                Debug.Log("VisualBridge " + domain + " stale output " + (isCheck ? "detected" : "removed") + ": " + staleOutput);
            }

            if (isCheck && drift(result) && outputs(result).Count == 0 && staleOutputs(result).Count == 0)
            {
                Debug.Log("VisualBridge " + domain + " check completed with no changes.");
            }
        }
    }
}
