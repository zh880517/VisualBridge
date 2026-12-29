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
            EditorGUILayout.LabelField("SDK 管理", EditorStyles.boldLabel);
            settings.SdkOutputDirectory = EditorGUILayout.TextField("SDK 产物目录", settings.SdkOutputDirectory);
            settings.SdkVersion = EditorGUILayout.TextField("SDK 版本", settings.SdkVersion);
            if (GUILayout.Button("导入 SDK tgz")) ImportSdk();
            if (GUILayout.Button("导入 SDK 与内置模块产品")) ImportTools();

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("模块管理", EditorStyles.boldLabel);
            settings.ModuleSourceDirectory = EditorGUILayout.TextField("模块源码目录", settings.ModuleSourceDirectory);
            settings.ModuleBuilderDirectory = EditorGUILayout.TextField("Module Builder 目录", settings.ModuleBuilderDirectory);
            settings.ModuleOutputDirectory = EditorGUILayout.TextField("模块 bundle 产物目录", settings.ModuleOutputDirectory);
            settings.ModuleApiVersion = EditorGUILayout.TextField("Module API 版本", settings.ModuleApiVersion);
            if (GUILayout.Button("编译目标项目模块")) BuildModules(false);
            if (GUILayout.Button("检查目标项目模块")) BuildModules(true);
            if (GUILayout.Button("导入模块 bundle")) ImportModule();
            foreach (var module in settings.SelectedModules.ToArray())
                EditorGUILayout.LabelField(module.Id, (module.Enabled ? "启用" : "停用") + "  " + module.Version + "  " + module.Sha256);

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("工程路径", EditorStyles.boldLabel);
            settings.GameConfigDirectory = EditorGUILayout.TextField("游戏配置目录", settings.GameConfigDirectory);
            settings.AuthoringProjectPath = EditorGUILayout.TextField("工程配置 Project File", settings.AuthoringProjectPath);
            var issues = VisualBridgeProjectSettingsValidator.Validate(ProjectRoot(), settings);
            if (issues.Count > 0) EditorGUILayout.HelpBox(string.Join("\n", issues.Select(issue => issue.ToString()).ToArray()), MessageType.Error);
            else EditorGUILayout.HelpBox("路径校验通过。", MessageType.Info);

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("VSIX", EditorStyles.boldLabel);
            settings.VsixVersion = EditorGUILayout.TextField("VSIX 版本", settings.VsixVersion);
            if (GUILayout.Button("从 GitHub Release 安装或更新 VSIX")) InstallReleaseVsix();
            if (GUILayout.Button("安装本地 VSIX")) InstallLocalVsix();

            if (EditorGUI.EndChangeCheck()) settings.SaveSettings();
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
