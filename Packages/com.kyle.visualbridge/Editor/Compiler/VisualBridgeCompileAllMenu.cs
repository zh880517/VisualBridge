using UnityEditor;

namespace VisualBridge.Editor
{
    /// <summary>四域 Compile 的 Project 菜单编排入口。</summary>
    internal static class VisualBridgeCompileAllMenu
    {
        [MenuItem("Tools/VisualBridge/Compiled Data/Generate All")]
        private static void GenerateAll()
        {
            VisualBridgeStructuredCompilerBatch.GenerateFromMenu();
            VisualBridgeEntityCompilerBatch.GenerateFromMenu();
            VisualBridgeTableCompilerBatch.GenerateFromMenu();
            VisualBridgeGraphCompilerBatch.GenerateFromMenu();
        }

        [MenuItem("Tools/VisualBridge/Compiled Data/Check All")]
        private static void CheckAll()
        {
            VisualBridgeStructuredCompilerBatch.CheckFromMenu();
            VisualBridgeEntityCompilerBatch.CheckFromMenu();
            VisualBridgeTableCompilerBatch.CheckFromMenu();
            VisualBridgeGraphCompilerBatch.CheckFromMenu();
        }
    }
}
