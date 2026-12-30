using System.IO;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using UnityEngine.TestTools;

namespace VisualBridge.Editor.Tests
{
    public sealed class VisualBridgeUnityAssetIndexTests
    {
        private const string Root = "Assets/VisualBridgeAssetIndexTest";
        private const string AssetRoot = Root + "/Resources";
        private const string MetadataPath = Root + "/Meta/Game.vbtypes.json";
        private const string ProjectPath = Root + "/Config/VisualBridge.vbproject";
        private const string AssetPath = AssetRoot + "/hero.txt";
        private const string TextPath = AssetRoot + "/ignored.asset";

        [Test]
        public void GenerateIndexesOnlyAssetsAssignableToDeclaredResourceType()
        {
            LogAssert.ignoreFailingMessages = true;
            try
            {
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, Root.Replace('/', Path.DirectorySeparatorChar), "Meta"));
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, Root.Replace('/', Path.DirectorySeparatorChar), "Config"));
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, AssetRoot.Replace('/', Path.DirectorySeparatorChar)));
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, AssetPath.Replace('/', Path.DirectorySeparatorChar)), "hero");
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, TextPath.Replace('/', Path.DirectorySeparatorChar)), "ignored");
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, MetadataPath.Replace('/', Path.DirectorySeparatorChar)), Metadata());
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, ProjectPath.Replace('/', Path.DirectorySeparatorChar)), Project());
                AssetDatabase.Refresh();

                var result = VisualBridgeUnityAssetIndex.Generate(Directory.GetParent(Application.dataPath).FullName, Path.Combine(Directory.GetParent(Application.dataPath).FullName, ProjectPath.Replace('/', Path.DirectorySeparatorChar)));
                var output = JObject.Parse(File.ReadAllText(result.Path));
                var assets = (JArray)output["assets"];
                Assert.That(assets.Count, Is.EqualTo(1));
                Assert.That(assets[0].Value<string>("path"), Is.EqualTo(AssetPath));
                Assert.That(assets[0].Value<string>("resourceType"), Is.EqualTo(typeof(TextAsset).FullName));
                Assert.That(result.AssetCount, Is.EqualTo(1));
            }
            finally
            {
                AssetDatabase.DeleteAsset(AssetPath);
                AssetDatabase.DeleteAsset(TextPath);
                AssetDatabase.DeleteAsset(Root + "/Meta");
                AssetDatabase.DeleteAsset(Root + "/Config");
                AssetDatabase.DeleteAsset(Root);
                var output = Path.Combine(Directory.GetParent(Application.dataPath).FullName, VisualBridgeUnityAssetIndex.RelativeOutputPath.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(output)) File.Delete(output);
                AssetDatabase.Refresh();
                LogAssert.ignoreFailingMessages = false;
            }
        }

        private static string Project() => "{\n  \"formatVersion\": 2,\n  \"projectId\": \"asset.index.tests\",\n  \"externRoot\": \"Generated\",\n  \"typeMetadata\": [{\"namespace\": \"Game\", \"path\": \"Meta/Game.vbtypes.json\"}],\n  \"documentRoots\": [\"Config\"],\n  \"modules\": [],\n  \"documentTypes\": []\n}\n";

        private static string Metadata() => "{\n  \"formatVersion\": 1,\n  \"namespace\": \"Game\",\n  \"sourceHash\": \"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\n  \"types\": [{\"typeId\": \"Game.Settings\", \"csharpType\": \"Game.Settings\", \"kind\": \"class\", \"isValueType\": false, \"supportsDerivedTypes\": false, \"fields\": [{\"id\": \"asset\", \"name\": \"Asset\", \"tag\": 1, \"type\": {\"kind\": \"named\", \"typeId\": \"string\"}, \"editor\": {\"kind\": \"reference\"}, \"defaultValue\": \"\", \"reference\": {\"kind\": \"unity.asset\", \"target\": {\"resourceType\": \"" + typeof(TextAsset).FullName + "\", \"rootDirectory\": \"" + AssetRoot + "\", \"pathFormat\": \"relativePath\"}}]}]\n}\n";
    }
}
