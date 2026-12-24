using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor
{
    [Serializable]
    public sealed class VisualBridgeReleaseAsset
    {
        public string kind;
        public string id;
        public string version;
        public string url;
        public string sha256;
        public string fileName;
        public string moduleApiVersion;
        public string sdkVersion;
    }

    [Serializable]
    public sealed class VisualBridgeReleaseManifest
    {
        public int formatVersion;
        public string version;
        public string tag;
        public string unityVersion;
        public string protocolContractVersion;
        public string moduleApiVersion;
        public string sdkVersion;
        public List<VisualBridgeReleaseAsset> assets = new List<VisualBridgeReleaseAsset>();

        public static VisualBridgeReleaseManifest Parse(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) throw new InvalidDataException("Release 清单为空。");
            var root = JObject.Parse(json);
            var manifest = root.ToObject<VisualBridgeReleaseManifest>();
            if (manifest == null || manifest.formatVersion <= 0 || string.IsNullOrWhiteSpace(manifest.version) || string.IsNullOrWhiteSpace(manifest.tag))
                throw new InvalidDataException("Release 清单缺少 formatVersion、version 或 tag。");
            if (manifest.assets == null || manifest.assets.Count == 0) throw new InvalidDataException("Release 清单没有 assets。");
            foreach (var asset in manifest.assets)
            {
                if (asset == null || string.IsNullOrWhiteSpace(asset.kind) || string.IsNullOrWhiteSpace(asset.url) || !IsSha256(asset.sha256))
                    throw new InvalidDataException("Release 清单中的资产必须包含 kind、url 和 sha256。");
                if (!Uri.TryCreate(asset.url, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
                    throw new InvalidDataException("Release 资产 URL 必须是 HTTP(S)。");
            }
            return manifest;
        }

        public VisualBridgeReleaseCompatibility CheckCompatibility(string unityVersion, string protocolVersion, string moduleApiVersion)
        {
            var issues = new List<string>();
            if (!string.IsNullOrWhiteSpace(this.unityVersion) && !string.IsNullOrWhiteSpace(unityVersion)
                && !unityVersion.StartsWith(this.unityVersion, StringComparison.Ordinal)
                && !this.unityVersion.StartsWith(unityVersion, StringComparison.Ordinal))
                issues.Add("Unity 版本不匹配。");
            if (!string.IsNullOrWhiteSpace(protocolContractVersion) && !string.IsNullOrWhiteSpace(protocolVersion) && !string.Equals(protocolContractVersion, protocolVersion, StringComparison.Ordinal))
                issues.Add("Protocol Contract 版本不匹配。");
            if (!string.IsNullOrWhiteSpace(this.moduleApiVersion) && !string.IsNullOrWhiteSpace(moduleApiVersion) && !string.Equals(this.moduleApiVersion, moduleApiVersion, StringComparison.Ordinal))
                issues.Add("Module API 版本不匹配。");
            return new VisualBridgeReleaseCompatibility(issues);
        }

        private static bool IsSha256(string value)
        {
            var normalized = value ?? string.Empty;
            if (normalized.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase)) normalized = normalized.Substring(7);
            return normalized.Length == 64 && normalized.All(Uri.IsHexDigit);
        }
    }

    public sealed class VisualBridgeReleaseCompatibility
    {
        internal VisualBridgeReleaseCompatibility(IReadOnlyList<string> issues) { Issues = issues; }
        public IReadOnlyList<string> Issues { get; }
        public bool IsCompatible => Issues.Count == 0;
    }

    public sealed class VisualBridgeArtifactDownloader
    {
        private readonly HttpClient client;
        public VisualBridgeArtifactDownloader(HttpClient client = null) { this.client = client ?? new HttpClient(); }

        public async Task<VisualBridgeReleaseManifest> ReadManifestAsync(string manifestUrl, CancellationToken cancellationToken = default(CancellationToken))
        {
            using (var response = await client.GetAsync(manifestUrl, cancellationToken).ConfigureAwait(false))
            {
                response.EnsureSuccessStatusCode();
                return VisualBridgeReleaseManifest.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
            }
        }

        public Task<VisualBridgeReleaseManifest> ReadManifestForTagAsync(string repository, string tag, CancellationToken cancellationToken = default(CancellationToken))
        {
            if (string.IsNullOrWhiteSpace(repository) || string.IsNullOrWhiteSpace(tag)) throw new ArgumentException("Release repository 和 tag 不能为空。");
            var url = "https://github.com/" + repository.Trim('/') + "/releases/download/" + Uri.EscapeDataString(tag) + "/visualbridge-release.json";
            return ReadManifestAsync(url, cancellationToken);
        }

        public async Task<VisualBridgeReleaseManifest> ReadLatestManifestAsync(string repository, VisualBridgeReleaseChannel channel, CancellationToken cancellationToken = default(CancellationToken))
        {
            if (channel == VisualBridgeReleaseChannel.Stable)
                return await ReadManifestAsync("https://github.com/" + repository.Trim('/') + "/releases/latest/download/visualbridge-release.json", cancellationToken).ConfigureAwait(false);
            using (var request = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/" + repository.Trim('/') + "/releases?per_page=20"))
            {
                request.Headers.UserAgent.ParseAdd("VisualBridge-Unity-Toolchain");
                using (var response = await client.SendAsync(request, cancellationToken).ConfigureAwait(false))
                {
                    response.EnsureSuccessStatusCode();
                    var releases = JArray.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                    foreach (var release in releases.OfType<JObject>())
                    {
                        if (release.Value<bool?>("draft") == true || release.Value<bool?>("prerelease") != true) continue;
                        var asset = (release["assets"] as JArray)?.OfType<JObject>().FirstOrDefault(item => string.Equals((string)item["name"], "visualbridge-release.json", StringComparison.Ordinal));
                        var url = (string)asset?["browser_download_url"];
                        if (!string.IsNullOrWhiteSpace(url)) return await ReadManifestAsync(url, cancellationToken).ConfigureAwait(false);
                    }
                }
            }
            throw new InvalidDataException("没有可用的预发布 Release 清单。");
        }

        public async Task<string> DownloadVerifiedAsync(VisualBridgeReleaseAsset asset, string directory, CancellationToken cancellationToken = default(CancellationToken))
        {
            Directory.CreateDirectory(directory);
            var fileName = string.IsNullOrWhiteSpace(asset.fileName) ? Path.GetFileName(new Uri(asset.url).AbsolutePath) : asset.fileName;
            if (string.IsNullOrWhiteSpace(fileName) || fileName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) throw new InvalidDataException("Release 资产文件名无效。");
            var temp = Path.Combine(directory, fileName + ".download");
            var target = Path.Combine(directory, fileName);
            using (var response = await client.GetAsync(asset.url, HttpCompletionOption.ResponseHeadersRead, cancellationToken).ConfigureAwait(false))
            {
                response.EnsureSuccessStatusCode();
                using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                using (var output = File.Create(temp)) await input.CopyToAsync(output).ConfigureAwait(false);
            }
            var actual = Sha256(temp);
            var expected = asset.sha256.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase) ? asset.sha256.Substring(7) : asset.sha256;
            if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
            {
                File.Delete(temp);
                throw new InvalidDataException("Release 资产 SHA-256 校验失败。");
            }
            if (File.Exists(target)) File.Delete(target);
            File.Move(temp, target);
            return target;
        }

        public static string Sha256(string path)
        {
            using (var stream = File.OpenRead(path)) using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", string.Empty).ToLowerInvariant();
        }
    }

    /// <summary>跨 SDK、模块、Project Settings 和 Project File 的文件事务。</summary>
    public sealed class VisualBridgeUpdateTransaction : IDisposable
    {
        private readonly string root;
        private readonly string backupRoot;
        private readonly Dictionary<string, string> backups = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        private bool committed;

        public VisualBridgeUpdateTransaction(string projectRoot)
        {
            root = Path.Combine(projectRoot, "Library", "VisualBridge", "Toolchain");
            backupRoot = Path.Combine(root, "backups", DateTime.UtcNow.ToString("yyyyMMddTHHmmssfffZ"));
            Directory.CreateDirectory(backupRoot);
        }

        public string TemporaryDirectory
        {
            get
            {
                var path = Path.Combine(root, "tmp");
                Directory.CreateDirectory(path);
                return path;
            }
        }

        public void Backup(string path)
        {
            if (string.IsNullOrWhiteSpace(path) || backups.ContainsKey(path)) return;
            if (!File.Exists(path)) { backups[path] = null; return; }
            var backup = Path.Combine(backupRoot, backups.Count.ToString("D4") + "-" + Path.GetFileName(path));
            Directory.CreateDirectory(Path.GetDirectoryName(backup));
            File.Copy(path, backup, true);
            backups[path] = backup;
        }

        public void ReplaceFile(string source, string target)
        {
            Backup(target);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            var temp = target + ".vbtmp";
            File.Copy(source, temp, true);
            if (File.Exists(target)) File.Replace(temp, target, null); else File.Move(temp, target);
        }

        public void Commit() { committed = true; }

        public void Rollback()
        {
            foreach (var item in backups)
            {
                try
                {
                    if (item.Value == null) { if (File.Exists(item.Key)) File.Delete(item.Key); }
                    else { Directory.CreateDirectory(Path.GetDirectoryName(item.Key)); File.Copy(item.Value, item.Key, true); }
                }
                catch { }
            }
        }

        public void Dispose()
        {
            if (!committed) Rollback();
        }
    }
}
