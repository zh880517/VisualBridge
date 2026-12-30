using System.IO;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    public static class VisualBridgeUnityAssetIndexBatch
    {
        public static void Generate()
        {
            Run(false);
        }

        public static void Check()
        {
            Run(true);
        }

        [MenuItem("Tools/VisualBridge/Generate Unity Asset Reference Index")]
        private static void GenerateFromMenu()
        {
            Run(false);
        }

        [MenuItem("Tools/VisualBridge/Check Unity Asset Reference Index")]
        private static void CheckFromMenu()
        {
            Run(true);
        }

        private static void Run(bool check)
        {
            try
            {
                var root = Directory.GetParent(Application.dataPath).FullName;
                var result = VisualBridgeUnityAssetIndex.Generate(root, check);
                Debug.Log("VisualBridge Unity Asset Index " + (result.Changed ? (check ? "drift" : "generated") : "unchanged")
                    + ": " + result.Path + " (" + result.AssetCount + " assets, " + result.Hash + ")");
                if (check && result.Changed) EditorUtility.DisplayDialog("VisualBridge", "Unity Asset Reference Index has drift.", "OK");
            }
            catch (System.Exception exception)
            {
                Debug.LogException(exception);
                if (!Application.isBatchMode) EditorUtility.DisplayDialog("VisualBridge", "Unity Asset Reference Index failed. See Console.", "OK");
                if (Application.isBatchMode) EditorApplication.Exit(1);
            }
        }
    }
}
