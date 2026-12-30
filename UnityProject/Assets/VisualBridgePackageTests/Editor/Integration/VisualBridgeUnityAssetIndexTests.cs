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
        private const string TextPath = AssetRoot + "/ignored";
        private const string LegacyInvalidPath = AssetRoot + "/ignored.asset";

        [Test]
        public void GenerateIndexesOnlyAssetsAssignableToDeclaredResourceType()
        {
            LogAssert.ignoreFailingMessages = true;
            try
            {
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, Root.Replace('/', Path.DirectorySeparatorChar), "Meta"));
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, Root.Replace('/', Path.DirectorySeparatorChar), "Config"));
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, AssetRoot.Replace('/', Path.DirectorySeparatorChar)));
                AssetDatabase.DeleteAsset(LegacyInvalidPath);
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, AssetPath.Replace('/', Path.DirectorySeparatorChar)), "hero");
                Directory.CreateDirectory(Path.Combine(Directory.GetParent(Application.dataPath).FullName, TextPath.Replace('/', Path.DirectorySeparatorChar)));
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, MetadataPath.Replace('/', Path.DirectorySeparatorChar)), Metadata());
                File.WriteAllText(Path.Combine(Directory.GetParent(Application.dataPath).FullName, ProjectPath.Replace('/', Path.DirectorySeparatorChar)), Project());
                AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);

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
                AssetDatabase.DeleteAsset(LegacyInvalidPath);
                AssetDatabase.DeleteAsset(Root + "/Meta");
                AssetDatabase.DeleteAsset(Root + "/Config");
                AssetDatabase.DeleteAsset(Root);
                var output = Path.Combine(Directory.GetParent(Application.dataPath).FullName, VisualBridgeUnityAssetIndex.RelativeOutputPath.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(output)) File.Delete(output);
                AssetDatabase.Refresh();
                LogAssert.ignoreFailingMessages = false;
            }
        }

        private static string Project() => "{\n  \"projectId\": \"asset.index.tests\",\n  \"externRoot\": \"Generated\",\n  \"artifacts\": { \"shared\": { \"entry\": \"shared.js\", \"hash\": \"sha256:0000000000000000000000000000000000000000000000000000000000000000\" }, \"modules\": { \"entry\": \"modules.vbmodule.js\", \"hash\": \"sha256:0000000000000000000000000000000000000000000000000000000000000000\" }, \"mcp\": { \"entry\": \"mcp.js\", \"hash\": \"sha256:0000000000000000000000000000000000000000000000000000000000000000\" } },\n  \"typeMetadata\": [{\"namespace\": \"Game\", \"path\": \"Meta/Game.vbtypes.json\"}],\n  \"documentRoots\": [\"Config\"],\n  \"modules\": [],\n  \"documentTypes\": []\n}\n";

        private static string Metadata()
        {
            return new JObject
            {
                ["formatVersion"] = 1,
                ["namespace"] = "Game",
                ["sourceHash"] = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                ["types"] = new JArray
                {
                    new JObject
                    {
                        ["typeId"] = "Game.Settings",
                        ["csharpType"] = "Game.Settings",
                        ["kind"] = "class",
                        ["isValueType"] = false,
                        ["supportsDerivedTypes"] = false,
                        ["fields"] = new JArray
                        {
                            new JObject
                            {
                                ["id"] = "asset",
                                ["name"] = "Asset",
                                ["tag"] = 1,
                                ["type"] = new JObject { ["kind"] = "named", ["typeId"] = "string" },
                                ["editor"] = new JObject { ["kind"] = "reference" },
                                ["defaultValue"] = "",
                                ["reference"] = new JObject
                                {
                                    ["kind"] = "unity.asset",
                                    ["target"] = new JObject
                                    {
                                        ["resourceType"] = typeof(TextAsset).FullName,
                                        ["rootDirectory"] = AssetRoot,
                                        ["pathFormat"] = "relativePath"
                                    }
                                }
                            }
                        }
                    }
                }
            }.ToString(Newtonsoft.Json.Formatting.None);
        }
    }
}
