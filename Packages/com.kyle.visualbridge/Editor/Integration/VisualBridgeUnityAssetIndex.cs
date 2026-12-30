using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    /// <summary>由 Unity AssetDatabase 生成供 VS Code/CLI 使用的真实资源引用快照。</summary>
    public static class VisualBridgeUnityAssetIndex
    {
        public const int FormatVersion = 1;
        public const string RelativeOutputPath = "Library/VisualBridge/Compiled/unity-asset-index.json";

        public static VisualBridgeUnityAssetIndexResult Generate(string unityProjectRoot, bool check = false)
        {
            var profile = VisualBridgeIntegrationProfileLoader.Load(unityProjectRoot);
            return Generate(unityProjectRoot, profile.AuthoringProjectPath, check);
        }

        internal static VisualBridgeUnityAssetIndexResult Generate(string unityProjectRoot, string authoringProjectPath, bool check = false)
        {
            var project = VisualBridgeAuthoringProjectParser.Parse(authoringProjectPath);
            var metadata = ReadMetadata(project, authoringProjectPath);
            if (metadata.Targets.Count == 0)
            {
                return new VisualBridgeUnityAssetIndexResult(string.Empty, string.Empty, false, 0);
            }
            var assets = BuildAssets(unityProjectRoot, metadata.Targets);
            var outputPath = Path.Combine(unityProjectRoot, RelativeOutputPath.Replace('/', Path.DirectorySeparatorChar));
            var bytes = Serialize(project.ProjectId, metadata.Files, assets);
            var previous = File.Exists(outputPath) ? File.ReadAllBytes(outputPath) : null;
            Directory.CreateDirectory(Path.GetDirectoryName(outputPath));
            var changed = previous == null || !previous.SequenceEqual(bytes);
            if (!check && changed) File.WriteAllBytes(outputPath, bytes);
            return new VisualBridgeUnityAssetIndexResult(outputPath, Hash(bytes), changed, assets.Count);
        }

        private static MetadataSnapshot ReadMetadata(VisualBridgeAuthoringProject project, string projectFilePath)
        {
            var files = new List<JObject>();
            var targets = new Dictionary<string, AssetTarget>(StringComparer.Ordinal);
            foreach (var entry in project.TypeMetadata)
            {
                var path = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, entry.Path, "$.typeMetadata.path");
                ReadMetadataFile(path, entry.Path, entry.Namespace, files, targets);
            }

            var externRoot = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(projectFilePath), project.ExternRoot));
            foreach (var module in project.Modules)
            {
                foreach (var entry in module.TypeMetadata)
                {
                    var path = ResolveContained(externRoot, entry.Path);
                    ReadMetadataFile(path, "externRoot/" + entry.Path, entry.Namespace, files, targets);
                }
            }

            return new MetadataSnapshot(files, targets.Values.OrderBy(value => value.Key, StringComparer.Ordinal).ToArray());
        }

        private static void ReadMetadataFile(string path, string displayPath, string expectedNamespace, ICollection<JObject> files, IDictionary<string, AssetTarget> targets)
        {
            if (!File.Exists(path)) throw Error("assetMetadata.notFound", path, "Type metadata file does not exist.");
            var bytes = File.ReadAllBytes(path);
            var root = VisualBridgeIntegrationProfileLoader.ReadStrictObject(path, "assetMetadata.invalidJson");
            if (root.Value<int?>("formatVersion") != 1 || !string.Equals(root.Value<string>("namespace"), expectedNamespace, StringComparison.Ordinal))
            {
                throw Error("assetMetadata.invalidDocument", path, "Type metadata version or namespace does not match the Project File.");
            }

            files.Add(new JObject
            {
                ["namespace"] = expectedNamespace,
                ["path"] = displayPath.Replace('\\', '/'),
                ["sha256"] = Hash(bytes),
            });

            if (!(root["types"] is JArray types)) return;
            foreach (var type in types.OfType<JObject>())
            {
                foreach (var field in (type["fields"] as JArray ?? new JArray()).OfType<JObject>())
                {
                    var reference = field["reference"] as JObject;
                    if (!string.Equals(reference?.Value<string>("kind"), "unity.asset", StringComparison.Ordinal)) continue;
                    var target = reference["target"] as JObject;
                    if (target == null) throw Error("assetMetadata.invalidReference", path, "Unity asset reference target is missing.");
                    var resourceType = target.Value<string>("resourceType");
                    var rootDirectory = target.Value<string>("rootDirectory");
                    var pathFormat = target.Value<string>("pathFormat");
                    if (string.IsNullOrWhiteSpace(resourceType) || string.IsNullOrWhiteSpace(rootDirectory)
                        || (pathFormat != "fileName" && pathFormat != "relativePath"))
                    {
                        throw Error("assetMetadata.invalidReference", path, "Unity asset reference target is invalid.");
                    }
                    if (!targets.ContainsKey(TargetKey(resourceType, rootDirectory, pathFormat)))
                    {
                        targets.Add(TargetKey(resourceType, rootDirectory, pathFormat), new AssetTarget(resourceType, rootDirectory, pathFormat));
                    }
                }
            }
        }

        private static List<JObject> BuildAssets(string projectRoot, IReadOnlyList<AssetTarget> targets)
        {
            var result = new Dictionary<string, JObject>(StringComparer.Ordinal);
            foreach (var target in targets)
            {
                var type = ResolveType(target.ResourceType);
                var root = NormalizeAssetRoot(target.RootDirectory);
                var guids = AssetDatabase.FindAssets(string.Empty, new[] { root });
                foreach (var guid in guids.OrderBy(value => value, StringComparer.Ordinal))
                {
                    var path = AssetDatabase.GUIDToAssetPath(guid);
                    if (string.IsNullOrEmpty(path) || !path.StartsWith(root + "/", StringComparison.Ordinal) && !string.Equals(path, root, StringComparison.Ordinal)) continue;
                    var matches = AssetDatabase.LoadAllAssetsAtPath(path).Any(asset => asset != null && type.IsAssignableFrom(asset.GetType()));
                    if (!matches) continue;
                    var value = target.PathFormat == "fileName" ? Path.GetFileName(path) : path.Substring(root.Length + 1);
                    var key = TargetKey(target.ResourceType, target.RootDirectory, target.PathFormat) + "\u0000" + path;
                    result[key] = new JObject
                    {
                        ["path"] = path,
                        ["guid"] = guid,
                        ["value"] = value,
                        ["resourceType"] = target.ResourceType,
                        ["rootDirectory"] = target.RootDirectory,
                        ["pathFormat"] = target.PathFormat,
                    };
                }
            }
            return result.Values.OrderBy(value => value.Value<string>("resourceType"), StringComparer.Ordinal)
                .ThenBy(value => value.Value<string>("rootDirectory"), StringComparer.Ordinal)
                .ThenBy(value => value.Value<string>("pathFormat"), StringComparer.Ordinal)
                .ThenBy(value => value.Value<string>("path"), StringComparer.Ordinal)
                .ToList();
        }

        private static Type ResolveType(string name)
        {
            var type = Type.GetType(name, false)
                ?? TypeCache.GetTypesDerivedFrom<UnityEngine.Object>()
                .FirstOrDefault(value => string.Equals(value.FullName, name, StringComparison.Ordinal));
            if (type == null) throw Error("assetMetadata.resourceTypeNotFound", name, $"Cannot resolve Unity resource type '{name}'.");
            return type;
        }

        private static string NormalizeAssetRoot(string value)
        {
            var normalized = value.Replace('\\', '/').TrimEnd('/');
            if (string.IsNullOrEmpty(normalized) || normalized == "Assets" || normalized.StartsWith("Assets/", StringComparison.Ordinal)) return normalized;
            throw Error("assetMetadata.invalidRoot", value, "Unity asset rootDirectory must be inside Assets.");
        }

        private static byte[] Serialize(string projectId, IReadOnlyList<JObject> metadata, IReadOnlyList<JObject> assets)
        {
            var root = new JObject
            {
                ["formatVersion"] = FormatVersion,
                ["projectId"] = projectId,
                ["metadata"] = new JArray(metadata),
                ["assets"] = new JArray(assets),
            };
            var text = JsonConvert.SerializeObject(root, Formatting.Indented) + "\n";
            return new UTF8Encoding(false).GetBytes(text);
        }

        private static string ResolveContained(string root, string relative)
        {
            var candidate = Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
            var prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!candidate.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw Error("assetMetadata.pathOutsideRoot", relative, "Metadata path leaves externRoot.");
            return candidate;
        }

        private static string TargetKey(string resourceType, string rootDirectory, string pathFormat) => resourceType + "\u0000" + rootDirectory + "\u0000" + pathFormat;

        private static string Hash(byte[] bytes)
        {
            using (var sha = SHA256.Create())
            {
                return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", string.Empty).ToLowerInvariant();
            }
        }

        private static VisualBridgeIntegrationException Error(string code, string path, string message) => VisualBridgeIntegrationProfileLoader.Error(code, path, message);

        private sealed class MetadataSnapshot
        {
            public MetadataSnapshot(IReadOnlyList<JObject> files, IReadOnlyList<AssetTarget> targets)
            {
                Files = files;
                Targets = targets;
            }
            public IReadOnlyList<JObject> Files { get; }
            public IReadOnlyList<AssetTarget> Targets { get; }
        }

        private sealed class AssetTarget
        {
            public AssetTarget(string resourceType, string rootDirectory, string pathFormat)
            {
                ResourceType = resourceType;
                RootDirectory = rootDirectory;
                PathFormat = pathFormat;
                Key = TargetKey(resourceType, rootDirectory, pathFormat);
            }
            public string ResourceType { get; }
            public string RootDirectory { get; }
            public string PathFormat { get; }
            public string Key { get; }
        }
    }

    public sealed class VisualBridgeUnityAssetIndexResult
    {
        internal VisualBridgeUnityAssetIndexResult(string path, string hash, bool changed, int assetCount)
        {
            Path = path;
            Hash = hash;
            Changed = changed;
            AssetCount = assetCount;
        }
        public string Path { get; }
        public string Hash { get; }
        public bool Changed { get; }
        public int AssetCount { get; }
    }
}
