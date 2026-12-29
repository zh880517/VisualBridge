using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    public static class VisualBridgeEntityCompilerBatch
    {
        public const int SuccessExitCode = 0;
        public const int FailureExitCode = 1;
        public const int DriftExitCode = 2;

        public static void Generate()
        {
            RunBatch(VisualBridgeEntityCompileMode.Generate);
        }

        public static void Check()
        {
            RunBatch(VisualBridgeEntityCompileMode.Check);
        }

        [MenuItem("Tools/VisualBridge/Generate Entity Compiled Data")]
        private static void GenerateFromMenu()
        {
            RunMenu(VisualBridgeEntityCompileMode.Generate);
        }

        [MenuItem("Tools/VisualBridge/Check Entity Compiled Data")]
        private static void CheckFromMenu()
        {
            RunMenu(VisualBridgeEntityCompileMode.Check);
        }

        private static void RunBatch(VisualBridgeEntityCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunBatch(
                "Entity", ProjectRoot(), mode, mode == VisualBridgeEntityCompileMode.Check,
                VisualBridgeEntityCompiler.Compile,
                result => result.DriftDetected,
                result => result.Outputs,
                result => result.StaleOutputs,
                output => output.Changed,
                output => output.Path,
                output => output.ExpectedSha256);
        }

        private static void RunMenu(VisualBridgeEntityCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunMenu(
                "Entity", ProjectRoot(), mode, mode == VisualBridgeEntityCompileMode.Check,
                VisualBridgeEntityCompiler.Compile,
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
