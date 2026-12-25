using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor.ConfigExport
{
    public sealed partial class VisualBridgeConfigExportService
    {
        public DependencyQueryResult QueryDirectDependencies(ConfigInfo config)
        {
            return QueryDependencies(config, false);
        }

        public DependencyQueryResult QueryAllDependencies(ConfigInfo config)
        {
            return QueryDependencies(config, true);
        }

        public DependencyQueryResult QueryDependencies(ConfigInfo config, bool transitive)
        {
            if (config == null)
                throw new ArgumentNullException(nameof(config));

            var diagnostics = new List<Diagnostic>();
            var result = new List<ConfigInfo>();
            var visited = new HashSet<string>(StringComparer.Ordinal);
            VisitDependencies(config, transitive, result, diagnostics, visited);
            return new DependencyQueryResult(result, diagnostics);
        }

        public DependencyQueryResult QueryDependencies(ConfigInfo config)
        {
            return QueryDependencies(config, false);
        }

        public DependencyQueryResult QueryDependencies(string moduleId, string configId, bool transitive)
        {
            var config = QueryConfigs(moduleId).Configs.FirstOrDefault(value => string.Equals(value.ConfigId, configId, StringComparison.Ordinal));
            if (config == null)
            {
                return new DependencyQueryResult(
                    Array.Empty<ConfigInfo>(),
                    new[] { new Diagnostic("config.unknownId", $"Unknown configuration ID '{configId}'.", configId) });
            }
            return QueryDependencies(config, transitive);
        }

        public DependencyQueryResult GetDependencies(ConfigInfo config, bool transitive)
        {
            return QueryDependencies(config, transitive);
        }

        private void VisitDependencies(
            ConfigInfo source,
            bool transitive,
            List<ConfigInfo> result,
            List<Diagnostic> diagnostics,
            HashSet<string> visited)
        {
            var sourceKey = source.ModuleId + "\0" + source.ConfigId;
            if (!visited.Add(sourceKey))
                return;

            var sourcePath = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, source.RelativePath, source.RelativePath);
            JObject json;
            try
            {
                json = VisualBridgeIntegrationProfileLoader.ReadStrictObject(sourcePath, "config.invalidJson");
            }
            catch (VisualBridgeIntegrationException exception)
            {
                diagnostics.Add(ToDiagnostic(exception, source.RelativePath));
                return;
            }

            var dependencies = json["dependencies"] ?? json["dependsOn"];
            if (dependencies == null)
                return;
            if (!(dependencies is JArray array))
            {
                diagnostics.Add(new Diagnostic("config.dependenciesInvalid", "Expected a dependency array.", source.RelativePath));
                return;
            }

            foreach (var token in array)
            {
                var dependency = ResolveDependency(source.ModuleId, token, diagnostics, source.RelativePath);
                if (dependency == null)
                    continue;
                var key = dependency.ModuleId + "\0" + dependency.ConfigId;
                if (visited.Contains(key))
                    continue;
                result.Add(dependency);
                if (transitive)
                    VisitDependencies(dependency, true, result, diagnostics, visited);
                else
                    visited.Add(key);
            }
        }

        private ConfigInfo ResolveDependency(string sourceModuleId, JToken token, List<Diagnostic> diagnostics, string sourcePath)
        {
            string moduleId = sourceModuleId;
            string configId = null;
            if (token.Type == JTokenType.String)
            {
                configId = token.Value<string>();
            }
            else if (token is JObject value)
            {
                moduleId = value.Value<string>("moduleId") ?? sourceModuleId;
                configId = value.Value<string>("configId") ?? value.Value<string>("id");
            }

            if (string.IsNullOrWhiteSpace(configId))
            {
                diagnostics.Add(new Diagnostic("config.dependencyInvalid", "Dependency must contain a configuration ID.", sourcePath));
                return null;
            }

            var configs = QueryConfigs(moduleId).Configs;
            var resolved = configs.FirstOrDefault(value => string.Equals(value.ConfigId, configId, StringComparison.Ordinal));
            if (resolved == null)
            {
                diagnostics.Add(new Diagnostic("config.dependencyUnknown", $"Unknown dependency '{moduleId}:{configId}'.", sourcePath));
            }

            return resolved;
        }
    }
}
