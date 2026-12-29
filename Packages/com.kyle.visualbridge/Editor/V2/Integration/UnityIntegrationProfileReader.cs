#nullable enable

using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor.V2.Integration
{
    public sealed class UnityIntegrationProfileReader
    {
        public const string RelativeProfilePath = "ProjectSettings/VisualBridgeIntegration.json";

        public UnityIntegrationProfile Load(string projectRoot)
        {
            var root = RequireProjectRoot(projectRoot);
            var profilePath = Path.Combine(root, "ProjectSettings", "VisualBridgeIntegration.json");
            if (!File.Exists(profilePath))
            {
                throw Error("profile.notFound", "$", "Integration profile does not exist.");
            }

            JObject profile;
            try
            {
                profile = JObject.Parse(File.ReadAllText(profilePath));
            }
            catch (JsonException exception)
            {
                throw Error("profile.invalidJson", "$", exception.Message);
            }

            RequireKeys(profile, "formatVersion", "authoringProject", "catalogExports", "compileOutputRoot");
            var formatVersion = RequireInteger(profile, "formatVersion", "$.formatVersion");
            var authoringProject = RequireText(profile, "authoringProject", "$.authoringProject");
            var compileOutputRoot = RequireText(profile, "compileOutputRoot", "$.compileOutputRoot");
            var exports = profile["catalogExports"] as JArray
                ?? throw Error("profile.invalidCatalogExports", "$.catalogExports", "Expected an array.");
            if (exports.Count == 0)
            {
                throw Error("profile.invalidCatalogExports", "$.catalogExports", "At least one catalog export is required.");
            }

            var catalogExports = new List<CatalogExport>(exports.Count);
            var ids = new HashSet<string>(StringComparer.Ordinal);
            for (var index = 0; index < exports.Count; index++)
            {
                var path = "$.catalogExports[" + index + "]";
                var item = exports[index] as JObject
                    ?? throw Error("profile.invalidCatalogExport", path, "Expected an object.");
                RequireKeys(item, "catalogId", "title", "output", "types");
                var catalogId = RequireText(item, "catalogId", path + ".catalogId");
                if (!ids.Add(catalogId))
                {
                    throw Error("profile.duplicateCatalogId", path + ".catalogId", "Catalog ID is duplicated.");
                }

                var types = item["types"] as JArray
                    ?? throw Error("profile.invalidTypes", path + ".types", "Expected an array.");
                var typeNames = new List<string>(types.Count);
                foreach (var type in types)
                {
                    if (type.Type != JTokenType.String)
                    {
                        throw Error("profile.invalidType", path + ".types", "Type entries must be strings.");
                    }

                    typeNames.Add(type.Value<string>()!);
                }

                catalogExports.Add(new CatalogExport(
                    catalogId,
                    RequireText(item, "title", path + ".title"),
                    RequireText(item, "output", path + ".output"),
                    typeNames));
            }

            return new UnityIntegrationProfile(formatVersion, authoringProject, compileOutputRoot, catalogExports);
        }

        private static string RequireProjectRoot(string projectRoot)
        {
            if (string.IsNullOrWhiteSpace(projectRoot))
            {
                throw Error("profile.invalidProjectRoot", "$", "Unity project root is required.");
            }

            var fullPath = Path.GetFullPath(projectRoot);
            if (!Directory.Exists(fullPath))
            {
                throw Error("profile.projectRootNotFound", "$", "Unity project root does not exist.");
            }

            return fullPath;
        }

        private static int RequireInteger(JObject value, string property, string path)
        {
            var token = value[property];
            if (token == null || token.Type != JTokenType.Integer)
            {
                throw Error("profile.invalidInteger", path, "Expected an integer.");
            }

            return token.Value<int>();
        }

        private static string RequireText(JObject value, string property, string path)
        {
            var token = value[property];
            if (token == null || token.Type != JTokenType.String || string.IsNullOrWhiteSpace(token.Value<string>()))
            {
                throw Error("profile.invalidString", path, "Expected a non-empty string.");
            }

            return token.Value<string>()!;
        }

        private static void RequireKeys(JObject value, params string[] required)
        {
            var allowed = new HashSet<string>(required, StringComparer.Ordinal);
            foreach (var property in value.Properties())
            {
                if (!allowed.Contains(property.Name))
                {
                    throw Error("profile.unknownProperty", property.Name, "Unknown property.");
                }
            }

            foreach (var property in required)
            {
                if (value.Property(property, StringComparison.Ordinal) == null)
                {
                    throw Error("profile.missingProperty", property, "Required property is missing.");
                }
            }
        }

        private static UnityIntegrationProfileException Error(string code, string path, string detail)
        {
            return new UnityIntegrationProfileException(code, path, detail);
        }
    }
}
