using System;
using System.Collections.Generic;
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
            if (!File.Exists(archivePath)) throw new FileNotFoundException("VisualBridge 工具产品不存在。", archivePath);
            var root = ProjectRoot();
            var visualBridgeRoot = Path.GetFullPath(Path.Combine(root, settings.VisualBridgeDirectory.Replace('/', Path.DirectorySeparatorChar)));
            if (!IsInside(root, visualBridgeRoot)) throw new InvalidDataException("VisualBridge 目录必须位于 Unity 工程内。");
            using (var archive = ZipFile.OpenRead(archivePath))
            {
                foreach (var entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    var normalized = entry.FullName.Replace('\\', '/');
                    if (!normalized.StartsWith("Sdk/", StringComparison.Ordinal)
                        && !normalized.StartsWith("Modules/", StringComparison.Ordinal)
                        && !normalized.StartsWith("ModuleSources/", StringComparison.Ordinal)
                        && !normalized.StartsWith("ModuleBuilder/", StringComparison.Ordinal))
                        throw new InvalidDataException("产品压缩包只能包含 Sdk、Modules、ModuleSources 和 ModuleBuilder 目录。");
                    if (normalized.IndexOf("../", StringComparison.Ordinal) >= 0 || normalized.StartsWith("/", StringComparison.Ordinal))
                        throw new InvalidDataException("产品压缩包包含越界路径。");
                    var targetRelative = normalized.StartsWith("Modules/", StringComparison.Ordinal)
                        ? Path.Combine("Generated", normalized.Substring("Modules/".Length))
                        : Path.Combine("Tools", normalized);
                    var target = Path.GetFullPath(Path.Combine(visualBridgeRoot, targetRelative.Replace('/', Path.DirectorySeparatorChar)));
                    if (!IsInside(visualBridgeRoot, target)) throw new InvalidDataException("产品压缩包包含越界路径。");
                    transaction.Backup(target);
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (var input = entry.Open()) using (var output = File.Create(target)) input.CopyTo(output);
                }
            }
            settings.SaveSettings();
            return visualBridgeRoot;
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
    /// <summary>在目标项目中调用外部 Module Builder，并把生成的 Bundle 绑定到 Project File。</summary>
    public sealed class VisualBridgeModuleBuildResult
    {
        internal VisualBridgeModuleBuildResult(int exitCode, string output, string error, IReadOnlyList<string> bundles)
        {
            ExitCode = exitCode;
            Output = output;
            Error = error;
            Bundles = bundles;
        }

        public int ExitCode { get; }
        public string Output { get; }
        public string Error { get; }
        public IReadOnlyList<string> Bundles { get; }
        public bool Succeeded => ExitCode == 0 && Bundles.Count > 0;
    }

    public sealed class VisualBridgeModuleBuilder
    {
        private static readonly string[] RequiredEditors = { "graph", "entity", "structured", "table" };

        public VisualBridgeModuleBuildResult Build(VisualBridgeProjectSettings settings, bool checkOnly = false)
        {
            if (settings == null) throw new ArgumentNullException(nameof(settings));
            var root = ProjectRoot();
            var issues = VisualBridgeProjectSettingsValidator.Validate(root, settings);
            if (issues.Count > 0) throw new InvalidDataException(string.Join("\n", issues.Select(issue => issue.ToString()).ToArray()));

            var sourceRoot = Resolve(root, settings.ModuleSourceDirectory);
            var outputRoot = Resolve(root, settings.ModuleOutputDirectory);
            var builderRoot = Resolve(root, settings.ModuleBuilderDirectory);
            var script = FindBuilderScript(builderRoot);
            if (script == null) throw new FileNotFoundException("Module Builder 入口不存在。", builderRoot);
            if (!Directory.Exists(sourceRoot)) throw new DirectoryNotFoundException("模块源码目录不存在: " + sourceRoot);
            Directory.CreateDirectory(outputRoot);

            var node = Environment.GetEnvironmentVariable("VISUALBRIDGE_NODE");
            if (string.IsNullOrWhiteSpace(node)) node = "node";
            var arguments = Quote(script) + " --source-root " + Quote(sourceRoot) + " --output " + Quote(outputRoot) + " --no-distribute";
            if (checkOnly) arguments += " --check";
            var info = new ProcessStartInfo
            {
                FileName = node,
                Arguments = arguments,
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            using (var process = Process.Start(info))
            {
                if (process == null) throw new InvalidOperationException("无法启动 Module Builder。");
                var output = process.StandardOutput.ReadToEnd();
                var error = process.StandardError.ReadToEnd();
                process.WaitForExit();
                if (process.ExitCode != 0) return new VisualBridgeModuleBuildResult(process.ExitCode, output, error, Array.Empty<string>());
                var bundles = RequiredEditors.Select(editor => Path.Combine(outputRoot, editor + ".vbmodule.js"))
                    .Where(File.Exists).ToArray();
                if (bundles.Length != RequiredEditors.Length)
                    return new VisualBridgeModuleBuildResult(2, output, error + "\nModule Builder 未生成全部四域 Bundle。", bundles);
                if (!checkOnly) UpdateProjectFile(settings, outputRoot, bundles);
                return new VisualBridgeModuleBuildResult(0, output, error, bundles);
            }
        }

        private static void UpdateProjectFile(VisualBridgeProjectSettings settings, string outputRoot, IReadOnlyList<string> bundles)
        {
            var root = ProjectRoot();
            var projectPath = Path.Combine(root, settings.AuthoringProjectPath.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(projectPath)) throw new FileNotFoundException("Authoring Project File 不存在。", projectPath);
            var authoringRoot = Path.GetDirectoryName(Path.GetFullPath(projectPath));
            var externRootPath = Path.GetDirectoryName(outputRoot);
            var externRoot = Relative(authoringRoot, externRootPath);
            var document = JObject.Parse(File.ReadAllText(projectPath));
            var modules = document["modules"] as JArray ?? new JArray();
            foreach (var bundle in bundles)
            {
                var editor = Path.GetFileName(bundle).Replace(".vbmodule.js", string.Empty);
                var id = "visualbridge." + editor;
                var entry = Path.GetFileName(bundle);
                var item = modules.OfType<JObject>().FirstOrDefault(value => string.Equals((string)value["id"], id, StringComparison.Ordinal));
                if (item == null) { item = new JObject(); modules.Add(item); }
                item["id"] = id;
                item["entry"] = entry;
                item["hash"] = "sha256:" + VisualBridgeArtifactDownloader.Sha256(bundle);
                item["typeMetadata"] = item["typeMetadata"] as JArray ?? new JArray();
                var export = item["export"] as JObject ?? new JObject();
                export["formatId"] = export.Value<string>("formatId") ?? ("visualbridge." + editor + ".runtime.bytes");
                export["outputRoot"] = export.Value<string>("outputRoot") ?? ("Compiled/" + editor);
                export["extension"] = export.Value<string>("extension") ?? ".bytes";
                item["export"] = export;
                var selected = settings.SelectedModules.FirstOrDefault(value => string.Equals(value.Id, id, StringComparison.Ordinal));
                if (selected == null) { selected = new VisualBridgeModuleSelection { Id = id }; settings.SelectedModules.Add(selected); }
                selected.Entry = entry;
                selected.Sha256 = (string)item["hash"];
                selected.Enabled = true;
            }
            document["externRoot"] = externRoot;
            document["modules"] = modules;
            File.WriteAllText(projectPath, document.ToString(Newtonsoft.Json.Formatting.Indented) + Environment.NewLine, new UTF8Encoding(false));
            settings.SaveSettings();
        }

        private static string FindBuilderScript(string root)
        {
            var direct = Path.Combine(root, "build.mjs");
            if (File.Exists(direct)) return direct;
            var nested = Path.Combine(root, "scripts", "build.mjs");
            return File.Exists(nested) ? nested : null;
        }

        private static string ProjectRoot() => Directory.GetParent(Application.dataPath).FullName;
        private static string Resolve(string root, string relative) => Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
        private static string Relative(string root, string path) => Path.GetRelativePath(root, path).Replace('\\', '/');
        private static string Quote(string value) => "\"" + value.Replace("\"", "\\\"") + "\"";
    }
}
