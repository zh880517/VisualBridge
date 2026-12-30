using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    /// <summary>Project Settings / VisualBridge 的原生设置页与工具链操作入口。</summary>
    public sealed class VisualBridgeProjectSettingsProvider : SettingsProvider
    {
        private VisualBridgeProjectSettings settings;
        private VisualBridgeReleaseManifest manifest;
        private string status = string.Empty;

        private VisualBridgeProjectSettingsProvider(string path, SettingsScope scope) : base(path, scope) { }

        [SettingsProvider]
        public static SettingsProvider CreateProvider()
        {
            return new VisualBridgeProjectSettingsProvider("Project/VisualBridge", SettingsScope.Project)
            {
                label = "VisualBridge",
                keywords = new[] { "VisualBridge", "Toolchain", "VSIX", "SDK", "Module", "Release" },
            };
        }

        public override void OnGUI(string searchContext)
        {
            settings = VisualBridgeProjectSettings.instance;
            var oldConfigDirectory = settings.ConfigDirectory;
            var oldVisualBridgeDirectory = settings.VisualBridgeDirectory;
            EditorGUI.BeginChangeCheck();
            EditorGUILayout.LabelField("版本与更新", EditorStyles.boldLabel);
            EditorGUILayout.LabelField("Package 版本", string.IsNullOrEmpty(settings.PackageVersion) ? "未锁定" : settings.PackageVersion);
            settings.TargetVisualBridgeVersion = EditorGUILayout.TextField("目标 VisualBridge 版本", settings.TargetVisualBridgeVersion);
            settings.ReleaseRepository = EditorGUILayout.TextField("GitHub 仓库", settings.ReleaseRepository);
            settings.ReleaseChannel = (VisualBridgeReleaseChannel)EditorGUILayout.EnumPopup("Release 渠道", settings.ReleaseChannel);
            settings.ReleaseManifestUrl = EditorGUILayout.TextField("Release 清单地址", settings.ReleaseManifestUrl);
            if (GUILayout.Button("检查 Release 清单")) CheckManifest();
            if (!string.IsNullOrEmpty(status)) EditorGUILayout.HelpBox(status, MessageType.Info);
            if (manifest != null)
            {
                EditorGUILayout.LabelField("清单", manifest.version + " (" + manifest.tag + ")");
                if (GUILayout.Button("更新 Package Git revision")) UpdatePackageRevision(manifest);
            }

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("VisualBridge 目录", EditorStyles.boldLabel);
            settings.ConfigDirectory = EditorGUILayout.TextField("Config 目录", settings.ConfigDirectory);
            settings.VisualBridgeDirectory = EditorGUILayout.TextField("VisualBridge 目录", settings.VisualBridgeDirectory);
            settings.SdkVersion = EditorGUILayout.TextField("SDK 版本", settings.SdkVersion);
            if (GUILayout.Button("导入 SDK tgz")) ImportSdk();
            if (GUILayout.Button("导入 SDK 与内置模块产品")) ImportTools();

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("模块管理", EditorStyles.boldLabel);
            settings.ModuleApiVersion = EditorGUILayout.TextField("Module API 版本", settings.ModuleApiVersion);
            if (GUILayout.Button("编译目标项目模块")) BuildModules(false);
            if (GUILayout.Button("检查目标项目模块")) BuildModules(true);
            if (GUILayout.Button("导入模块 bundle")) ImportModule();
            if (GUILayout.Button("创建自定义模块…")) VisualBridgeCustomModuleCreator.Open();
            foreach (var module in settings.SelectedModules.ToArray())
                EditorGUILayout.LabelField(module.Id, (module.Enabled ? "启用" : "停用") + "  " + module.Version + "  " + module.Sha256);

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("工程路径", EditorStyles.boldLabel);
            EditorGUILayout.LabelField("Project File", settings.AuthoringProjectPath);
            EditorGUILayout.LabelField("Catalog", settings.CatalogDirectory);
            EditorGUILayout.LabelField("模块源码", settings.ModuleSourceDirectory);
            EditorGUILayout.LabelField("模块产物", settings.ModuleOutputDirectory);
            var issues = VisualBridgeProjectSettingsValidator.Validate(ProjectRoot(), settings);
            if (issues.Count > 0) EditorGUILayout.HelpBox(string.Join("\n", issues.Select(issue => issue.ToString()).ToArray()), MessageType.Error);
            else EditorGUILayout.HelpBox("路径校验通过。", MessageType.Info);

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("VSIX", EditorStyles.boldLabel);
            settings.VsixVersion = EditorGUILayout.TextField("VSIX 版本", settings.VsixVersion);
            if (GUILayout.Button("从 GitHub Release 安装或更新 VSIX")) InstallReleaseVsix();
            if (GUILayout.Button("安装本地 VSIX")) InstallLocalVsix();

            if (EditorGUI.EndChangeCheck())
            {
                if (!string.Equals(oldConfigDirectory, settings.ConfigDirectory, StringComparison.Ordinal)
                    || !string.Equals(oldVisualBridgeDirectory, settings.VisualBridgeDirectory, StringComparison.Ordinal))
                {
                    try { VisualBridgeProjectLayoutSynchronizer.Apply(ProjectRoot(), oldConfigDirectory, oldVisualBridgeDirectory, settings); }
                    catch (Exception exception) { status = "目录移动失败：" + exception.Message; }
                }
                settings.SaveSettings();
            }
        }

        private void CheckManifest()
        {
            try
            {
                var downloader = new VisualBridgeArtifactDownloader();
                manifest = string.IsNullOrWhiteSpace(settings.TargetVisualBridgeVersion)
                    ? downloader.ReadLatestManifestAsync(settings.ReleaseRepository, settings.ReleaseChannel).GetAwaiter().GetResult()
                    : downloader.ReadManifestForTagAsync(
                        settings.ReleaseRepository,
                        settings.TargetVisualBridgeVersion.StartsWith("v", StringComparison.OrdinalIgnoreCase)
                            ? settings.TargetVisualBridgeVersion
                            : "v" + settings.TargetVisualBridgeVersion).GetAwaiter().GetResult();
                status = "已读取 " + manifest.tag + "，资产数 " + manifest.assets.Count;
            }
            catch (Exception exception) { status = "读取 Release 清单失败：" + exception.Message; }
        }

        private void UpdatePackageRevision(VisualBridgeReleaseManifest release)
        {
            var asset = release.assets.FirstOrDefault(item => string.Equals(item.kind, "unityPackage", StringComparison.OrdinalIgnoreCase));
            var revision = release.tag;
            try
            {
                var manifestPath = Path.Combine(ProjectRoot(), "Packages", "manifest.json");
                using (var transaction = new VisualBridgeUpdateTransaction(ProjectRoot()))
                {
                    transaction.Backup(manifestPath);
                    transaction.Backup(Path.Combine(ProjectRoot(), "ProjectSettings", "VisualBridgeSettings.asset"));
                    var root = JObject.Parse(File.ReadAllText(manifestPath));
                    var dependencies = (JObject)root["dependencies"] ?? new JObject();
                    var url = string.IsNullOrWhiteSpace(settings.PackageGitUrl)
                        ? "https://github.com/" + settings.ReleaseRepository + ".git?path=Packages/com.kyle.visualbridge"
                        : settings.PackageGitUrl.Split('#')[0];
                    dependencies["com.kyle.visualbridge"] = url.TrimEnd('#') + "#" + revision;
                    root["dependencies"] = dependencies;
                    File.WriteAllText(manifestPath, root.ToString(Formatting.Indented) + Environment.NewLine, new System.Text.UTF8Encoding(false));
                    settings.PackageGitUrl = url;
                    settings.PackageRevision = revision;
                    settings.PackageVersion = release.version;
                    settings.SaveSettings();
                    transaction.Commit();
                }
                status = asset == null ? "Package revision 已更新。" : "Package revision 已更新，Release 也提供离线 Package 资产。";
                AssetDatabase.Refresh();
            }
            catch (Exception exception) { status = "Package 更新失败，已回滚：" + exception.Message; }
        }

        private void ImportSdk()
        {
            var path = EditorUtility.OpenFilePanel("选择 VisualBridge SDK", string.Empty, "tgz");
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                using (var transaction = new VisualBridgeUpdateTransaction(ProjectRoot()))
                {
                    new VisualBridgeSdkInstaller().Import(path, settings, transaction);
                    transaction.Commit();
                }
                status = "SDK 已导入。";
            }
            catch (Exception exception) { status = "SDK 导入失败，已回滚：" + exception.Message; }
        }

        private void ImportTools()
        {
            var path = EditorUtility.OpenFilePanel("选择 VisualBridge SDK、源码包与 Module Builder 产品", string.Empty, "zip");
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                using (var transaction = new VisualBridgeUpdateTransaction(ProjectRoot()))
                {
                    new VisualBridgeToolsInstaller().Import(path, settings, transaction);
                    transaction.Commit();
                }
                status = "SDK、内置模块源码包与 Module Builder 已导入。";
                AssetDatabase.Refresh();
            }
            catch (Exception exception) { status = "SDK 与内置模块产品导入失败，已回滚：" + exception.Message; }
        }

        private void ImportModule()
        {
            var path = EditorUtility.OpenFilePanel("选择 VisualBridge 模块", string.Empty, "js");
            if (string.IsNullOrEmpty(path)) return;
            var moduleId = Path.GetFileName(path).Replace(".vbmodule.js", string.Empty);
            try
            {
                using (var transaction = new VisualBridgeUpdateTransaction(ProjectRoot()))
                {
                    new VisualBridgeModuleInstaller().Import(path, moduleId, settings, transaction);
                    transaction.Commit();
                }
                status = "模块已导入并写入 Project File。";
                AssetDatabase.Refresh();
            }
            catch (Exception exception) { status = "模块导入失败，已回滚：" + exception.Message; }
        }

        private void BuildModules(bool checkOnly)
        {
            try
            {
                var result = new VisualBridgeModuleBuilder().Build(settings, checkOnly);
                if (!result.Succeeded) throw new InvalidOperationException((result.Error ?? string.Empty).Trim());
                status = (checkOnly ? "目标项目模块检查通过。" : "目标项目模块已编译并更新 Project File。")
                    + " Bundle 数量 " + result.Bundles.Count;
                AssetDatabase.Refresh();
            }
            catch (Exception exception) { status = "目标项目模块构建失败：" + exception.Message; }
        }

        private void InstallReleaseVsix()
        {
            var temporaryRoot = Path.Combine(Path.GetTempPath(), "VisualBridge", "vsix-" + Guid.NewGuid().ToString("N"));
            try
            {
                var release = manifest ?? new VisualBridgeArtifactDownloader().ReadLatestManifestAsync(
                    settings.ReleaseRepository,
                    settings.ReleaseChannel).GetAwaiter().GetResult();
                var asset = release.assets.FirstOrDefault(item => string.Equals(item.kind, "vsix", StringComparison.OrdinalIgnoreCase));
                if (asset == null) throw new InvalidDataException("Release 清单没有 VSIX 资产。");
                var path = new VisualBridgeArtifactDownloader().DownloadVerifiedAsync(asset, temporaryRoot).GetAwaiter().GetResult();
                new VisualBridgeVsixInstaller().InstallAsync(path).GetAwaiter().GetResult();
                settings.VsixVersion = release.version;
                settings.SaveSettings();
                status = "已从 GitHub Release 安装 VSIX " + release.version + "。";
            }
            catch (Exception exception) { status = "GitHub Release VSIX 安装失败：" + exception.Message; }
            finally
            {
                try { if (Directory.Exists(temporaryRoot)) Directory.Delete(temporaryRoot, true); }
                catch { /* 安装已完成时，临时文件清理失败不覆盖结果。 */ }
            }
        }

        private void InstallLocalVsix()
        {
            var path = EditorUtility.OpenFilePanel("选择 VisualBridge VSIX", string.Empty, "vsix");
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                new VisualBridgeVsixInstaller().InstallAsync(path).GetAwaiter().GetResult();
                status = "VSIX 已安装。多个工程若要求不同版本，请使用独立 VS Code Profile。";
            }
            catch (Exception exception) { status = "VSIX 安装失败：" + exception.Message; }
        }

        private static string ProjectRoot() => Directory.GetParent(Application.dataPath).FullName;
    }
}

namespace VisualBridge.Editor
{
    /// <summary>创建目标工程自定义模块脚手架并登记 Project File。</summary>
    public sealed class VisualBridgeCustomModuleCreator : EditorWindow
    {
        private static readonly System.Text.RegularExpressions.Regex Identifier = new System.Text.RegularExpressions.Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        private string moduleId = string.Empty;
        private string editorId = string.Empty;
        private string moduleTitle = string.Empty;
        private string message = string.Empty;

        public static void Open()
        {
            var window = GetWindow<VisualBridgeCustomModuleCreator>(true, "Create VisualBridge Module", true);
            window.minSize = new Vector2(460, 230);
            window.ShowUtility();
        }

        private void OnGUI()
        {
            EditorGUILayout.LabelField("自定义模块", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("模块会创建到 VisualBridge/Modules，最终 bundle 直接登记到 VisualBridge/Generated。", MessageType.Info);
            moduleId = EditorGUILayout.TextField("模块 ID", moduleId);
            editorId = EditorGUILayout.TextField("Editor ID", editorId);
            moduleTitle = EditorGUILayout.TextField("显示名称", moduleTitle);
            if (!string.IsNullOrEmpty(message)) EditorGUILayout.HelpBox(message, MessageType.Error);
            GUILayout.FlexibleSpace();
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("取消")) Close();
                if (GUILayout.Button("创建", GUILayout.Height(28)))
                {
                    try { Create(moduleId.Trim(), editorId.Trim(), moduleTitle.Trim()); Close(); }
                    catch (Exception exception) { message = exception.Message; }
                }
            }
        }

        private static void Create(string id, string editor, string displayTitle)
        {
            if (!Identifier.IsMatch(id) || !Identifier.IsMatch(editor) || string.IsNullOrEmpty(displayTitle)) throw new InvalidDataException("模块 ID、Editor ID 和显示名称必须有效。");
            var root = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var projectPath = Path.Combine(root, "Config", "VisualBridge.vbproject");
            if (!File.Exists(projectPath)) throw new FileNotFoundException("找不到 Config/VisualBridge.vbproject。", projectPath);
            var project = JObject.Parse(File.ReadAllText(projectPath));
            var modules = project["modules"] as JArray ?? new JArray();
            if (modules.OfType<JObject>().Any(item => string.Equals((string)item["id"], id, StringComparison.Ordinal))) throw new InvalidDataException("模块 ID 已存在：" + id);
            if (modules.OfType<JObject>().Any(item => string.Equals((string)item["id"], "visualbridge." + editor, StringComparison.Ordinal))) throw new InvalidDataException("Editor ID 已被模块占用：" + editor);
            var entry = id + ".vbmodule.js";
            var moduleRoot = Path.Combine(root, "VisualBridge", "Modules", id);
            if (Directory.Exists(moduleRoot)) throw new InvalidDataException("模块目录已存在：" + moduleRoot);
            Directory.CreateDirectory(Path.Combine(moduleRoot, "src"));
            Directory.CreateDirectory(Path.Combine(moduleRoot, "entries"));
            Directory.CreateDirectory(Path.Combine(root, "VisualBridge", "Meta", "modules"));
            Directory.CreateDirectory(Path.Combine(root, "VisualBridge", "Tools", "ModuleBuilder"));
            var utf8 = new System.Text.UTF8Encoding(false);
            File.WriteAllText(Path.Combine(moduleRoot, "README.md"), "# " + displayTitle + "\n\n模块 ID：`" + id + "`\nEditor ID：`" + editor + "`\n", utf8);
            File.WriteAllText(Path.Combine(moduleRoot, "package.json"), JsonConvert.SerializeObject(new { name = "visualbridge-module-" + id, @private = true, type = "module" }, Formatting.Indented) + Environment.NewLine, utf8);
            File.WriteAllText(Path.Combine(moduleRoot, "src", "index.ts"), "export const moduleTitle = " + JsonConvert.SerializeObject(displayTitle) + ";\n", utf8);
            File.WriteAllText(Path.Combine(moduleRoot, "entries", editor + ".ts"), "export default { id: " + JsonConvert.SerializeObject(id) + ", editor: " + JsonConvert.SerializeObject(editor) + " };\n", utf8);
            modules.Add(new JObject { ["id"] = id, ["entry"] = entry, ["typeMetadata"] = new JArray(), ["export"] = new JObject { ["formatId"] = "visualbridge." + editor + ".runtime.bytes", ["outputRoot"] = "Compiled/" + id, ["extension"] = ".bytes" } });
            project["modules"] = modules;
            File.WriteAllText(projectPath, project.ToString(Formatting.Indented) + Environment.NewLine, utf8);
            AssetDatabase.Refresh();
        }
    }

    /// <summary>移动 Config 或 VisualBridge 根目录后同步工程引用。</summary>
    internal static class VisualBridgeProjectLayoutSynchronizer
    {
        public static void Apply(string unityProjectRoot, string oldConfigDirectory, string oldVisualBridgeDirectory, VisualBridgeProjectSettings settings)
        {
            var root = Path.GetFullPath(unityProjectRoot);
            var oldConfig = Resolve(root, oldConfigDirectory);
            var oldVisualBridge = Resolve(root, oldVisualBridgeDirectory);
            var newConfig = Resolve(root, settings.ConfigDirectory);
            var newVisualBridge = Resolve(root, settings.VisualBridgeDirectory);
            MoveDirectory(oldConfig, newConfig);
            MoveDirectory(oldVisualBridge, newVisualBridge);
            Directory.CreateDirectory(newConfig);
            Directory.CreateDirectory(newVisualBridge);
            Directory.CreateDirectory(Path.Combine(newVisualBridge, "Generated"));
            UpdateProjectFile(newConfig, newVisualBridge, oldVisualBridgeDirectory, settings.VisualBridgeDirectory);
            UpdateIntegrationProfile(root, oldConfigDirectory, settings.ConfigDirectory);
            AssetDatabase.Refresh();
        }

        private static void MoveDirectory(string oldPath, string newPath)
        {
            if (string.Equals(oldPath, newPath, StringComparison.OrdinalIgnoreCase)) return;
            if (!Directory.Exists(oldPath)) return;
            if (Directory.Exists(newPath)) throw new InvalidOperationException("目标目录已存在，不能自动移动：" + newPath);
            Directory.CreateDirectory(Path.GetDirectoryName(newPath));
            Directory.Move(oldPath, newPath);
        }

        private static void UpdateProjectFile(string configPath, string visualBridgePath, string oldVisualBridgeDirectory, string newVisualBridgeDirectory)
        {
            var projectPath = Path.Combine(configPath, "VisualBridge.vbproject");
            if (!File.Exists(projectPath)) return;
            var project = JObject.Parse(File.ReadAllText(projectPath));
            project["externRoot"] = Path.GetRelativePath(Path.GetDirectoryName(projectPath), Path.Combine(visualBridgePath, "Generated")).Replace(Path.DirectorySeparatorChar, '/');
            if (project["modules"] is JArray modules)
                foreach (var module in modules.OfType<JObject>())
                    RewriteMetadataPaths(module["typeMetadata"] as JArray, oldVisualBridgeDirectory, newVisualBridgeDirectory);
            RewriteMetadataPaths(project["typeMetadata"] as JArray, oldVisualBridgeDirectory, newVisualBridgeDirectory);
            File.WriteAllText(projectPath, project.ToString(Formatting.Indented) + Environment.NewLine, new System.Text.UTF8Encoding(false));
        }

        private static void RewriteMetadataPaths(JArray metadata, string oldRoot, string newRoot)
        {
            if (metadata == null) return;
            var oldPrefix = oldRoot.Trim('/').Replace('\\', '/') + "/";
            var newPrefix = newRoot.Trim('/').Replace('\\', '/') + "/";
            foreach (var item in metadata.OfType<JObject>())
            {
                var path = (string)item["path"];
                if (path != null && path.StartsWith(oldPrefix, StringComparison.OrdinalIgnoreCase)) item["path"] = newPrefix + path.Substring(oldPrefix.Length);
            }
        }

        private static void UpdateIntegrationProfile(string root, string oldConfig, string newConfig)
        {
            var profilePath = Path.Combine(root, "ProjectSettings", "VisualBridgeIntegration.json");
            if (!File.Exists(profilePath)) return;
            var profile = JObject.Parse(File.ReadAllText(profilePath));
            profile["authoringProject"] = newConfig.Trim('/').Replace('\\', '/') + "/VisualBridge.vbproject";
            if (profile["catalogExports"] is JArray exports)
                foreach (var export in exports.OfType<JObject>())
                    if (export["output"] != null) export["output"] = newConfig.Trim('/').Replace('\\', '/') + "/Catalog/" + Path.GetFileName((string)export["output"]);
            File.WriteAllText(profilePath, profile.ToString(Formatting.Indented) + Environment.NewLine, new System.Text.UTF8Encoding(false));
        }

        private static string Resolve(string root, string relative)
        {
            if (string.IsNullOrWhiteSpace(relative) || Path.IsPathRooted(relative) || relative.Contains("\\") || relative.Contains("..")) throw new InvalidDataException("目录必须是工程根内的规范相对路径。");
            return Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
        }
    }
}
