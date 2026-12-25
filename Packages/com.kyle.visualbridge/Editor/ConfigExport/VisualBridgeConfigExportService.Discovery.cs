using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor.ConfigExport
{
    public sealed partial class VisualBridgeConfigExportService
    {
        private readonly string unityProjectRoot;
        private readonly VisualBridgeResolvedProfile profile;
        private readonly VisualBridgeAuthoringProject project;
        private readonly StringComparer pathComparer = Path.DirectorySeparatorChar == '\\'
            ? StringComparer.OrdinalIgnoreCase
            : StringComparer.Ordinal;

        public VisualBridgeConfigExportService(string unityProjectRoot)
        {
            this.unityProjectRoot = Path.GetFullPath(unityProjectRoot ?? throw new ArgumentNullException(nameof(unityProjectRoot)));
            profile = VisualBridgeIntegrationProfileLoader.Load(this.unityProjectRoot);
            project = VisualBridgeAuthoringProjectParser.Parse(profile.AuthoringProjectPath);
        }

        public ModuleQueryResult QueryModules()
        {
            var modules = new List<ModuleInfo>(project.Modules.Count);
            var diagnostics = new List<Diagnostic>();
            for (var index = 0; index < project.Modules.Count; index++)
            {
                var module = project.Modules[index];
                var relativeRoot = ResolveModuleRootRelative(module);
                var status = PathStatus.Valid;
                Diagnostic pathDiagnostic = null;
                try
                {
                    var fullRoot = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, relativeRoot, $"$.modules[{index}].options.configRoot");
                    if (!Directory.Exists(fullRoot))
                    {
                        status = PathStatus.Missing;
                        pathDiagnostic = new Diagnostic("config.moduleRootMissing", "Module configuration root does not exist.", relativeRoot);
                    }
                }
                catch (VisualBridgeIntegrationException exception)
                {
                    status = exception.Code == "compile.pathOutsideProject" ? PathStatus.OutsideProject : PathStatus.Invalid;
                    pathDiagnostic = ToDiagnostic(exception, relativeRoot);
                }

                modules.Add(new ModuleInfo(module.Id, index, relativeRoot, status, pathDiagnostic));
                if (pathDiagnostic != null)
                    diagnostics.Add(pathDiagnostic);
            }

            return new ModuleQueryResult(modules, diagnostics);
        }

        public ConfigQueryResult QueryConfigs(string moduleId)
        {
            var module = FindModule(moduleId);
            if (module == null)
            {
                return new ConfigQueryResult(
                    Array.Empty<ConfigInfo>(),
                    new[] { new Diagnostic("config.moduleUnknown", $"Unknown module '{moduleId}'.", moduleId) });
            }

            var moduleInfo = QueryModules().Modules.First(value => value.Id == module.Id);
            var root = ResolveModuleRoot(moduleInfo);
            var files = Directory.GetFiles(root, "*", SearchOption.AllDirectories)
                .Where(path => IsCandidateConfigFile(path, module.Id))
                .Select(path => new { FullPath = path, RelativePath = ToProjectRelative(path) })
                .OrderBy(value => value.RelativePath, StringComparer.Ordinal)
                .ToArray();
            var configs = new List<ConfigInfo>(files.Length);
            var diagnostics = new List<Diagnostic>();
            foreach (var file in files)
            {
                try
                {
                    var json = VisualBridgeIntegrationProfileLoader.ReadStrictObject(file.FullPath, "config.invalidJson");
                    var id = ReadConfigId(json, file.RelativePath);
                    if (configs.Any(value => string.Equals(value.ConfigId, id, StringComparison.Ordinal)))
                    {
                        diagnostics.Add(new Diagnostic("config.duplicateId", $"Duplicate configuration ID '{id}'.", file.RelativePath));
                        continue;
                    }

                    configs.Add(new ConfigInfo(module.Id, id, file.RelativePath));
                }
                catch (VisualBridgeIntegrationException exception)
                {
                    diagnostics.Add(ToDiagnostic(exception, file.RelativePath));
                }
                catch (Exception exception) when (exception is IOException || exception is UnauthorizedAccessException)
                {
                    throw Error("config.scanFailed", file.RelativePath, exception.Message);
                }
            }

            return new ConfigQueryResult(configs, diagnostics);
        }

        public ModuleQueryResult EnumerateModules() => QueryModules();

        public ConfigQueryResult GetConfigs(string moduleId) => QueryConfigs(moduleId);

        private VisualBridgeAuthoringModule FindModule(string moduleId)
        {
            return project.Modules.FirstOrDefault(value => string.Equals(value.Id, moduleId, StringComparison.Ordinal));
        }

        private string ResolveModuleRootRelative(VisualBridgeAuthoringModule module)
        {
            var configured = module.Options == null ? null : FirstString(module.Options, "configRoot", "configRootPath", "root");
            if (!string.IsNullOrWhiteSpace(configured))
                return NormalizeRelativePath(configured);

            var editorId = module.Id.Contains(".") ? module.Id.Substring(module.Id.LastIndexOf('.') + 1) : module.Id;
            var matchingTypes = project.DocumentTypes
                .Where(value => string.Equals(value.Editor, module.Id, StringComparison.Ordinal)
                    || string.Equals(value.Editor, editorId, StringComparison.Ordinal))
                .ToArray();
            var roots = project.DocumentRoots
                .Where(root => matchingTypes.Any(type => type.Include.Any(pattern => pattern == root || pattern.StartsWith(root + "/", StringComparison.Ordinal))))
                .Distinct(StringComparer.Ordinal)
                .ToArray();
            if (roots.Length > 0)
                return roots.OrderBy(value => value, StringComparer.Ordinal).First();
            return project.DocumentRoots.Count == 1 ? project.DocumentRoots[0] : module.Id;
        }

        private string ResolveModuleRoot(ModuleInfo module)
        {
            if (module.PathStatus != PathStatus.Valid)
                throw Error(module.PathDiagnostic?.Code ?? "config.moduleRootInvalid", module.ConfigRootPath, module.PathDiagnostic?.Message ?? "Module configuration root is invalid.");
            return VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, module.ConfigRootPath, "$.modules.configRoot");
        }

        private static string FirstString(JObject value, params string[] names)
        {
            if (value == null)
                return null;
            foreach (var name in names)
            {
                var token = value[name];
                if (token != null && token.Type == JTokenType.String)
                    return token.Value<string>();
            }

            return null;
        }

        private static string NormalizeRelativePath(string path)
        {
            var normalized = path.Replace('\\', '/').TrimEnd('/');
            return normalized.Length == 0 ? "." : normalized;
        }

        private bool IsCandidateConfigFile(string path, string moduleId)
        {
            var name = Path.GetFileName(path);
            if (name.EndsWith(".meta", StringComparison.OrdinalIgnoreCase)
                || name.EndsWith(".vbmodule.js", StringComparison.OrdinalIgnoreCase)
                || name.EndsWith(".catalog", StringComparison.OrdinalIgnoreCase)
                || name.EndsWith("catalog", StringComparison.OrdinalIgnoreCase)
                || name.EndsWith("module.json", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith(".", StringComparison.Ordinal))
                return false;

            var relative = ToProjectRelative(path);
            var editorId = moduleId == null || !moduleId.Contains(".")
                ? moduleId
                : moduleId.Substring(moduleId.LastIndexOf('.') + 1);
            var documentTypes = project.DocumentTypes
                .Where(value => string.Equals(value.Editor, moduleId, StringComparison.Ordinal)
                    || string.Equals(value.Editor, editorId, StringComparison.Ordinal))
                .ToArray();
            if (documentTypes.Length > 0
                && !documentTypes.Any(value => VisualBridgeAuthoringProjectParser.Matches(value, relative)))
                return false;

            // Table carriers share document roots but are not JSON configuration inputs.
            var extension = Path.GetExtension(path);
            return !string.Equals(extension, ".csv", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(extension, ".xlsx", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(extension, ".skillstable", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(extension, ".vbgraph", StringComparison.OrdinalIgnoreCase);
        }

        private string ToProjectRelative(string path)
        {
            var root = Path.GetFullPath(project.RootPath).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var full = Path.GetFullPath(path);
            if (!full.StartsWith(root + Path.DirectorySeparatorChar, pathComparer == StringComparer.OrdinalIgnoreCase ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal))
                throw Error("config.pathOutsideProject", path, "Configuration path leaves the Authoring Project root.");
            return full.Substring(root.Length + 1).Replace(Path.DirectorySeparatorChar, '/');
        }

        private static string ReadConfigId(JObject json, string relativePath)
        {
            foreach (var name in new[] { "configId", "documentId", "id" })
            {
                var token = json[name];
                if (token != null && token.Type == JTokenType.String && !string.IsNullOrWhiteSpace(token.Value<string>()))
                    return token.Value<string>();
            }

            var file = Path.GetFileNameWithoutExtension(relativePath);
            if (string.IsNullOrWhiteSpace(file))
                throw Error("config.idMissing", relativePath, "Configuration JSON must contain configId, documentId or id.");
            return file;
        }

        private static Diagnostic ToDiagnostic(VisualBridgeIntegrationException exception, string fallbackPath)
        {
            return new Diagnostic(exception.Code, exception.Message, string.IsNullOrWhiteSpace(exception.JsonPath) || exception.JsonPath == "$" ? fallbackPath : exception.JsonPath);
        }

        private static VisualBridgeIntegrationException Error(string code, string path, string message)
        {
            return VisualBridgeIntegrationProfileLoader.Error(code, path, message);
        }
    }
}
