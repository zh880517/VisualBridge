using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor
{
    public sealed class VisualBridgePackageReference
    {
        public const string PackageName = "com.kyle.visualbridge";
        public string RepositoryUrl { get; private set; }
        public string Revision { get; private set; }
        public string Value => RepositoryUrl + "#" + Revision;

        public static VisualBridgePackageReference Parse(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) throw new InvalidDataException("VisualBridge Package Git URL 不能为空。");
            var hash = value.LastIndexOf('#');
            if (hash <= 0 || hash == value.Length - 1) throw new InvalidDataException("Package Git URL 必须固定到 tag 或完整 commit。");
            var repository = value.Substring(0, hash);
            var revision = value.Substring(hash + 1);
            if (!repository.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase) || !repository.EndsWith(".git?path=Packages/com.kyle.visualbridge", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Package Git URL 必须指向 GitHub 仓库的 Packages/com.kyle.visualbridge 子目录。");
            if (string.Equals(revision, "main", StringComparison.OrdinalIgnoreCase) || string.Equals(revision, "master", StringComparison.OrdinalIgnoreCase) || revision.Contains("/"))
                throw new InvalidDataException("正式工程不得使用浮动分支作为 Package revision。");
            if (!(revision.StartsWith("v", StringComparison.OrdinalIgnoreCase) || IsCommit(revision)))
                throw new InvalidDataException("Package revision 必须是 Release tag 或至少 7 位十六进制 commit。");
            return new VisualBridgePackageReference { RepositoryUrl = repository, Revision = revision };
        }

        public static VisualBridgePackageReference FromRelease(string repository, string tag)
        {
            if (string.IsNullOrWhiteSpace(repository) || string.IsNullOrWhiteSpace(tag)) throw new ArgumentException("Release repository 和 tag 不能为空。");
            return Parse("https://github.com/" + repository.TrimEnd('/') + ".git?path=Packages/com.kyle.visualbridge#" + tag);
        }

        public static VisualBridgePackageReference ReadFromManifest(string unityProjectRoot)
        {
            var path = Path.Combine(unityProjectRoot, "Packages", "manifest.json");
            var root = JObject.Parse(File.ReadAllText(path));
            var value = (string)((JObject)root["dependencies"])?[PackageName];
            return Parse(value);
        }

        private static bool IsCommit(string value)
        {
            if (value.Length < 7 || value.Length > 64) return false;
            foreach (var character in value) if (!Uri.IsHexDigit(character)) return false;
            return true;
        }
    }
}
