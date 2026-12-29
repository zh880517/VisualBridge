using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    public static class VisualBridgeTableCompilerBatch
    {
        public const int SuccessExitCode = 0;
        public const int FailureExitCode = 1;
        public const int DriftExitCode = 2;

        public static void Generate()
        {
            RunBatch(VisualBridgeTableCompileMode.Generate);
        }

        public static void Check()
        {
            RunBatch(VisualBridgeTableCompileMode.Check);
        }

        [MenuItem("Tools/VisualBridge/Generate Table Compiled Data")]
        private static void GenerateFromMenu()
        {
            RunMenu(VisualBridgeTableCompileMode.Generate);
        }

        [MenuItem("Tools/VisualBridge/Check Table Compiled Data")]
        private static void CheckFromMenu()
        {
            RunMenu(VisualBridgeTableCompileMode.Check);
        }

        private static void RunBatch(VisualBridgeTableCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunBatch(
                "Table", ProjectRoot(), mode, mode == VisualBridgeTableCompileMode.Check,
                VisualBridgeTableCompiler.Compile,
                result => result.DriftDetected,
                result => result.Outputs,
                result => result.StaleOutputs,
                output => output.Changed,
                output => output.Path,
                output => output.ExpectedSha256);
        }

        private static void RunMenu(VisualBridgeTableCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunMenu(
                "Table", ProjectRoot(), mode, mode == VisualBridgeTableCompileMode.Check,
                VisualBridgeTableCompiler.Compile,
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
