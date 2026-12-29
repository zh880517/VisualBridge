using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace VisualBridge.Editor
{
    /// <summary>
    /// 工具链设置的工程级资产。Integration Profile 仍由
    /// <see cref="VisualBridgeIntegrationProfileLoader"/> 负责读取，本资产只保存选择和路径。
    /// </summary>
    [FilePath(FilePath, FilePathAttribute.Location.ProjectFolder)]
    public sealed class VisualBridgeProjectSettings : ScriptableSingleton<VisualBridgeProjectSettings>
    {
        public const string FilePath = "ProjectSettings/VisualBridgeSettings.asset";
        public const int CurrentFormatVersion = 1;
        public const string DefaultReleaseRepository = "zh880517/VisualBridge";
        public const string DefaultAuthoringDirectory = "VisualBridgeAuthoring";
        public const string DefaultAuthoringProject = "VisualBridgeAuthoring/VisualBridge.vbproject";
        public const string DefaultModuleOutputDirectory = "VisualBridgeExtensions/Generated/Modules";
        public const string DefaultModuleSourceDirectory = "VisualBridgeExtensions/ModuleSources";
        public const string DefaultModuleBuilderDirectory = "VisualBridgeExtensions/ModuleBuilder";
        public const string DefaultSdkOutputDirectory = "VisualBridgeExtensions/Sdk";
        public const string DefaultReleaseManifestUrl = "https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json";

        [SerializeField] private int formatVersion = CurrentFormatVersion;
        [SerializeField] private string releaseRepository = DefaultReleaseRepository;
        [SerializeField] private VisualBridgeReleaseChannel releaseChannel = VisualBridgeReleaseChannel.Stable;
        [SerializeField] private string releaseManifestUrl = DefaultReleaseManifestUrl;
        [SerializeField] private string targetVisualBridgeVersion = string.Empty;
        [SerializeField] private string packageVersion = string.Empty;
        [SerializeField] private string packageGitUrl = string.Empty;
        [SerializeField] private string packageRevision = string.Empty;
        [SerializeField] private string vsixVersion = string.Empty;
        [SerializeField] private string protocolContractVersion = string.Empty;
        [SerializeField] private string moduleApiVersion = string.Empty;
        [SerializeField] private string sdkVersion = string.Empty;
        [SerializeField] private string sdkOutputDirectory = DefaultSdkOutputDirectory;
        [SerializeField] private string moduleOutputDirectory = DefaultModuleOutputDirectory;
        [SerializeField] private string moduleSourceDirectory = DefaultModuleSourceDirectory;
        [SerializeField] private string moduleBuilderDirectory = DefaultModuleBuilderDirectory;
        [SerializeField] private string gameConfigDirectory = DefaultAuthoringDirectory;
        [SerializeField] private string authoringProjectPath = DefaultAuthoringProject;
        [SerializeField] private string catalogDirectory = "VisualBridgeAuthoring/Catalog";
        [SerializeField] private string compileOutputDirectory = "Library/VisualBridge/Compiled";
        [SerializeField] private List<VisualBridgeModuleSelection> selectedModules = new List<VisualBridgeModuleSelection>();

        public int FormatVersion { get { return formatVersion; } }
        public string ReleaseRepository { get { return releaseRepository; } set { releaseRepository = value ?? string.Empty; } }
        public VisualBridgeReleaseChannel ReleaseChannel { get { return releaseChannel; } set { releaseChannel = value; } }
        public string ReleaseManifestUrl { get { return releaseManifestUrl; } set { releaseManifestUrl = value ?? string.Empty; } }
        public string TargetVisualBridgeVersion { get { return targetVisualBridgeVersion; } set { targetVisualBridgeVersion = value ?? string.Empty; } }
        public string PackageVersion { get { return packageVersion; } set { packageVersion = value ?? string.Empty; } }
        public string PackageGitUrl { get { return packageGitUrl; } set { packageGitUrl = value ?? string.Empty; } }
        public string PackageRevision { get { return packageRevision; } set { packageRevision = value ?? string.Empty; } }
        public string VsixVersion { get { return vsixVersion; } set { vsixVersion = value ?? string.Empty; } }
        public string ProtocolContractVersion { get { return protocolContractVersion; } set { protocolContractVersion = value ?? string.Empty; } }
        public string ModuleApiVersion { get { return moduleApiVersion; } set { moduleApiVersion = value ?? string.Empty; } }
        public string SdkVersion { get { return sdkVersion; } set { sdkVersion = value ?? string.Empty; } }
        public string SdkOutputDirectory { get { return sdkOutputDirectory; } set { sdkOutputDirectory = value ?? string.Empty; } }
        public string ModuleOutputDirectory { get { return moduleOutputDirectory; } set { moduleOutputDirectory = value ?? string.Empty; } }
        public string ModuleSourceDirectory { get { return moduleSourceDirectory; } set { moduleSourceDirectory = value ?? string.Empty; } }
        public string ModuleBuilderDirectory { get { return moduleBuilderDirectory; } set { moduleBuilderDirectory = value ?? string.Empty; } }
        public string GameConfigDirectory { get { return gameConfigDirectory; } set { gameConfigDirectory = value ?? string.Empty; } }
        public string AuthoringProjectPath { get { return authoringProjectPath; } set { authoringProjectPath = value ?? string.Empty; } }
        public string CatalogDirectory { get { return catalogDirectory; } set { catalogDirectory = value ?? string.Empty; } }
        public string CompileOutputDirectory { get { return compileOutputDirectory; } set { compileOutputDirectory = value ?? string.Empty; } }
        public List<VisualBridgeModuleSelection> SelectedModules { get { return selectedModules; } }

        public void SaveSettings()
        {
            formatVersion = CurrentFormatVersion;
            Save(true);
        }

        public void ResetToDefaults()
        {
            formatVersion = CurrentFormatVersion;
            releaseRepository = DefaultReleaseRepository;
            releaseChannel = VisualBridgeReleaseChannel.Stable;
            releaseManifestUrl = DefaultReleaseManifestUrl;
            targetVisualBridgeVersion = string.Empty;
            packageVersion = string.Empty;
            packageGitUrl = string.Empty;
            packageRevision = string.Empty;
            vsixVersion = string.Empty;
            protocolContractVersion = string.Empty;
            moduleApiVersion = string.Empty;
            sdkVersion = string.Empty;
            sdkOutputDirectory = DefaultSdkOutputDirectory;
            moduleOutputDirectory = DefaultModuleOutputDirectory;
            moduleSourceDirectory = DefaultModuleSourceDirectory;
            moduleBuilderDirectory = DefaultModuleBuilderDirectory;
            gameConfigDirectory = DefaultAuthoringDirectory;
            authoringProjectPath = DefaultAuthoringProject;
            catalogDirectory = "VisualBridgeAuthoring/Catalog";
            compileOutputDirectory = "Library/VisualBridge/Compiled";
            selectedModules = new List<VisualBridgeModuleSelection>();
        }
    }

    public enum VisualBridgeReleaseChannel
    {
        Stable,
        Prerelease,
    }

    [Serializable]
    public sealed class VisualBridgeModuleSelection
    {
        public string id = string.Empty;
        public string version = string.Empty;
        public string entry = string.Empty;
        public string sha256 = string.Empty;
        public bool enabled = true;

        public string Id { get { return id; } set { id = value ?? string.Empty; } }
        public string Version { get { return version; } set { version = value ?? string.Empty; } }
        public string Entry { get { return entry; } set { entry = value ?? string.Empty; } }
        public string Sha256 { get { return sha256; } set { sha256 = value ?? string.Empty; } }
        public bool Enabled { get { return enabled; } set { enabled = value; } }
    }

    public sealed class VisualBridgePathIssue
    {
        public VisualBridgePathIssue(string code, string path, string message)
        {
            Code = code;
            Path = path;
            Message = message;
        }

        public string Code { get; private set; }
        public string Path { get; private set; }
        public string Message { get; private set; }

        public override string ToString()
        {
            return Code + " at " + Path + ": " + Message;
        }
    }

    /// <summary>Project Settings 页面和 batch 入口共用的工程路径校验。</summary>
    public static class VisualBridgeProjectSettingsValidator
    {
        private static readonly StringComparer PathComparer = Path.DirectorySeparatorChar == '\\'
            ? StringComparer.OrdinalIgnoreCase
            : StringComparer.Ordinal;

        public static IReadOnlyList<VisualBridgePathIssue> Validate(string unityProjectRoot, VisualBridgeProjectSettings settings)
        {
            var issues = new List<VisualBridgePathIssue>();
            if (settings == null)
            {
                issues.Add(new VisualBridgePathIssue("settings.missing", "settings", "VisualBridgeProjectSettings is required."));
                return issues;
            }

            string projectRoot;
            try
            {
                if (string.IsNullOrWhiteSpace(unityProjectRoot)) throw new InvalidDataException("Unity project root is required.");
                projectRoot = Path.GetFullPath(unityProjectRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            }
            catch (Exception exception)
            {
                issues.Add(new VisualBridgePathIssue("path.invalidProjectRoot", "projectRoot", exception.Message));
                return issues;
            }

            var gameConfig = ResolveRequiredProjectPath(projectRoot, settings.GameConfigDirectory, "gameConfigDirectory", issues);
            var authoring = ResolveRequiredProjectPath(projectRoot, settings.AuthoringProjectPath, "authoringProjectPath", issues);
            var modules = ResolveRequiredProjectPath(projectRoot, settings.ModuleOutputDirectory, "moduleOutputDirectory", issues);
            ResolveOptionalProjectPath(projectRoot, settings.ModuleSourceDirectory, "moduleSourceDirectory", issues);
            ResolveOptionalProjectPath(projectRoot, settings.ModuleBuilderDirectory, "moduleBuilderDirectory", issues);
            ResolveOptionalProjectPath(projectRoot, settings.SdkOutputDirectory, "sdkOutputDirectory", issues);
            ResolveOptionalProjectPath(projectRoot, settings.CatalogDirectory, "catalogDirectory", issues);
            ResolveOptionalProjectPath(projectRoot, settings.CompileOutputDirectory, "compileOutputDirectory", issues);

            if (gameConfig != null && authoring != null && !IsInside(gameConfig, authoring))
                issues.Add(new VisualBridgePathIssue("path.authoringOutsideGameConfig", "authoringProjectPath", "Authoring Project must be inside the game configuration directory."));
            ValidateModuleEntries(settings.SelectedModules, issues);
            return issues;
        }

        private static string ResolveRequiredProjectPath(string projectRoot, string value, string field, List<VisualBridgePathIssue> issues)
        {
            if (!TryResolveProjectPath(projectRoot, value, field, issues, out var result)) return null;
            return result;
        }

        private static void ResolveOptionalProjectPath(string projectRoot, string value, string field, List<VisualBridgePathIssue> issues)
        {
            if (!string.IsNullOrWhiteSpace(value)) TryResolveProjectPath(projectRoot, value, field, issues, out _);
        }

        private static bool TryResolveProjectPath(string projectRoot, string value, string field, List<VisualBridgePathIssue> issues, out string result)
        {
            result = null;
            if (string.IsNullOrWhiteSpace(value) || Path.IsPathRooted(value) || value.Contains("\\") || value.Contains("//"))
            {
                issues.Add(new VisualBridgePathIssue("path.invalid", field, "Expected a normalized project-relative path using '/'."));
                return false;
            }

            var segments = value.Split('/');
            if (segments.Any(segment => segment.Length == 0 || segment == "." || segment == ".."))
            {
                issues.Add(new VisualBridgePathIssue("path.invalid", field, "Dot and empty path segments are forbidden."));
                return false;
            }

            result = Path.GetFullPath(Path.Combine(projectRoot, value.Replace('/', Path.DirectorySeparatorChar)));
            if (!IsInside(projectRoot, result))
            {
                issues.Add(new VisualBridgePathIssue("path.outsideProject", field, "Resolved path leaves the Unity project root."));
                return false;
            }

            ValidateNoReparseSegments(projectRoot, result, field, issues);
            return true;
        }

        private static void ValidateModuleEntries(IEnumerable<VisualBridgeModuleSelection> modules, List<VisualBridgePathIssue> issues)
        {
            if (modules == null) return;
            foreach (var module in modules)
            {
                if (module == null) continue;
                if (string.IsNullOrWhiteSpace(module.id)) issues.Add(new VisualBridgePathIssue("module.idMissing", "selectedModules", "Module ID is required."));
                if (string.IsNullOrWhiteSpace(module.entry)
                    || Path.IsPathRooted(module.entry)
                    || module.entry.Contains("\\")
                    || module.entry.Contains("//")
                    || module.entry.Split('/').Any(segment => segment.Length == 0 || segment == "." || segment == "..")
                    || !module.entry.EndsWith(".vbmodule.js", StringComparison.Ordinal))
                {
                    issues.Add(new VisualBridgePathIssue("module.entryInvalid", module.id ?? "selectedModules", "Module entry must be normalized relative to externRoot and end with '.vbmodule.js'."));
                    continue;
                }
                // Entry 现在相对于 Project File 中的 externRoot，不再要求 bundle 位于 Authoring 目录。
            }
        }

        private static bool IsInside(string root, string candidate)
        {
            var canonicalRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var canonicalCandidate = Path.GetFullPath(candidate).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return PathComparer.Equals(canonicalRoot, canonicalCandidate)
                || canonicalCandidate.StartsWith(canonicalRoot + Path.DirectorySeparatorChar, PathComparer == StringComparer.OrdinalIgnoreCase ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);
        }

        private static void ValidateNoReparseSegments(string root, string candidate, string field, List<VisualBridgePathIssue> issues)
        {
            var current = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var relative = Path.GetRelativePath(current, candidate);
            foreach (var segment in relative.Split(new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar }, StringSplitOptions.RemoveEmptyEntries))
            {
                current = Path.Combine(current, segment);
                try
                {
                    if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                    {
                        issues.Add(new VisualBridgePathIssue("path.symlinkForbidden", field, "Symbolic links and junctions are not allowed inside project paths."));
                        return;
                    }
                }
                catch (FileNotFoundException) { }
                catch (DirectoryNotFoundException) { }
            }
        }
    }
}
