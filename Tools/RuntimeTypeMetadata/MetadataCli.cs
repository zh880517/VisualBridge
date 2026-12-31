using System.Text.Json;
using System.Text.Json.Nodes;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;
using VisualBridge.Metadata.Registry;

namespace VisualBridge.RuntimeTypeMetadata;

/// <summary>外部 metadata generate/check/inspect 编排入口。</summary>
internal static class MetadataCli
{
    private static readonly string[] RootManifestFields = { "formatVersion", "assemblies", "catalogs", "modules", "compatibility" };
    private static readonly string[] AssemblyFields = { "path", "searchPaths", "include", "exclude" };
    private static readonly string[] CatalogFields = { "id", "domain", "title", "output", "providerId", "formatId", "formatVersion", "schemaId" };
    private static readonly string[] ModuleFields = { "id", "providerId", "metadataRoot", "typeMetadata", "outputs", "include", "exclude" };
    private static readonly string[] TypeMetadataFields = { "namespace", "output", "include", "exclude" };
    private static readonly string[] ModuleOutputFields = { "formatId", "formatVersion", "output", "schemaId" };
    private static readonly string[] CompatibilityFields = { "legacyProviderIds", "legacyTypeAllowlist", "outputAliases" };
    private static readonly MetadataProviderDescriptor AggregateDescriptor = new(
        "visualbridge.metadata",
        "visualbridge.metadata",
        MetadataVersion.CurrentApiVersion,
        new MetadataVersion(1, 0, 0),
        Array.Empty<MetadataFormatDescriptor>(),
        new HashSet<string>(StringComparer.Ordinal));

    public static MetadataCliExecution Run(IReadOnlyList<string> arguments)
    {
        try
        {
            var command = ParseCommand(arguments);
            var manifest = ReadSourceManifest(command.ManifestPath);
            MetadataAssemblyLoadResult loadedResult;
            try
            {
                loadedResult = LoadAssemblies(manifest);
            }
            catch (MetadataAssemblyException error)
            {
                throw new MetadataCliException(error.Diagnostics, manifest.ManifestPath, command.Name);
            }
            using var loaded = loadedResult;
            IReadOnlyList<CSharpTypeModel> models;
            try
            {
                models = new MetadataModelScanner().Scan(loaded);
            }
            catch (MetadataModelScanException error)
            {
                throw new MetadataCliException(error.Diagnostics, manifest.ManifestPath, command.Name);
            }
            var registry = new MetadataProviderRegistry();
            registry.RegisterBuiltIns();

            var batches = new List<PlannedBatch>();
            try
            {
                batches.AddRange(PlanSharedAndModules(manifest, loaded, command.CleanStale));
                batches.Add(PlanCatalogs(manifest, loaded, models, registry, command.CleanStale));
            }
            catch (MetadataOutputException error)
            {
                throw new MetadataCliException(new[] { Diagnostic(error.Code, error.Path, error.Message) }, manifest.ManifestPath, command.Name);
            }

            var diagnostics = batches.SelectMany(batch => batch.Diagnostics).ToArray();
            if (diagnostics.Any(IsError))
                return Failure(command.Name, manifest, loaded, batches, diagnostics);

            var envelope = CreateEnvelope(command.Name, command.Name == "inspect" ? "inspected" : command.Name == "check" ? (batches.Any(batch => batch.Plan.HasDrift) ? "drift" : "current") : "planned", manifest, loaded, batches, diagnostics);
            if (command.Name == "check")
            {
                if (batches.Any(batch => batch.Plan.HasDrift))
                {
                    var drift = diagnostics.Concat(CreateDriftDiagnostics(batches)).ToArray();
                    return new MetadataCliExecution(2, envelope with { Status = "drift", Diagnostics = SortDiagnostics(drift) });
                }
                return new MetadataCliExecution(0, envelope);
            }

            if (command.Name == "inspect")
                return new MetadataCliExecution(0, envelope);

            var planner = new MetadataOutputPlanner();
            try
            {
                ApplyBatches(planner, batches);
            }
            catch (MetadataOutputException error)
            {
                throw new MetadataCliException(new[] { Diagnostic(error.Code, error.Path, error.Message) }, manifest.ManifestPath, command.Name);
            }
            return new MetadataCliExecution(0, envelope with { Status = "generated" });
        }
        catch (MetadataCliException error)
        {
            return new MetadataCliExecution(1, new MetadataCliEnvelope(
                Command: error.Command ?? "metadata",
                Status: "failed",
                ManifestPath: error.ManifestPath ?? string.Empty,
                ProjectRoot: string.Empty,
                InputHash: string.Empty,
                Assemblies: Array.Empty<MetadataCliAssemblyInfo>(),
                Providers: Array.Empty<MetadataCliProviderInfo>(),
                Outputs: Array.Empty<MetadataCliOutputInfo>(),
                Diagnostics: SortDiagnostics(error.Diagnostics)));
        }
        catch (MetadataAssemblyException error)
        {
            return new MetadataCliExecution(1, FailureEnvelope("metadata", error.Diagnostics));
        }
        catch (MetadataModelScanException error)
        {
            return new MetadataCliExecution(1, FailureEnvelope("metadata", error.Diagnostics));
        }
        catch (MetadataProviderRegistryException error)
        {
            return new MetadataCliExecution(1, FailureEnvelope("metadata", error.Diagnostics));
        }
        catch (MetadataOutputException error)
        {
            return new MetadataCliExecution(1, FailureEnvelope("metadata", new[] { Diagnostic(error.Code, error.Path, error.Message) }));
        }
        catch (Exception error)
        {
            return new MetadataCliExecution(1, FailureEnvelope("metadata", new[] { Diagnostic("metadata.cli-failed", string.Empty, error.Message) }));
        }
    }

    private static void ApplyBatches(MetadataOutputPlanner planner, IReadOnlyList<PlannedBatch> batches)
    {
        var snapshots = new Dictionary<string, byte[]?>(StringComparer.OrdinalIgnoreCase);
        foreach (var batch in batches)
        {
            foreach (var output in batch.Plan.Outputs.Where(output => output.Changed))
                Capture(output.AbsolutePath);
            foreach (var stale in batch.Plan.StaleOutputs.Where(output => output.Exists && batch.Plan.CleanStaleOutputs))
                Capture(stale.AbsolutePath);
        }

        try
        {
            foreach (var batch in batches)
                planner.Apply(batch.Plan);
        }
        catch
        {
            foreach (var snapshot in snapshots)
            {
                if (snapshot.Value is null)
                {
                    TryDelete(snapshot.Key);
                    continue;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(snapshot.Key)!);
                File.WriteAllBytes(snapshot.Key, snapshot.Value);
            }
            throw;
        }

        void Capture(string path)
        {
            if (!snapshots.ContainsKey(path))
                snapshots[path] = File.Exists(path) ? File.ReadAllBytes(path) : null;
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch
        {
            // 保留原始提交异常，恢复失败不能掩盖根因。
        }
    }

    private static MetadataCliExecution Failure(
        string command,
        SourceManifest manifest,
        MetadataAssemblyLoadResult loaded,
        IReadOnlyList<PlannedBatch> batches,
        IReadOnlyList<MetadataDiagnostic> diagnostics)
    {
        return new MetadataCliExecution(1, CreateEnvelope(command, "failed", manifest, loaded, batches, SortDiagnostics(diagnostics)));
    }

    private static MetadataCliEnvelope FailureEnvelope(string command, IReadOnlyList<MetadataDiagnostic> diagnostics) => new(
        command,
        "failed",
        string.Empty,
        string.Empty,
        string.Empty,
        Array.Empty<MetadataCliAssemblyInfo>(),
        Array.Empty<MetadataCliProviderInfo>(),
        Array.Empty<MetadataCliOutputInfo>(),
        SortDiagnostics(diagnostics));

    private static Command ParseCommand(IReadOnlyList<string> arguments)
    {
        if (arguments.Count == 0 || !string.Equals(arguments[0], "metadata", StringComparison.Ordinal))
            throw new MetadataCliException(new[] { Diagnostic("metadata.cli-usage", string.Empty, "用法：visualbridge metadata <generate|check|inspect> --manifest <path>。") });
        if (arguments.Count < 2 || arguments[1] is not ("generate" or "check" or "inspect"))
            throw new MetadataCliException(new[] { Diagnostic("metadata.cli-usage", string.Empty, "metadata 子命令必须是 generate、check 或 inspect。") });

        string? manifest = null;
        var cleanStale = false;
        for (var index = 2; index < arguments.Count; index++)
        {
            switch (arguments[index])
            {
                case "--manifest":
                    if (++index >= arguments.Count || arguments[index].StartsWith("--", StringComparison.Ordinal))
                        throw new MetadataCliException(new[] { Diagnostic("metadata.cli-usage", "--manifest", "--manifest 需要路径。") });
                    manifest = arguments[index];
                    break;
                case "--clean-stale":
                    cleanStale = true;
                    break;
                case "--help":
                case "-h":
                    throw new MetadataCliException(new[] { Diagnostic("metadata.cli-usage", string.Empty, "用法：visualbridge metadata <generate|check|inspect> --manifest <path>。") });
                default:
                    throw new MetadataCliException(new[] { Diagnostic("metadata.cli-usage", arguments[index], $"未知选项 '{arguments[index]}'。") });
            }
        }
        if (string.IsNullOrWhiteSpace(manifest))
            throw new MetadataCliException(new[] { Diagnostic("metadata.manifest-required", string.Empty, "metadata 命令必须提供 --manifest。") });
        return new Command(arguments[1], Path.GetFullPath(manifest), cleanStale);
    }

    private static SourceManifest ReadSourceManifest(string manifestPath)
    {
        var fullPath = Path.GetFullPath(manifestPath);
        if (!File.Exists(fullPath))
            throw new MetadataCliException(new[] { Diagnostic("metadata.manifest-not-found", fullPath, "Metadata Source Manifest 不存在。") }, fullPath);

        try
        {
            using var document = JsonDocument.Parse(File.ReadAllBytes(fullPath));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                throw InvalidManifest(fullPath, "Manifest 根节点必须是 JSON 对象。");
            RejectUnknown(root, RootManifestFields, fullPath);
            var formatVersion = RequiredInt(root, "formatVersion", fullPath);
            if (formatVersion != 1)
                throw InvalidManifest($"{fullPath}.formatVersion", "Manifest formatVersion 必须为 1。");
            var assemblies = ReadRequiredArray(root, "assemblies", fullPath).EnumerateArray().Select((value, index) => ReadAssembly(value, fullPath, index)).ToArray();
            var catalogs = ReadRequiredArray(root, "catalogs", fullPath).EnumerateArray().Select((value, index) => ReadCatalog(value, fullPath, index)).ToArray();
            var modules = ReadRequiredArray(root, "modules", fullPath).EnumerateArray().Select((value, index) => ReadModule(value, fullPath, index)).ToArray();
            var compatibility = RequiredObject(root, "compatibility", fullPath);
            RejectUnknown(compatibility, CompatibilityFields, $"{fullPath}.compatibility");
            var directory = Path.GetDirectoryName(fullPath)!;
            var projectRoot = DirectoryNameIsConfig(directory) ? Directory.GetParent(directory)!.FullName : directory;
            return new SourceManifest(fullPath, projectRoot, directory, File.ReadAllBytes(fullPath), assemblies, catalogs, modules);
        }
        catch (MetadataCliException error)
        {
            throw new MetadataCliException(error.Diagnostics, fullPath, error.Command);
        }
        catch (JsonException error)
        {
            throw new MetadataCliException(new[] { Diagnostic("metadata.manifest-invalid-json", fullPath, $"Metadata Source Manifest JSON 无效：{error.Message}") }, fullPath);
        }
        catch (IOException error)
        {
            throw new MetadataCliException(new[] { Diagnostic("metadata.manifest-read-failed", fullPath, error.Message) }, fullPath);
        }
    }

    private static AssemblyInput ReadAssembly(JsonElement value, string manifestPath, int index)
    {
        var path = $"{manifestPath}.assemblies[{index}]";
        if (value.ValueKind != JsonValueKind.Object) throw InvalidManifest(path, "assembly 项必须是对象。");
        RejectUnknown(value, AssemblyFields, path);
        var relativePath = RequiredRelativePath(value, "path", path);
        var searchPaths = ReadOptionalRelativePaths(value, "searchPaths", path);
        _ = ReadOptionalGlobArray(value, "include", path);
        _ = ReadOptionalGlobArray(value, "exclude", path);
        return new AssemblyInput(relativePath, searchPaths);
    }

    private static CatalogInput ReadCatalog(JsonElement value, string manifestPath, int index)
    {
        var path = $"{manifestPath}.catalogs[{index}]";
        if (value.ValueKind != JsonValueKind.Object) throw InvalidManifest(path, "catalog 项必须是对象。");
        RejectUnknown(value, CatalogFields, path);
        var id = RequiredIdentifier(value, "id", path);
        var domain = RequiredIdentifier(value, "domain", path);
        var title = RequiredString(value, "title", path);
        var output = RequiredRelativePath(value, "output", path);
        var providerId = OptionalIdentifier(value, "providerId", path);
        var formatId = OptionalIdentifier(value, "formatId", path);
        var formatVersion = OptionalInt(value, "formatVersion", path);
        var schemaId = OptionalString(value, "schemaId", path);
        return new CatalogInput(id, domain, title, output, providerId, formatId, formatVersion, schemaId);
    }

    private static ModuleInput ReadModule(JsonElement value, string manifestPath, int index)
    {
        var path = $"{manifestPath}.modules[{index}]";
        if (value.ValueKind != JsonValueKind.Object) throw InvalidManifest(path, "module 项必须是对象。");
        RejectUnknown(value, ModuleFields, path);
        var id = RequiredIdentifier(value, "id", path);
        var providerId = OptionalIdentifier(value, "providerId", path);
        var metadataRoot = OptionalRelativePath(value, "metadataRoot", path);
        _ = ReadOptionalGlobArray(value, "include", path);
        _ = ReadOptionalGlobArray(value, "exclude", path);
        var typeMetadata = Array.Empty<TypeMetadataInput>();
        if (value.TryGetProperty("typeMetadata", out var typeElement))
        {
            if (typeElement.ValueKind != JsonValueKind.Array) throw InvalidManifest($"{path}.typeMetadata", "typeMetadata 必须是数组。");
            typeMetadata = typeElement.EnumerateArray().Select((entry, itemIndex) => ReadTypeMetadata(entry, path, itemIndex)).ToArray();
        }
        var outputs = Array.Empty<ModuleOutputInput>();
        if (value.TryGetProperty("outputs", out var outputElement))
        {
            if (outputElement.ValueKind != JsonValueKind.Array) throw InvalidManifest($"{path}.outputs", "outputs 必须是数组。");
            outputs = outputElement.EnumerateArray().Select((entry, itemIndex) => ReadModuleOutput(entry, path, itemIndex)).ToArray();
        }
        return new ModuleInput(id, providerId, metadataRoot, typeMetadata, outputs);
    }

    private static TypeMetadataInput ReadTypeMetadata(JsonElement value, string modulePath, int index)
    {
        var path = $"{modulePath}.typeMetadata[{index}]";
        if (value.ValueKind != JsonValueKind.Object) throw InvalidManifest(path, "typeMetadata 项必须是对象。");
        RejectUnknown(value, TypeMetadataFields, path);
        var ns = RequiredString(value, "namespace", path);
        ValidateNamespace(ns, $"{path}.namespace");
        return new TypeMetadataInput(ns, RequiredRelativePath(value, "output", path));
    }

    private static ModuleOutputInput ReadModuleOutput(JsonElement value, string modulePath, int index)
    {
        var path = $"{modulePath}.outputs[{index}]";
        if (value.ValueKind != JsonValueKind.Object) throw InvalidManifest(path, "module output 项必须是对象。");
        RejectUnknown(value, ModuleOutputFields, path);
        return new ModuleOutputInput(
            RequiredIdentifier(value, "formatId", path),
            RequiredInt(value, "formatVersion", path),
            RequiredRelativePath(value, "output", path),
            OptionalString(value, "schemaId", path));
    }

    private static MetadataAssemblyLoadResult LoadAssemblies(SourceManifest manifest)
    {
        var roots = new List<string>();
        var searches = new List<string>();
        string? unityProject = null;
        foreach (var assembly in manifest.Assemblies)
        {
            var fullPath = ResolveManifestPath(manifest.ManifestDirectory, assembly.Path);
            if (File.Exists(fullPath))
                roots.Add(fullPath);
            else if (Directory.Exists(fullPath) && Directory.Exists(Path.Combine(fullPath, "Library", "ScriptAssemblies")))
                unityProject = fullPath;
            else
                throw new MetadataCliException(new[] { Diagnostic("assembly.root-not-found", fullPath, "Manifest 的根程序集不存在。") }, manifest.ManifestPath);
            foreach (var searchPath in assembly.SearchPaths)
            {
                var fullSearchPath = ResolveManifestPath(manifest.ManifestDirectory, searchPath);
                if (!Directory.Exists(fullSearchPath))
                    throw new MetadataCliException(new[] { Diagnostic("assembly.search-path-not-found", fullSearchPath, "程序集搜索目录不存在。") }, manifest.ManifestPath);
                searches.Add(fullSearchPath);
            }
        }
        if (roots.Count == 0 && unityProject is null && Directory.Exists(Path.Combine(manifest.ProjectRoot, "Library", "ScriptAssemblies")))
            unityProject = manifest.ProjectRoot;

        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(
            roots,
            searches,
            UnityProjectPath: unityProject,
            BaseDirectory: manifest.ProjectRoot));
        if (!discovery.IsSuccess)
            throw new MetadataAssemblyException(discovery.Diagnostics);
        return new MetadataAssemblyLoader().Load(discovery);
    }

    private static IReadOnlyList<PlannedBatch> PlanSharedAndModules(SourceManifest manifest, MetadataAssemblyLoadResult loaded, bool cleanStale)
    {
        // 没有声明模块 typeMetadata 时，项目没有共享/sidecar 输出绑定，避免把仅包含领域 Attribute 的模型误当作共享类型。
        if (!manifest.Modules.Any(module => module.TypeMetadata.Count > 0))
            return Array.Empty<PlannedBatch>();
        var sharedRoot = Path.Combine(manifest.ProjectRoot, "VisualBridge", "Meta", "types");
        var requests = new MetadataGenerator().CreateRequests(loaded, sharedRoot, null, manifest.ManifestPath, cleanStale);
        var planner = new MetadataOutputPlanner();
        var batches = new List<PlannedBatch>();
        foreach (var group in requests.GroupBy(request => Path.GetFullPath(request.OutputRoot), StringComparer.OrdinalIgnoreCase).OrderBy(group => group.Key, StringComparer.OrdinalIgnoreCase))
        {
            var request = CombineRequests(group.ToArray(), cleanStale);
            batches.Add(new PlannedBatch("csharp", request.OutputRoot, planner.Plan(request), Array.Empty<MetadataDiagnostic>(), new[] { "csharp" }));
        }
        return batches;
    }

    private static PlannedBatch PlanCatalogs(SourceManifest manifest, MetadataAssemblyLoadResult loaded, IReadOnlyList<CSharpTypeModel> models, MetadataProviderRegistry registry, bool cleanStale)
    {
        var bindingDiagnostics = ValidateModuleOutputs(manifest, registry);
        var catalogGroups = manifest.Catalogs
            .Select(catalog => (Catalog: catalog, ProviderId: ResolveProviderId(catalog)))
            .GroupBy(value => value.ProviderId, StringComparer.Ordinal)
            .OrderBy(group => group.Key, StringComparer.Ordinal)
            .ToArray();
        var allArtifacts = new List<MetadataArtifactPlan>();
        var providerIds = new List<string>();
        var diagnostics = new List<MetadataDiagnostic>(bindingDiagnostics);
        foreach (var group in catalogGroups)
        {
            if (!registry.Registrations.Any(registration => registration.Descriptor.ProviderId == group.Key))
            {
                diagnostics.Add(Diagnostic("metadata.provider-not-registered", group.Key, $"未注册 Provider '{group.Key}'。"));
                continue;
            }
            var registration = registry.Registrations.Single(value => value.Descriptor.ProviderId == group.Key);
            var bindings = group.Select(value => CreateBinding(registration, value.Catalog, manifest.ProjectRoot)).ToArray();
            try
            {
                registry.ValidateOutputBindings(group.Key, bindings);
            }
            catch (MetadataProviderRegistryException error)
            {
                diagnostics.AddRange(error.Diagnostics);
                continue;
            }

            var optionCatalogs = new JsonArray();
            foreach (var value in group)
            {
                var catalog = new JsonObject
                {
                    ["id"] = value.Catalog.Id,
                    ["title"] = value.Catalog.Title,
                    ["output"] = value.Catalog.Output,
                };
                if (string.Equals(group.Key, "visualbridge.structured", StringComparison.Ordinal))
                {
                    var documentTypes = new JsonArray();
                    foreach (var model in models.OrderBy(model => model.FullName, StringComparer.Ordinal))
                    {
                        var attribute = model.Attributes.FirstOrDefault(candidate => candidate.AttributeTypeName.EndsWith("VisualBridgeStructuredConfigAttribute", StringComparison.Ordinal));
                        if (attribute is null || !string.Equals(StringMetadata(attribute.ConstructorArguments.ElementAtOrDefault(0)), value.Catalog.Id, StringComparison.Ordinal))
                            continue;
                        var configId = StringMetadata(attribute.ConstructorArguments.ElementAtOrDefault(1));
                        if (string.IsNullOrWhiteSpace(configId)) continue;
                        documentTypes.Add(new JsonObject { ["id"] = configId, ["editor"] = "structured", ["configTypeId"] = configId, ["catalogId"] = value.Catalog.Id });
                    }
                    catalog["documentTypes"] = documentTypes;
                }
                optionCatalogs.Add(catalog);
            }
            var optionsDocument = JsonDocument.Parse(optionCatalogs.ToJsonString());
            var options = new Dictionary<string, JsonElement>(StringComparer.Ordinal)
            {
                ["catalogs"] = optionsDocument.RootElement.Clone(),
            };
            var source = CreateSource(manifest, group.Key);
            var context = new MetadataProviderContext(source, loaded.Snapshots, models, options, manifest.ProjectRoot, CancellationToken.None);
            MetadataProviderPlan plan;
            try
            {
                plan = registry.Build(group.Key, context);
            }
            catch (MetadataProviderRegistryException error)
            {
                diagnostics.AddRange(error.Diagnostics);
                continue;
            }
            diagnostics.AddRange(plan.Diagnostics);
            if (plan.Diagnostics.Any(IsError))
                continue;
            providerIds.Add(group.Key);
            allArtifacts.AddRange(plan.Artifacts);
        }

        if (diagnostics.Any(IsError))
            return new PlannedBatch("catalogs", manifest.ProjectRoot, EmptyPlan(manifest.ProjectRoot), SortDiagnostics(diagnostics), providerIds.OrderBy(value => value, StringComparer.Ordinal).ToArray());
        if (allArtifacts.Count == 0)
        {
            var existingManifest = Path.Combine(manifest.ProjectRoot, MetadataOutputPlanner.DefaultManifestRelativePath);
            if (!File.Exists(existingManifest))
                return new PlannedBatch("catalogs", manifest.ProjectRoot, EmptyPlan(manifest.ProjectRoot), SortDiagnostics(diagnostics), providerIds.OrderBy(value => value, StringComparer.Ordinal).ToArray());
            var emptyRequest = new MetadataOutputRequest(
                manifest.ProjectRoot,
                CreateSource(manifest, "catalogs"),
                AggregateDescriptor,
                Array.Empty<MetadataArtifactPlan>(),
                new MetadataOutputPlannerOptions(CleanStaleOutputs: cleanStale),
                loaded.Snapshots);
            return new PlannedBatch("catalogs", manifest.ProjectRoot, new MetadataOutputPlanner().Plan(emptyRequest), SortDiagnostics(diagnostics), providerIds.OrderBy(value => value, StringComparer.Ordinal).ToArray());
        }

        var descriptors = providerIds.Select(id => registry.Registrations.Single(value => value.Descriptor.ProviderId == id).Descriptor).ToArray();
        var provider = CombineDescriptors(descriptors, "catalogs");
        var request = new MetadataOutputRequest(
            manifest.ProjectRoot,
            CreateSource(manifest, string.Join(",", providerIds.OrderBy(value => value, StringComparer.Ordinal))),
            provider,
            allArtifacts.OrderBy(artifact => artifact.RelativePath, StringComparer.Ordinal).ToArray(),
            new MetadataOutputPlannerOptions(CleanStaleOutputs: cleanStale),
            loaded.Snapshots);
        var planResult = new MetadataOutputPlanner().Plan(request);
        return new PlannedBatch("catalogs", manifest.ProjectRoot, planResult, SortDiagnostics(diagnostics), providerIds.OrderBy(value => value, StringComparer.Ordinal).ToArray());
    }

    private static IReadOnlyList<MetadataDiagnostic> ValidateModuleOutputs(SourceManifest manifest, MetadataProviderRegistry registry)
    {
        var diagnostics = new List<MetadataDiagnostic>();
        foreach (var module in manifest.Modules.Where(module => module.Outputs.Count > 0).OrderBy(module => module.Id, StringComparer.Ordinal))
        {
            if (string.IsNullOrWhiteSpace(module.ProviderId))
            {
                diagnostics.Add(Diagnostic("metadata.provider-id-missing", $"modules.{module.Id}.outputs", "模块 outputs 需要 providerId。"));
                continue;
            }
            var registration = registry.Registrations.FirstOrDefault(value => value.Descriptor.ProviderId == module.ProviderId);
            if (registration is null)
            {
                diagnostics.Add(Diagnostic("metadata.provider-not-registered", module.ProviderId, $"未注册 Provider '{module.ProviderId}'。"));
                continue;
            }
            try
            {
                var bindings = module.Outputs.Select(output =>
                {
                    var normalized = NormalizeProjectOutput(output.Output, manifest.ProjectRoot, $"modules.{module.Id}.outputs.{output.FormatId}.output");
                    return new MetadataProviderOutputBinding(module.ProviderId, registration.Descriptor.ModuleId, output.FormatId, output.FormatVersion, normalized, output.SchemaId);
                }).ToArray();
                registry.ValidateOutputBindings(module.ProviderId, bindings);
            }
            catch (MetadataProviderRegistryException error)
            {
                diagnostics.AddRange(error.Diagnostics);
            }
        }
        return SortDiagnostics(diagnostics);
    }

    private static MetadataOutputRequest CombineRequests(IReadOnlyList<MetadataOutputRequest> requests, bool cleanStale)
    {
        var first = requests[0];
        var provider = CombineDescriptors(requests.Select(request => request.Provider).Where(value => value is not null).Cast<MetadataProviderDescriptor>().ToArray(), Path.GetFileName(first.OutputRoot));
        return first with
        {
            Provider = provider,
            Artifacts = requests.SelectMany(request => request.Artifacts).OrderBy(artifact => artifact.RelativePath, StringComparer.Ordinal).ToArray(),
            Options = new MetadataOutputPlannerOptions(CleanStaleOutputs: cleanStale),
        };
    }

    private static MetadataProviderDescriptor CombineDescriptors(IReadOnlyList<MetadataProviderDescriptor> descriptors, string moduleId)
    {
        if (descriptors.Count == 1)
            return descriptors[0];
        return AggregateDescriptor with
        {
            ModuleId = string.IsNullOrWhiteSpace(moduleId) ? "visualbridge.metadata" : moduleId,
            Formats = descriptors.SelectMany(value => value.Formats).GroupBy(value => value.FormatId, StringComparer.Ordinal).Select(value => value.First()).OrderBy(value => value.FormatId, StringComparer.Ordinal).ToArray(),
            AttributeTypeNames = descriptors.SelectMany(value => value.AttributeTypeNames).ToHashSet(StringComparer.Ordinal),
        };
    }

    private static MetadataOutputPlan EmptyPlan(string outputRoot) => new(Path.GetFullPath(outputRoot), MetadataOutputPlanner.DefaultManifestRelativePath, Array.Empty<MetadataPlannedOutput>(), Array.Empty<MetadataStaleOutput>(), false, false);

    private static MetadataProviderOutputBinding CreateBinding(MetadataProviderRegistration registration, CatalogInput catalog, string projectRoot)
    {
        var format = registration.Descriptor.Formats.FirstOrDefault(candidate => string.Equals(candidate.FormatId, catalog.FormatId ?? candidate.FormatId, StringComparison.Ordinal))
            ?? registration.Descriptor.Formats[0];
        var output = NormalizeProjectOutput(catalog.Output, projectRoot, $"catalogs.{catalog.Id}.output");
        return new MetadataProviderOutputBinding(registration.Descriptor.ProviderId, registration.Descriptor.ModuleId, catalog.FormatId ?? format.FormatId, catalog.FormatVersion ?? format.FormatVersion, output, catalog.SchemaId);
    }

    private static MetadataSourceSnapshot CreateSource(SourceManifest manifest, string providerId) => new(
        manifest.ManifestPath,
        Path.GetFileName(manifest.ProjectRoot),
        MetadataOutputPlanner.HashBytes(manifest.Bytes),
        new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["projectRoot"] = manifest.ProjectRoot,
            ["providerId"] = providerId,
        });

    private static string? StringMetadata(MetadataValue? value) => value is StringMetadataValue text ? text.Value : null;

    private static MetadataCliEnvelope CreateEnvelope(string command, string status, SourceManifest manifest, MetadataAssemblyLoadResult loaded, IReadOnlyList<PlannedBatch> batches, IReadOnlyList<MetadataDiagnostic> diagnostics)
    {
        var providers = batches
            .SelectMany(batch => batch.ProviderIds.Select(providerId => new MetadataCliProviderInfo(
                providerId,
                providerId,
                batch.Plan.Outputs.FirstOrDefault(output => !output.IsManifest)?.RelativePath ?? string.Empty)))
            .GroupBy(provider => provider.ProviderId, StringComparer.Ordinal)
            .Select(group => group.First())
            .OrderBy(provider => provider.ProviderId, StringComparer.Ordinal)
            .ThenBy(provider => provider.OutputPath, StringComparer.Ordinal)
            .ToArray();
        var outputs = batches.SelectMany(batch => batch.Plan.Outputs.Select(output => new MetadataCliOutputInfo(
            output.RelativePath,
            output.AbsolutePath,
            output.Changed,
            output.OutputHash,
            output.SourceHash,
            output.IsManifest,
            batch.ProviderIds.Count == 1 ? batch.ProviderIds[0] : batch.Name))).OrderBy(output => output.Path, StringComparer.Ordinal).ToArray();
        var assemblyInfo = loaded.Snapshots.OrderBy(snapshot => snapshot.RelativePath, StringComparer.Ordinal).Select(snapshot => new MetadataCliAssemblyInfo(snapshot.RelativePath, snapshot.AssemblyName, snapshot.Sha256, snapshot.ModuleVersionId.ToString("D"))).ToArray();
        return new MetadataCliEnvelope(
            command,
            status,
            manifest.ManifestPath,
            manifest.ProjectRoot,
            MetadataOutputPlanner.HashBytes(manifest.Bytes),
            assemblyInfo,
            providers,
            outputs,
            SortDiagnostics(diagnostics));
    }

    private static IReadOnlyList<MetadataDiagnostic> CreateDriftDiagnostics(IEnumerable<PlannedBatch> batches)
    {
        return batches.SelectMany(batch => batch.Plan.Outputs.Where(output => output.Changed).Select(output => Diagnostic("metadata.output-drift", output.RelativePath, "输出内容或 sourceHash 与规划结果不一致。")))
            .Concat(batches.SelectMany(batch => batch.Plan.StaleOutputs.Select(output => Diagnostic("metadata.stale-output", output.RelativePath, "发现不再由当前规划生成的旧输出。"))))
            .ToArray();
    }

    private static string ResolveProviderId(CatalogInput catalog)
    {
        if (!string.IsNullOrWhiteSpace(catalog.ProviderId))
            return catalog.ProviderId!;
        return catalog.Domain.ToLowerInvariant() switch
        {
            "structured" or "visualbridge.structured" => "visualbridge.structured",
            "entity" or "visualbridge.entity" => "visualbridge.entity",
            "graph" or "visualbridge.graph" => "visualbridge.graph",
            "table" or "visualbridge.table" => "visualbridge.table",
            _ => catalog.Domain,
        };
    }

    private static string NormalizeProjectOutput(string value, string projectRoot, string path)
    {
        var normalized = NormalizeManifestRelativePath(value, path);
        var full = Path.GetFullPath(Path.Combine(projectRoot, normalized.Replace('/', Path.DirectorySeparatorChar)));
        if (!IsWithinRoot(projectRoot, full))
            throw new MetadataCliException(new[] { Diagnostic("metadata.output-path-escape", path, "输出路径必须位于目标工程根目录内。") });
        return normalized;
    }

    private static string ResolveManifestPath(string manifestDirectory, string relativePath) => Path.GetFullPath(Path.Combine(manifestDirectory, relativePath.Replace('/', Path.DirectorySeparatorChar)));

    private static bool IsWithinRoot(string root, string path)
    {
        var normalizedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        var fullPath = Path.GetFullPath(path);
        return string.Equals(normalizedRoot, fullPath, StringComparison.OrdinalIgnoreCase) || fullPath.StartsWith(normalizedRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
    }

    private static bool DirectoryNameIsConfig(string path) => string.Equals(new DirectoryInfo(path).Name, "Config", StringComparison.OrdinalIgnoreCase);

    private static string RequiredRelativePath(JsonElement value, string name, string path) => NormalizeManifestRelativePath(RequiredString(value, name, path), $"{path}.{name}");
    private static string? OptionalRelativePath(JsonElement value, string name, string path) => value.TryGetProperty(name, out _) ? NormalizeManifestRelativePath(OptionalString(value, name, path) ?? throw InvalidManifest($"{path}.{name}", "路径不能为空。"), $"{path}.{name}") : null;

    private static IReadOnlyList<string> ReadOptionalRelativePaths(JsonElement value, string name, string path)
    {
        if (!value.TryGetProperty(name, out var element)) return Array.Empty<string>();
        if (element.ValueKind != JsonValueKind.Array) throw InvalidManifest($"{path}.{name}", $"{name} 必须是数组。");
        return element.EnumerateArray().Select((item, index) => item.ValueKind == JsonValueKind.String
            ? NormalizeManifestRelativePath(item.GetString()!, $"{path}.{name}[{index}]")
            : throw InvalidManifest($"{path}.{name}[{index}]", "路径必须是字符串。")).Distinct(StringComparer.Ordinal).ToArray();
    }

    private static IReadOnlyList<string> ReadOptionalGlobArray(JsonElement value, string name, string path)
    {
        if (!value.TryGetProperty(name, out var element)) return Array.Empty<string>();
        if (element.ValueKind != JsonValueKind.Array) throw InvalidManifest($"{path}.{name}", $"{name} 必须是数组。");
        return element.EnumerateArray().Select((item, index) => item.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(item.GetString())
            ? item.GetString()!
            : throw InvalidManifest($"{path}.{name}[{index}]", "匹配规则必须是非空字符串。")).Distinct(StringComparer.Ordinal).ToArray();
    }

    private static string NormalizeManifestRelativePath(string value, string path)
    {
        var normalized = value.Replace('\\', '/');
        if (string.IsNullOrWhiteSpace(normalized) || normalized.StartsWith("/", StringComparison.Ordinal) || Path.IsPathFullyQualified(value) || normalized.Contains(':', StringComparison.Ordinal))
            throw InvalidManifest(path, "路径必须是非空项目相对路径。");
        if (normalized.Split('/').Any(segment => segment.Length == 0 || segment is "." or ".."))
        {
            if (path.Contains(".output", StringComparison.Ordinal))
                throw new MetadataCliException(new[] { Diagnostic("metadata.output-path-escape", path, "输出路径必须位于目标工程根目录内。") }, path);
            throw InvalidManifest(path, "路径不能包含空段、'.' 或 '..'。");
        }
        return normalized;
    }

    private static void ValidateNamespace(string value, string path)
    {
        if (value.Length > 128 || (value.Length > 0 && !(char.IsAsciiLetter(value[0]) || value[0] == '_')) || value.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '_' or '.')))
            throw InvalidManifest(path, "namespace 必须是 C# 标识符路径，global namespace 使用空字符串。");
    }

    private static string RequiredIdentifier(JsonElement value, string name, string path)
    {
        var text = RequiredString(value, name, path);
        if (text.Length > 128 || !char.IsAsciiLetterOrDigit(text[0]) || text.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '.' or '_' or '-')))
            throw InvalidManifest($"{path}.{name}", $"标识符 '{text}' 不符合约束。");
        return text;
    }

    private static string? OptionalIdentifier(JsonElement value, string name, string path)
    {
        var text = OptionalString(value, name, path);
        if (text is null) return null;
        if (text.Length > 128 || text.Length == 0 || !char.IsAsciiLetterOrDigit(text[0]) || text.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '.' or '_' or '-')))
            throw InvalidManifest($"{path}.{name}", $"标识符 '{text}' 不符合约束。");
        return text;
    }

    private static string RequiredString(JsonElement value, string name, string path)
    {
        if (!value.TryGetProperty(name, out var element) || element.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(element.GetString()))
            throw InvalidManifest($"{path}.{name}", $"缺少非空字符串字段 '{name}'。");
        return element.GetString()!;
    }

    private static string? OptionalString(JsonElement value, string name, string path)
    {
        if (!value.TryGetProperty(name, out var element)) return null;
        if (element.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(element.GetString()))
            throw InvalidManifest($"{path}.{name}", $"字段 '{name}' 必须是非空字符串。");
        return element.GetString();
    }

    private static int RequiredInt(JsonElement value, string name, string path)
    {
        if (!value.TryGetProperty(name, out var element) || element.ValueKind != JsonValueKind.Number || !element.TryGetInt32(out var result))
            throw InvalidManifest($"{path}.{name}", $"字段 '{name}' 必须是整数。");
        return result;
    }

    private static int? OptionalInt(JsonElement value, string name, string path)
    {
        if (!value.TryGetProperty(name, out _)) return null;
        var result = RequiredInt(value, name, path);
        if (result < 1) throw InvalidManifest($"{path}.{name}", "formatVersion 必须是正整数。");
        return result;
    }

    private static JsonElement ReadRequiredArray(JsonElement root, string name, string path)
    {
        if (!root.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Array)
            throw InvalidManifest($"{path}.{name}", $"缺少数组字段 '{name}'。");
        return value;
    }

    private static JsonElement RequiredObject(JsonElement root, string name, string path)
    {
        if (!root.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Object)
            throw InvalidManifest($"{path}.{name}", $"缺少对象字段 '{name}'。");
        return value;
    }

    private static void RejectUnknown(JsonElement value, IReadOnlyList<string> allowed, string path)
    {
        var allowedSet = allowed.ToHashSet(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
            if (!allowedSet.Contains(property.Name))
                throw InvalidManifest($"{path}.{property.Name}", $"Manifest 不允许未知字段 '{property.Name}'。");
    }

    private static MetadataCliException InvalidManifest(string path, string message) => new(new[] { Diagnostic("metadata.manifest-invalid", path, message) }, path);
    private static MetadataDiagnostic Diagnostic(string code, string path, string message) => new(MetadataDiagnosticSeverity.Error, code, path, message);
    private static bool IsError(MetadataDiagnostic diagnostic) => diagnostic.Severity == MetadataDiagnosticSeverity.Error;
    private static IReadOnlyList<MetadataDiagnostic> SortDiagnostics(IEnumerable<MetadataDiagnostic> diagnostics) => diagnostics
        .GroupBy(diagnostic => $"{diagnostic.Severity}|{diagnostic.Code}|{diagnostic.Path}|{diagnostic.Message}", StringComparer.Ordinal)
        .Select(group => group.First())
        .OrderBy(diagnostic => diagnostic.Path, StringComparer.Ordinal)
        .ThenBy(diagnostic => diagnostic.Code, StringComparer.Ordinal)
        .ThenBy(diagnostic => diagnostic.Message, StringComparer.Ordinal)
        .ToArray();

    private sealed record Command(string Name, string ManifestPath, bool CleanStale);
    private sealed record AssemblyInput(string Path, IReadOnlyList<string> SearchPaths);
    private sealed record CatalogInput(string Id, string Domain, string Title, string Output, string? ProviderId, string? FormatId, int? FormatVersion, string? SchemaId);
    private sealed record ModuleInput(string Id, string? ProviderId, string? MetadataRoot, IReadOnlyList<TypeMetadataInput> TypeMetadata, IReadOnlyList<ModuleOutputInput> Outputs);
    private sealed record TypeMetadataInput(string Namespace, string Output);
    private sealed record ModuleOutputInput(string FormatId, int FormatVersion, string Output, string? SchemaId);
    private sealed record SourceManifest(string ManifestPath, string ProjectRoot, string ManifestDirectory, byte[] Bytes, IReadOnlyList<AssemblyInput> Assemblies, IReadOnlyList<CatalogInput> Catalogs, IReadOnlyList<ModuleInput> Modules);
    private sealed record PlannedBatch(string Name, string OutputRoot, MetadataOutputPlan Plan, IReadOnlyList<MetadataDiagnostic> Diagnostics, IReadOnlyList<string> ProviderIds);
}

internal sealed class MetadataCliException : Exception
{
    public MetadataCliException(IReadOnlyList<MetadataDiagnostic> diagnostics, string? manifestPath = null, string? command = null)
        : base(string.Join(Environment.NewLine, diagnostics.Select(diagnostic => diagnostic.Message)))
    {
        Diagnostics = diagnostics;
        ManifestPath = manifestPath;
        Command = command;
    }

    public IReadOnlyList<MetadataDiagnostic> Diagnostics { get; }
    public string? ManifestPath { get; }
    public string? Command { get; }
}

internal sealed record MetadataCliExecution(int ExitCode, MetadataCliEnvelope Envelope);

internal sealed record MetadataCliEnvelope(
    string Command,
    string Status,
    string ManifestPath,
    string ProjectRoot,
    string InputHash,
    IReadOnlyList<MetadataCliAssemblyInfo> Assemblies,
    IReadOnlyList<MetadataCliProviderInfo> Providers,
    IReadOnlyList<MetadataCliOutputInfo> Outputs,
    IReadOnlyList<MetadataDiagnostic> Diagnostics);

internal sealed record MetadataCliAssemblyInfo(string RelativePath, string AssemblyName, string Sha256, string ModuleVersionId);
internal sealed record MetadataCliProviderInfo(string ProviderId, string ModuleId, string OutputPath);
internal sealed record MetadataCliOutputInfo(string Path, string AbsolutePath, bool Changed, string OutputHash, string SourceHash, bool IsManifest, string ProviderId);
