using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    public static class VisualBridgeGraphCompilerBatch
    {
        public const int SuccessExitCode = 0;
        public const int FailureExitCode = 1;
        public const int DriftExitCode = 2;

        public static void Generate()
        {
            RunBatch(VisualBridgeGraphCompileMode.Generate);
        }

        public static void Check()
        {
            RunBatch(VisualBridgeGraphCompileMode.Check);
        }

        [MenuItem("Tools/VisualBridge/Compiled Data/Generate/Graph")]
        public static void GenerateFromMenu()
        {
            RunMenu(VisualBridgeGraphCompileMode.Generate);
        }

        [MenuItem("Tools/VisualBridge/Compiled Data/Check/Graph")]
        public static void CheckFromMenu()
        {
            RunMenu(VisualBridgeGraphCompileMode.Check);
        }

        private static void RunBatch(VisualBridgeGraphCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunBatch(
                "Graph", ProjectRoot(), mode, mode == VisualBridgeGraphCompileMode.Check,
                VisualBridgeGraphCompiler.Compile,
                result => result.DriftDetected,
                result => result.Outputs,
                result => result.StaleOutputs,
                output => output.Changed,
                output => output.Path,
                output => output.ExpectedSha256);
        }

        private static void RunMenu(VisualBridgeGraphCompileMode mode)
        {
            VisualBridgeCompileBatchRunner.RunMenu(
                "Graph", ProjectRoot(), mode, mode == VisualBridgeGraphCompileMode.Check,
                VisualBridgeGraphCompiler.Compile,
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
