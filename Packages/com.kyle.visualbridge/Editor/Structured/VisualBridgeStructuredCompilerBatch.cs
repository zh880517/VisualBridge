using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    public static class VisualBridgeStructuredCompilerBatch
    {
        public const int SuccessExitCode = 0;
        public const int FailureExitCode = 1;
        public const int DriftExitCode = 2;

        public static void Generate()
        {
            RunBatch(VisualBridgeStructuredCompileMode.Generate);
        }

        public static void Check()
        {
            RunBatch(VisualBridgeStructuredCompileMode.Check);
        }

        [MenuItem("Tools/VisualBridge/Generate Structured Compiled Data")]
        private static void GenerateFromMenu()
        {
            RunMenu(VisualBridgeStructuredCompileMode.Generate);
        }

        [MenuItem("Tools/VisualBridge/Check Structured Compiled Data")]
        private static void CheckFromMenu()
        {
            RunMenu(VisualBridgeStructuredCompileMode.Check);
        }

        private static void RunBatch(VisualBridgeStructuredCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunBatch(
                "Structured", ProjectRoot(), mode, mode == VisualBridgeStructuredCompileMode.Check,
                VisualBridgeStructuredCompiler.Compile,
                result => result.DriftDetected,
                result => result.Outputs,
                result => result.StaleOutputs,
                output => output.Changed,
                output => output.Path,
                output => output.ExpectedSha256);
        }

        private static void RunMenu(VisualBridgeStructuredCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunMenu(
                "Structured", ProjectRoot(), mode, mode == VisualBridgeStructuredCompileMode.Check,
                VisualBridgeStructuredCompiler.Compile,
                result => result.DriftDetected,
                result => result.Outputs,
                result => result.StaleOutputs,
                output => output.Changed,
                output => output.Path,
                output => output.ExpectedSha256);
        }

        private static string ProjectRoot()
        {
            return Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
        }

    }
}
