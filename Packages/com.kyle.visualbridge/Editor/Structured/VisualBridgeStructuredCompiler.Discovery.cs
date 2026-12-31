using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using VisualBridge.Runtime;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor
{
    public static partial class VisualBridgeStructuredCompiler
    {
        private static Registry BuildRegistry(
            VisualBridgeResolvedProfile profile,
            VisualBridgeAuthoringProject project,
            IDictionary<string, InputSnapshot> inputs)
        {
            var catalogByPath = new Dictionary<string, CatalogDescriptor>(FilePathComparer);
            foreach (var documentType in project.DocumentTypes.Where(value => value.Editor == "structured"))
            {
                if (documentType.Catalogs.Count == 0)
                {
                    throw Error("compile.catalogMissing", documentType.Id, "Structured Document Type must declare at least one Catalog.");
                }

                foreach (var catalogRelativePath in documentType.Catalogs)
                {
                    var catalogPath = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, catalogRelativePath, documentType.Id + ".catalogs");
                    if (!File.Exists(catalogPath))
                    {
                        throw Error("compile.catalogNotFound", catalogRelativePath, "Structured Catalog does not exist.");
                    }

                    if (!catalogByPath.ContainsKey(catalogPath))
                    {
                        var bytes = ReadInputBytes(catalogPath);
                        var hash = HashBytes(bytes);
                        var catalog = VisualBridgeIntegrationProfileLoader.ReadStrictObject(catalogPath, "compile.catalogInvalidJson");
                        VisualBridgeStructuredCatalogValidator.Validate(catalog);
                        RequireCurrentCatalogSource(catalog, catalogRelativePath);

                        var descriptor = new CatalogDescriptor(catalogRelativePath, catalogPath, hash, catalog);
                        catalogByPath.Add(catalogPath, descriptor);
                        AddInput(inputs, catalogPath, bytes, hash);
                    }
                }
            }

            var routes = new Dictionary<string, RouteDescriptor>(StringComparer.Ordinal);
            foreach (var documentType in project.DocumentTypes.Where(value => value.Editor == "structured"))
            {
                var catalogs = documentType.Catalogs
                    .Select(relative => catalogByPath[VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, relative, documentType.Id + ".catalogs")])
                    .OrderBy(value => value.RelativePath, StringComparer.Ordinal)
                    .ToArray();
                var definitions = catalogs
                    .SelectMany(catalog => ((JArray)catalog.Root["configTypes"]).Cast<JObject>().Select(value => new { Catalog = catalog, Definition = value }))
                    .Where(value => string.Equals(value.Definition.Value<string>("id"), documentType.Id, StringComparison.Ordinal)
                        || ((JArray)value.Definition["aliases"]).Values<string>().Contains(documentType.Id, StringComparer.Ordinal))
                    .ToArray();
                if (definitions.Length == 0)
                {
                    throw Error("compile.configTypeUnknown", documentType.Id, "Document Type ID is not declared by its Structured Catalogs.");
                }

                if (definitions.Length != 1)
                {
                    throw Error("compile.configTypeAmbiguous", documentType.Id, "Document Type ID is declared by multiple Structured Catalogs.");
                }

                var definition = definitions[0].Definition;
                var aliases = definition["aliases"] is JArray aliasArray
                    ? aliasArray.Values<string>().ToArray()
                    : Array.Empty<string>();
                var config = new ConfigDescriptor(
                    definitions[0].Catalog.Root.Value<string>("catalogId"),
                    definition.Value<string>("id"),
                    aliases,
                    BuildFieldDescriptors((JArray)definition["properties"], documentType.Id + ".properties"));
                routes.Add(documentType.Id, new RouteDescriptor(documentType, config, catalogs));
            }

            return new Registry(routes, catalogByPath.Values.OrderBy(value => value.RelativePath, StringComparer.Ordinal).ToArray());
        }

        private static IReadOnlyList<RoutedDocument> DiscoverDocuments(
            VisualBridgeAuthoringProject project,
            IReadOnlyDictionary<string, RouteDescriptor> routes)
        {
            var discovered = new HashSet<string>(FilePathComparer);
            foreach (var relativeRoot in project.DocumentRoots.OrderBy(value => value, StringComparer.Ordinal))
            {
                var fullRoot = relativeRoot == "."
                    ? project.RootPath
                    : VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, relativeRoot, "$.documentRoots");
                if (!Directory.Exists(fullRoot))
                {
                    throw Error("compile.documentRootNotFound", relativeRoot, "Document root does not exist.");
                }

                EnumerateFilesStrict(project.RootPath, fullRoot, discovered);
            }

            var result = new List<RoutedDocument>();
            foreach (var fullPath in discovered.OrderBy(value => value, FilePathComparer))
            {
                var relativePath = RelativePathInside(project.RootPath, fullPath, "document");
                if (!VisualBridgeAuthoringProjectParser.IsInsideDocumentRoots(project, relativePath))
                {
                    throw Error("compile.documentOutsideRoot", relativePath, "Discovered document is outside declared document roots.");
                }

                var matches = project.DocumentTypes
                    .Where(documentType => VisualBridgeAuthoringProjectParser.Matches(documentType, relativePath))
                    .ToArray();
                if (matches.Length == 0)
                {
                    continue;
                }

                if (matches.Length != 1)
                {
                    throw Error(
                        "compile.ambiguousRoute",
                        relativePath,
                        "Document matches multiple Document Types: " + string.Join(", ", matches.Select(value => value.Id).OrderBy(value => value, StringComparer.Ordinal)));
                }

                if (matches[0].Editor != "structured")
                {
                    continue;
                }

                if (!routes.TryGetValue(matches[0].Id, out var route))
                {
                    throw Error("compile.configTypeUnknown", matches[0].Id, "Structured route has no registered Config metadata.");
                }

                result.Add(new RoutedDocument(fullPath, relativePath, route));
            }

            return result;
        }

    }
}
