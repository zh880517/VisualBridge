using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    public sealed class VisualBridgeSdkInstaller
    {
        public string Import(string archivePath, VisualBridgeProjectSettings settings, VisualBridgeUpdateTransaction transaction)
        {
            if (!File.Exists(archivePath)) throw new FileNotFoundException("SDK 资产不存在。", archivePath);
            var destination = Resolve(ProjectRoot(), settings.SdkOutputDirectory);
            Directory.CreateDirectory(destination);
            var target = Path.Combine(destination, Path.GetFileName(archivePath));
            transaction.Backup(target);
            transaction.Backup(Path.Combine(ProjectRoot(), "ProjectSettings", "VisualBridgeSettings.asset"));
            File.Copy(archivePath, target, true);
            var unpacked = Path.Combine(transaction.TemporaryDirectory, "sdk-" + Guid.NewGuid().ToString("N"));
            ExtractTgz(target, unpacked);
            foreach (var file in Directory.GetFiles(unpacked, "*", SearchOption.AllDirectories))
            {
                var relative = file.Substring(unpacked.Length).TrimStart(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                var destinationFile = Path.Combine(destination, relative);
                transaction.Backup(destinationFile);
                Directory.CreateDirectory(Path.GetDirectoryName(destinationFile));
                File.Copy(file, destinationFile, true);
            }
            settings.SdkVersion = VersionFromFileName(target, settings.SdkVersion);
            settings.SaveSettings();
            return target;
        }

        private static string ProjectRoot() => Directory.GetParent(Application.dataPath).FullName;
        private static string Resolve(string root, string relative) => Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
        private static string VersionFromFileName(string path, string fallback)
        {
            var name = Path.GetFileNameWithoutExtension(Path.GetFileNameWithoutExtension(path));
            var dash = name.LastIndexOf('-');
            return dash >= 0 && dash + 1 < name.Length ? name.Substring(dash + 1) : fallback;
        }

        private static void ExtractTgz(string archivePath, string destination)
        {
            Directory.CreateDirectory(destination);
            using (var input = File.OpenRead(archivePath))
            using (var gzip = new GZipStream(input, CompressionMode.Decompress))
            {
                var header = new byte[512];
                while (ReadExactly(gzip, header, 0, header.Length) == header.Length)
                {
                    if (header.All(value => value == 0)) break;
                    var name = ReadTarString(header, 0, 100);
                    var sizeText = ReadTarString(header, 124, 12).Trim();
                    var size = string.IsNullOrEmpty(sizeText) ? 0L : Convert.ToInt64(sizeText, 8);
                    var type = header[156];
                    if (name.Length > 0 && (type == 0 || type == (byte)'7'))
                    {
                        var relative = name.StartsWith("package/", StringComparison.Ordinal) ? name.Substring(8) : name;
                        var target = Path.GetFullPath(Path.Combine(destination, relative.Replace('/', Path.DirectorySeparatorChar)));
                        var prefix = Path.GetFullPath(destination).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                        if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("SDK tgz 包含越界路径。");
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        using (var output = File.Create(target)) CopyExactly(gzip, output, size);
                    }
                    else
                    {
                        SkipExactly(gzip, size);
                    }
                    var padding = (512 - (size % 512)) % 512;
                    SkipExactly(gzip, padding);
                }
            }
        }

        private static string ReadTarString(byte[] header, int offset, int length)
        {
            var end = offset;
            while (end < offset + length && header[end] != 0) end++;
            return Encoding.UTF8.GetString(header, offset, end - offset);
        }

        private static int ReadExactly(Stream input, byte[] buffer, int offset, int count)
        {
            var total = 0;
            while (total < count)
            {
                var read = input.Read(buffer, offset + total, count - total);
                if (read == 0) break;
                total += read;
            }
            return total;
        }

        private static void CopyExactly(Stream input, Stream output, long count)
        {
            var buffer = new byte[81920];
            while (count > 0)
            {
                var read = input.Read(buffer, 0, (int)Math.Min(buffer.Length, count));
                if (read == 0) throw new InvalidDataException("SDK tgz 提前结束。");
                output.Write(buffer, 0, read);
                count -= read;
            }
        }

        private static void SkipExactly(Stream input, long count)
        {
            var buffer = new byte[81920];
            while (count > 0)
            {
                var read = input.Read(buffer, 0, (int)Math.Min(buffer.Length, count));
                if (read == 0) throw new InvalidDataException("SDK tgz 提前结束。");
                count -= read;
            }
        }
    }

    public sealed class VisualBridgeToolsInstaller
    {
        public string Import(string archivePath, VisualBridgeProjectSettings settings, VisualBridgeUpdateTransaction transaction)
        {
            if (!File.Exists(archivePath)) throw new FileNotFoundException("SDK 与内置模块产品不存在。", archivePath);
            var sdkDirectory = Path.GetFullPath(Path.Combine(ProjectRoot(), settings.SdkOutputDirectory.Replace('/', Path.DirectorySeparatorChar)));
            var productRoot = Path.GetDirectoryName(sdkDirectory);
            if (string.IsNullOrEmpty(productRoot)) throw new InvalidDataException("无法计算产品目录。");
            using (var archive = ZipFile.OpenRead(archivePath))
            {
                foreach (var entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    var normalized = entry.FullName.Replace('\\', '/');
                    if (!normalized.StartsWith("Sdk/", StringComparison.Ordinal) && !normalized.StartsWith("Modules/", StringComparison.Ordinal))
                        throw new InvalidDataException("产品压缩包只能包含 Sdk/ 和 Modules/ 目录。");
                    if (normalized.IndexOf("../", StringComparison.Ordinal) >= 0 || normalized.StartsWith("/", StringComparison.Ordinal))
                        throw new InvalidDataException("产品压缩包包含越界路径。");
                    var target = Path.GetFullPath(Path.Combine(productRoot, normalized.Replace('/', Path.DirectorySeparatorChar)));
                    if (!IsInside(productRoot, target)) throw new InvalidDataException("产品压缩包包含越界路径。");
                    transaction.Backup(target);
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var input = entry.Open()) using (var output = File.Create(target)) input.CopyTo(output);
                }
            }
            settings.SaveSettings();
            return productRoot;
        }

        private static string ProjectRoot() => Directory.GetParent(Application.dataPath).FullName;
        private static bool IsInside(string root, string candidate)
        {
            var canonicalRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var canonicalCandidate = Path.GetFullPath(candidate).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return string.Equals(canonicalRoot, canonicalCandidate, StringComparison.OrdinalIgnoreCase)
                || canonicalCandidate.StartsWith(canonicalRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        }
    }

    public sealed class VisualBridgeModuleInstaller
    {
        public string Import(string bundlePath, string moduleId, VisualBridgeProjectSettings settings, VisualBridgeUpdateTransaction transaction)
        {
            if (!File.Exists(bundlePath)) throw new FileNotFoundException("模块 bundle 不存在。", bundlePath);
            if (string.IsNullOrWhiteSpace(moduleId)) throw new ArgumentException("模块 ID 不能为空。", nameof(moduleId));
            if (!bundlePath.EndsWith(".vbmodule.js", StringComparison.Ordinal)) throw new InvalidDataException("模块入口必须以 .vbmodule.js 结尾。");
            var root = ProjectRoot();
            var destinationRoot = Path.GetFullPath(Path.Combine(root, settings.ModuleOutputDirectory.Replace('/', Path.DirectorySeparatorChar)));
            var authoringRoot = Path.GetDirectoryName(Path.GetFullPath(Path.Combine(root, settings.AuthoringProjectPath.Replace('/', Path.DirectorySeparatorChar))));
            var target = Path.Combine(destinationRoot, Path.GetFileName(bundlePath));
            if (!IsInside(root, destinationRoot)) throw new InvalidDataException("模块产物目录必须位于 Unity 工程内。");
            Directory.CreateDirectory(destinationRoot);
            transaction.ReplaceFile(bundlePath, target);
            var hash = VisualBridgeArtifactDownloader.Sha256(target);
            var selected = settings.SelectedModules.FirstOrDefault(item => string.Equals(item.Id, moduleId, StringComparison.Ordinal));
            if (selected == null) { selected = new VisualBridgeModuleSelection { Id = moduleId }; settings.SelectedModules.Add(selected); }
            var externRoot = Path.GetDirectoryName(destinationRoot);
            if (string.IsNullOrEmpty(externRoot) || string.IsNullOrEmpty(authoringRoot))
                throw new InvalidDataException("无法计算 externRoot。");
            selected.Entry = Relative(externRoot, target);
            selected.Sha256 = "sha256:" + hash;
            selected.Enabled = true;
            transaction.Backup(Path.Combine(root, "ProjectSettings", "VisualBridgeSettings.asset"));
            var projectPath = Path.GetFullPath(Path.Combine(root, settings.AuthoringProjectPath.Replace('/', Path.DirectorySeparatorChar)));
            transaction.Backup(projectPath);
            settings.SaveSettings();
            UpdateProjectFile(settings, moduleId, Relative(authoringRoot, externRoot), selected.Entry, selected.Sha256);
            return target;
        }

        private static void UpdateProjectFile(VisualBridgeProjectSettings settings, string moduleId, string externRoot, string entry, string hash)
        {
            var root = ProjectRoot();
            var projectPath = Path.GetFullPath(Path.Combine(root, settings.AuthoringProjectPath.Replace('/', Path.DirectorySeparatorChar)));
            if (!File.Exists(projectPath)) return;
            var document = JObject.Parse(File.ReadAllText(projectPath));
            var modules = document["modules"] as JArray ?? new JArray();
            var existing = modules.OfType<JObject>().FirstOrDefault(item => string.Equals((string)item["id"], moduleId, StringComparison.Ordinal));
            if (existing == null) { existing = new JObject(); modules.Add(existing); }
            existing["id"] = moduleId;
            existing["entry"] = entry.Replace('\\', '/');
            existing["hash"] = hash.StartsWith("sha256:", StringComparison.Ordinal) ? hash : "sha256:" + hash;
            existing["typeMetadata"] = existing["typeMetadata"] as JArray ?? new JArray();
            var export = existing["export"] as JObject ?? new JObject();
            export["formatId"] = export.Value<string>("formatId") ?? DefaultFormatId(moduleId);
            export["outputRoot"] = export.Value<string>("outputRoot") ?? ("Compiled/" + moduleId.Replace('.', '/'));
            export["extension"] = export.Value<string>("extension") ?? ".bytes";
            existing["export"] = export;
            document["externRoot"] = externRoot.Replace('\\', '/');
            document["typeMetadata"] = document["typeMetadata"] as JArray ?? new JArray();
            document["modules"] = modules;
            File.WriteAllText(projectPath, document.ToString(Newtonsoft.Json.Formatting.Indented) + Environment.NewLine, new UTF8Encoding(false));
        }

        private static string DefaultFormatId(string moduleId)
        {
            var suffix = moduleId.StartsWith("visualbridge.", StringComparison.Ordinal)
                ? moduleId.Substring("visualbridge.".Length)
                : moduleId;
            return "visualbridge." + suffix + ".runtime.bytes";
        }

        private static string ProjectRoot() => Directory.GetParent(Application.dataPath).FullName;
        private static string Relative(string root, string path) => Path.GetRelativePath(root, path).Replace('\\', '/');
        private static bool IsInside(string root, string candidate)
        {
            var canonicalRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var canonicalCandidate = Path.GetFullPath(candidate).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return string.Equals(canonicalRoot, canonicalCandidate, StringComparison.OrdinalIgnoreCase)
                || canonicalCandidate.StartsWith(canonicalRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        }
    }

    public sealed class VisualBridgeVsixInstaller
    {
        public Task InstallAsync(string vsixPath, string codeCli = null)
        {
            if (!File.Exists(vsixPath)) throw new FileNotFoundException("VSIX 资产不存在。", vsixPath);
            return Task.Run(() =>
            {
                var executable = string.IsNullOrWhiteSpace(codeCli) ? Environment.GetEnvironmentVariable("CODE_CLI") ?? "code" : codeCli;
                var info = new ProcessStartInfo
                {
                    FileName = executable,
                    Arguments = "--install-extension \"" + vsixPath.Replace("\"", "\\\"") + "\" --force",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                };
                using (var process = Process.Start(info))
                {
                    var output = process.StandardOutput.ReadToEnd();
                    var error = process.StandardError.ReadToEnd();
                    process.WaitForExit();
                    if (process.ExitCode != 0) throw new InvalidOperationException("VSIX 安装失败：" + error + output);
                }
            });
        }
    }
}
