using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.Metadata.Registry;

/// <summary>严格解析 metadata-provider.json 的结果。</summary>
public sealed record MetadataProviderManifest(
    int FormatVersion,
    string ProviderId,
    string ModuleId,
    string EntryAssembly,
    string EntryType,
    string AssemblySha256,
    MetadataVersion MetadataApiVersion,
    MetadataVersion ProviderVersion,
    IReadOnlyList<string> AttributeTypeNames,
    IReadOnlyList<MetadataFormatDescriptor> Formats,
    string ManifestPath = "")
{
    public MetadataProviderDescriptor ToDescriptor() => new(
        ProviderId,
        ModuleId,
        MetadataApiVersion,
        ProviderVersion,
        Formats,
        new HashSet<string>(AttributeTypeNames, StringComparer.Ordinal));
}

/// <summary>Provider 在注册表中的受信任状态。</summary>
public sealed record MetadataProviderRegistration(
    MetadataProviderManifest? Manifest,
    MetadataProviderDescriptor Descriptor,
    IVisualBridgeMetadataProvider? Provider,
    string? AssemblyPath,
    bool IsBuiltIn);

/// <summary>项目输出绑定，用于检查格式兼容和重复输出。</summary>
public sealed record MetadataProviderOutputBinding(
    string ProviderId,
    string ModuleId,
    string FormatId,
    int FormatVersion,
    string OutputPath,
    string? SchemaId = null);

/// <summary>Registry 的兼容版本和受信任根配置。</summary>
public sealed class MetadataProviderRegistryOptions
{
    public MetadataProviderRegistryOptions(
        MetadataVersion? cliMetadataApiVersion = null,
        string? trustedProviderRoot = null,
        IReadOnlyDictionary<string, int>? existingFormatVersions = null)
    {
        CliMetadataApiVersion = cliMetadataApiVersion ?? MetadataVersion.CurrentApiVersion;
        TrustedProviderRoot = trustedProviderRoot;
        ExistingFormatVersions = existingFormatVersions ?? new Dictionary<string, int>(StringComparer.Ordinal);
    }

    public MetadataVersion CliMetadataApiVersion { get; }

    public string? TrustedProviderRoot { get; }

    /// <summary>键为 moduleId + "|" + formatId，值为旧产物的 formatVersion。</summary>
    public IReadOnlyDictionary<string, int> ExistingFormatVersions { get; }
}

/// <summary>Provider 注册失败时携带可机器读取的诊断。</summary>
public sealed class MetadataProviderRegistryException : Exception
{
    public MetadataProviderRegistryException(IReadOnlyList<MetadataDiagnostic> diagnostics)
        : base(string.Join(Environment.NewLine, diagnostics.Select(diagnostic => $"{diagnostic.Code}: {diagnostic.Path}: {diagnostic.Message}")))
    {
        Diagnostics = diagnostics;
    }

    public IReadOnlyList<MetadataDiagnostic> Diagnostics { get; }

    public string Code => Diagnostics.Count == 0 ? "metadata.provider-registration-failed" : Diagnostics[0].Code;
}

/// <summary>
/// 管理内置和外部 Metadata Provider。外部程序集只有在清单、路径、Hash、版本和入口类型全部通过后才会实例化。
/// </summary>
public sealed class MetadataProviderRegistry
{
    private static readonly Regex IdentifierPattern = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly Regex VersionPattern = new("^[0-9]+\\.[0-9]+\\.[0-9]+$", RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly Regex HashPattern = new("^sha256:[a-f0-9]{64}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly string[] ManifestFields =
    {
        "formatVersion", "providerId", "moduleId", "entryAssembly", "entryType", "assemblySha256",
        "metadataApiVersion", "providerVersion", "attributeTypeNames", "formats",
    };
    private static readonly string[] FormatFields = { "formatId", "formatVersion", "schemaId" };
    private readonly Dictionary<string, MetadataProviderRegistration> registrations = new(StringComparer.Ordinal);
    private readonly HashSet<string> registeredFormats = new(StringComparer.Ordinal);
    private readonly HashSet<string> boundFormats = new(StringComparer.Ordinal);
    private readonly Dictionary<string, MetadataProviderOutputBinding> outputPaths = new(StringComparer.Ordinal);
    private readonly MetadataProviderRegistryOptions options;

    public MetadataProviderRegistry(MetadataProviderRegistryOptions? options = null)
    {
        this.options = options ?? new MetadataProviderRegistryOptions();
    }

    public IReadOnlyList<MetadataProviderRegistration> Registrations => registrations.Values
        .OrderBy(registration => registration.Descriptor.ProviderId, StringComparer.Ordinal)
        .ToArray();

    /// <summary>注册平台固定的 shared type 和四个领域 Provider 描述。</summary>
    public void RegisterBuiltIns()
    {
        foreach (var descriptor in BuiltInDescriptors())
        {
            if (string.Equals(descriptor.ProviderId, "visualbridge.structured", StringComparison.Ordinal))
                RegisterBuiltIn(new StructuredMetadataProvider());
            else if (string.Equals(descriptor.ProviderId, "visualbridge.entity", StringComparison.Ordinal))
                RegisterBuiltIn(new EntityMetadataProvider());
            else if (string.Equals(descriptor.ProviderId, "visualbridge.graph", StringComparison.Ordinal))
                RegisterBuiltIn(new GraphMetadataProvider());
            else if (string.Equals(descriptor.ProviderId, "visualbridge.table", StringComparison.Ordinal))
                RegisterBuiltIn(new TableMetadataProvider());
            else
                RegisterBuiltIn(descriptor);
        }
    }

    public MetadataProviderRegistration RegisterBuiltIn(
        MetadataProviderDescriptor descriptor,
        IEnumerable<MetadataProviderOutputBinding>? outputBindings = null)
    {
        ValidateDescriptorShape(descriptor, "builtin");
        ValidateCompatibility(descriptor);
        var registration = new MetadataProviderRegistration(null, descriptor, null, null, true);
        ValidateUniqueRegistration(registration);
        ValidateOutputBindings(registration, outputBindings ?? Array.Empty<MetadataProviderOutputBinding>());
        registrations.Add(descriptor.ProviderId, registration);
        AddRegisteredFormats(descriptor);
        return registration;
    }

    public MetadataProviderRegistration RegisterBuiltIn(
        IVisualBridgeMetadataProvider provider,
        IEnumerable<MetadataProviderOutputBinding>? outputBindings = null)
    {
        ArgumentNullException.ThrowIfNull(provider);
        var descriptor = provider.Descriptor ?? throw Failure("metadata.provider-descriptor-null", "provider.Descriptor", "Provider Descriptor 不能为空。");
        ValidateDescriptorShape(descriptor, "builtin");
        ValidateCompatibility(descriptor);
        var registration = new MetadataProviderRegistration(null, descriptor, provider, null, true);
        ValidateUniqueRegistration(registration);
        ValidateOutputBindings(registration, outputBindings ?? Array.Empty<MetadataProviderOutputBinding>());
        registrations.Add(descriptor.ProviderId, registration);
        AddRegisteredFormats(descriptor);
        return registration;
    }

    /// <summary>读取并校验外部 metadata-provider.json，校验完成后再加载入口类型。</summary>
    public MetadataProviderRegistration RegisterExternal(
        string manifestPath,
        string? trustedProviderRoot = null,
        IEnumerable<MetadataProviderOutputBinding>? outputBindings = null)
    {
        var manifest = ReadManifest(manifestPath);
        var root = trustedProviderRoot ?? options.TrustedProviderRoot ?? Path.GetDirectoryName(Path.GetFullPath(manifestPath));
        if (string.IsNullOrWhiteSpace(root))
            throw Failure("metadata.provider-root-missing", manifestPath, "未提供受信任的 Provider 工具根目录。");

        var trustedRoot = GetFullPath(root, "metadata.provider-root-invalid", manifestPath);
        var assemblyPath = ResolveTrustedAssemblyPath(trustedRoot, manifest.EntryAssembly, manifestPath);
        ValidateCompatibility(manifest.ToDescriptor());
        ValidateUniqueRegistration(manifest.ProviderId, manifest.ModuleId, manifest.Formats);

        var actualHash = ComputeSha256(assemblyPath);
        if (!string.Equals(actualHash, manifest.AssemblySha256, StringComparison.Ordinal))
            throw Failure("metadata.provider-hash-mismatch", manifest.EntryAssembly, $"Provider 程序集 Hash 不匹配，清单为 {manifest.AssemblySha256}，实际为 {actualHash}。");

        var provider = LoadProvider(assemblyPath, manifest.EntryType, manifest.EntryAssembly);
        var descriptor = provider.Descriptor ?? throw Failure("metadata.provider-descriptor-null", manifest.EntryType, "Provider Descriptor 不能为空。");
        ValidateDescriptorShape(descriptor, manifest.EntryType);
        ValidateDescriptorConsistency(manifest, descriptor);
        var registration = new MetadataProviderRegistration(manifest, descriptor, provider, assemblyPath, false);
        ValidateOutputBindings(registration, outputBindings ?? Array.Empty<MetadataProviderOutputBinding>());
        registrations.Add(descriptor.ProviderId, registration);
        AddRegisteredFormats(descriptor);
        return registration;
    }

    /// <summary>为已注册 Provider 校验项目输出绑定，不会写入或覆盖输出文件。</summary>
    public void ValidateOutputBindings(
        string providerId,
        IEnumerable<MetadataProviderOutputBinding> outputBindings)
    {
        if (!registrations.TryGetValue(providerId, out var registration))
            throw Failure("metadata.provider-not-registered", providerId, $"未注册 Provider '{providerId}'。");
        ValidateOutputBindings(registration, outputBindings);
    }

    public MetadataProviderPlan Build(string providerId, MetadataProviderContext context)
    {
        if (!registrations.TryGetValue(providerId, out var registration))
            throw Failure("metadata.provider-not-registered", providerId, $"未注册 Provider '{providerId}'。");
        if (registration.Provider is null)
            throw Failure("metadata.provider-not-executable", providerId, "该内置 Provider 尚未提供可执行实现。");
        return registration.Provider.Build(context);
    }

    public static MetadataProviderManifest ReadManifest(string manifestPath)
    {
        if (string.IsNullOrWhiteSpace(manifestPath) || !File.Exists(manifestPath))
            throw Failure("metadata.provider-manifest-not-found", manifestPath, "Provider 注册清单不存在。");
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllBytes(manifestPath));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                throw Failure("metadata.provider-manifest-invalid", manifestPath, "Provider 注册清单必须是 JSON 对象。");
            RejectUnknownProperties(root, ManifestFields, manifestPath);
            EnsureRequiredProperties(root, ManifestFields, manifestPath);
            var formatVersion = RequiredInt(root, "formatVersion", manifestPath);
            if (formatVersion != 1)
                throw Failure("metadata.provider-manifest-version", $"{manifestPath}.formatVersion", "Provider 注册清单 formatVersion 必须为 1。");
            var providerId = RequiredString(root, "providerId", manifestPath);
            var moduleId = RequiredString(root, "moduleId", manifestPath);
            ValidateIdentifier(providerId, $"{manifestPath}.providerId");
            ValidateIdentifier(moduleId, $"{manifestPath}.moduleId");
            var entryAssembly = RequiredString(root, "entryAssembly", manifestPath);
            ValidateRelativePath(entryAssembly, $"{manifestPath}.entryAssembly");
            var entryType = RequiredString(root, "entryType", manifestPath);
            var assemblySha256 = RequiredString(root, "assemblySha256", manifestPath);
            if (!HashPattern.IsMatch(assemblySha256))
                throw Failure("metadata.provider-manifest-invalid", $"{manifestPath}.assemblySha256", "assemblySha256 必须是 sha256: 后跟 64 位小写十六进制摘要。");
            var metadataApiVersion = ParseVersion(RequiredString(root, "metadataApiVersion", manifestPath), $"{manifestPath}.metadataApiVersion");
            var providerVersion = ParseVersion(RequiredString(root, "providerVersion", manifestPath), $"{manifestPath}.providerVersion");
            var attributes = ReadStringArray(root, "attributeTypeNames", manifestPath, requireItems: false);
            var formats = ReadFormats(root, manifestPath);
            return new MetadataProviderManifest(formatVersion, providerId, moduleId, entryAssembly, entryType, assemblySha256,
                metadataApiVersion, providerVersion, attributes, formats, Path.GetFullPath(manifestPath));
        }
        catch (JsonException error)
        {
            throw Failure("metadata.provider-manifest-invalid", manifestPath, $"Provider 注册清单 JSON 无法解析：{error.Message}");
        }
    }

    public static IReadOnlyList<MetadataProviderDescriptor> BuiltInDescriptors()
    {
        const string schemaRoot = "https://visualbridge.dev/schema/";
        return new[]
        {
            new MetadataProviderDescriptor("csharp", "shared", MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0),
                new[] { new MetadataFormatDescriptor("visualbridge.type-metadata", 1, schemaRoot + "visualbridge-type-metadata.schema.json") },
                new HashSet<string>(new[] { "VisualBridge.Runtime.VisualBridgeFieldAttribute", "VisualBridge.Runtime.VisualBridgeReferenceAttribute" }, StringComparer.Ordinal)),
            BuiltIn("visualbridge.structured", "visualbridge.structured", "visualbridge.structured.catalog", "visualbridge-structured-catalog.schema.json", "VisualBridge.Runtime.VisualBridgeStructuredCatalogAttribute", "VisualBridge.Runtime.VisualBridgeStructuredConfigAttribute"),
            BuiltIn("visualbridge.entity", "visualbridge.entity", "visualbridge.entity.catalog", "visualbridge-entity-catalog.schema.json",
                "VisualBridge.Runtime.VisualBridgeEntityCatalogAttribute",
                "VisualBridge.Runtime.VisualBridgeEntityComponentGroupAttribute",
                "VisualBridge.Runtime.VisualBridgeEntityTypeAttribute",
                "VisualBridge.Runtime.VisualBridgeEntityComponentAttribute",
                "VisualBridge.Runtime.VisualBridgeFieldAttribute",
                "VisualBridge.Runtime.VisualBridgeReferenceAttribute"),
            BuiltIn("visualbridge.graph", "visualbridge.graph", "visualbridge.graph.catalog", "visualbridge-graph-catalog.schema.json",
                "VisualBridge.Runtime.VisualBridgeGraphCatalogAttribute",
                "VisualBridge.Runtime.VisualBridgeGraphDataTypeAttribute",
                "VisualBridge.Runtime.VisualBridgeGraphTypeAttribute",
                "VisualBridge.Runtime.VisualBridgeNodeTypeAttribute",
                "VisualBridge.Runtime.VisualBridgePortAttribute",
                "VisualBridge.Runtime.VisualBridgeDynamicPortGroupAttribute",
                "VisualBridge.Runtime.VisualBridgeFieldAttribute",
                "VisualBridge.Runtime.VisualBridgeReferenceAttribute",
                "VisualBridge.Runtime.VisualBridgeGraphNodeConstraintAttribute",
                "VisualBridge.Runtime.VisualBridgeGraphInitialNodeAttribute"),
            BuiltIn("visualbridge.table", "visualbridge.table", "visualbridge.table.catalog", "visualbridge-table-catalog.schema.json",
                "VisualBridge.Runtime.VisualBridgeTableCatalogAttribute",
                "VisualBridge.Runtime.VisualBridgeTableTypeAttribute",
                "VisualBridge.Runtime.VisualBridgeTableColumnAttribute",
                "VisualBridge.Runtime.VisualBridgeFieldAttribute",
                "VisualBridge.Runtime.VisualBridgeReferenceAttribute"),
        };

        static MetadataProviderDescriptor BuiltIn(string providerId, string moduleId, string formatId, string schemaFile, params string[] attributes) =>
            new(providerId, moduleId, MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0),
                new[] { new MetadataFormatDescriptor(formatId, string.Equals(formatId, "visualbridge.graph.catalog", StringComparison.Ordinal) ? 4 : 1, "https://visualbridge.dev/schema/" + schemaFile) },
                new HashSet<string>(attributes, StringComparer.Ordinal));
    }

    private static IVisualBridgeMetadataProvider LoadProvider(string assemblyPath, string entryTypeName, string path)
    {
        Assembly assembly;
        try
        {
            assembly = AssemblyLoadContext.Default.LoadFromAssemblyPath(assemblyPath);
        }
        catch (Exception error) when (error is FileLoadException or BadImageFormatException or FileNotFoundException)
        {
            throw Failure("metadata.provider-assembly-load-failed", path, $"Provider 程序集无法加载：{error.Message}");
        }

        var typeName = entryTypeName.Split(',', 2, StringSplitOptions.TrimEntries)[0];
        var assemblyQualifier = entryTypeName.Contains(',', StringComparison.Ordinal)
            ? entryTypeName.Split(',', 2, StringSplitOptions.TrimEntries)[1]
            : string.Empty;
        if (assemblyQualifier.Length > 0 && !string.Equals(assemblyQualifier, assembly.GetName().Name, StringComparison.Ordinal))
            throw Failure("metadata.provider-entry-type-invalid", path, $"Provider 入口类型 '{entryTypeName}' 的程序集限定符与入口程序集不一致。");
        var entryType = assembly.GetType(typeName, throwOnError: false, ignoreCase: false);
        if (entryType is null)
            throw Failure("metadata.provider-entry-type-invalid", path, $"Provider 入口类型 '{entryTypeName}' 不存在于程序集 '{assembly.GetName().Name}'。");
        if (!typeof(IVisualBridgeMetadataProvider).IsAssignableFrom(entryType) || entryType.IsAbstract || entryType.IsInterface)
            throw Failure("metadata.provider-entry-type-invalid", path, $"Provider 入口类型 '{entryTypeName}' 必须实现 IVisualBridgeMetadataProvider。");
        if (entryType.GetConstructor(Type.EmptyTypes) is null)
            throw Failure("metadata.provider-entry-type-invalid", path, $"Provider 入口类型 '{entryTypeName}' 必须提供公共无参构造函数。");
        try
        {
            return (IVisualBridgeMetadataProvider)Activator.CreateInstance(entryType)!;
        }
        catch (Exception error)
        {
            throw Failure("metadata.provider-entry-type-invalid", path, $"Provider 入口类型 '{entryTypeName}' 无法实例化：{error.Message}");
        }
    }

    private void ValidateUniqueRegistration(MetadataProviderRegistration registration)
    {
        ValidateUniqueRegistration(registration.Descriptor.ProviderId, registration.Descriptor.ModuleId, registration.Descriptor.Formats);
    }

    private void ValidateUniqueRegistration(string providerId, string moduleId, IReadOnlyList<MetadataFormatDescriptor> formats)
    {
        if (registrations.ContainsKey(providerId))
            throw Failure("metadata.duplicate-provider", providerId, $"Provider '{providerId}' 已注册。");
        foreach (var format in formats)
        {
            var key = FormatKey(moduleId, format.FormatId);
            if (registeredFormats.Contains(key))
                throw Failure("metadata.duplicate-format", key, $"模块 '{moduleId}' 的格式 '{format.FormatId}' 已注册。");
        }
    }

    private void ValidateOutputBindings(MetadataProviderRegistration registration, IEnumerable<MetadataProviderOutputBinding> bindings)
    {
        var pendingFormats = new HashSet<string>(StringComparer.Ordinal);
        var pendingOutputs = new HashSet<string>(StringComparer.Ordinal);
        foreach (var binding in bindings)
        {
            if (!string.Equals(binding.ProviderId, registration.Descriptor.ProviderId, StringComparison.Ordinal))
                throw Failure("metadata.output-provider-mismatch", binding.ProviderId, "输出绑定的 providerId 与注册 Provider 不一致。");
            if (!string.Equals(binding.ModuleId, registration.Descriptor.ModuleId, StringComparison.Ordinal))
                throw Failure("metadata.output-module-mismatch", binding.ModuleId, "输出绑定的 moduleId 与 Provider Descriptor 不一致。");
            ValidateRelativePath(binding.OutputPath, "output");
            var format = registration.Descriptor.Formats.FirstOrDefault(candidate => string.Equals(candidate.FormatId, binding.FormatId, StringComparison.Ordinal));
            if (format is null)
                throw Failure("metadata.output-format-unknown", binding.FormatId, $"Provider 不支持格式 '{binding.FormatId}'。");
            if (format.FormatVersion != binding.FormatVersion || (binding.SchemaId is not null && !string.Equals(format.SchemaId, binding.SchemaId, StringComparison.Ordinal)))
                throw Failure("metadata.format-incompatible", binding.FormatId, $"格式 '{binding.FormatId}' 的版本或 schemaId 与 Provider Descriptor 不兼容，旧产物保持不变。");
            var formatKey = FormatKey(binding.ModuleId, binding.FormatId);
            if (!pendingFormats.Add(formatKey) || boundFormats.Contains(formatKey))
                throw Failure("metadata.duplicate-format", formatKey, $"模块 '{binding.ModuleId}' 的格式 '{binding.FormatId}' 重复绑定。");
            var normalizedOutput = NormalizeRelativePath(binding.OutputPath);
            if (!pendingOutputs.Add(normalizedOutput) || outputPaths.ContainsKey(normalizedOutput))
                throw Failure("metadata.duplicate-output", normalizedOutput, $"输出路径 '{normalizedOutput}' 重复绑定。");
            if (options.ExistingFormatVersions.TryGetValue(formatKey, out var oldVersion) && oldVersion != binding.FormatVersion)
                throw Failure("metadata.format-incompatible", formatKey, $"输出格式版本从 {oldVersion} 变为 {binding.FormatVersion}，旧产物保持不变。");
        }

        foreach (var binding in bindings)
        {
            boundFormats.Add(FormatKey(binding.ModuleId, binding.FormatId));
            outputPaths[NormalizeRelativePath(binding.OutputPath)] = binding;
        }
    }

    private void AddRegisteredFormats(MetadataProviderDescriptor descriptor)
    {
        foreach (var format in descriptor.Formats)
            registeredFormats.Add(FormatKey(descriptor.ModuleId, format.FormatId));
    }

    private void ValidateDescriptorShape(MetadataProviderDescriptor descriptor, string path)
    {
        if (descriptor.Formats is null || descriptor.AttributeTypeNames is null)
            throw Failure("metadata.provider-descriptor-invalid", path, "Provider Descriptor 的 formats 和 attributeTypeNames 不能为空。");
        ValidateIdentifier(descriptor.ProviderId, $"{path}.providerId");
        ValidateIdentifier(descriptor.ModuleId, $"{path}.moduleId");
        if (descriptor.Formats.Count == 0)
            throw Failure("metadata.provider-descriptor-invalid", path, "Provider Descriptor 至少需要一种格式。");
        var formatIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var format in descriptor.Formats)
        {
            ValidateIdentifier(format.FormatId, $"{path}.formats.{format.FormatId}");
            if (format.FormatVersion < 1 || string.IsNullOrWhiteSpace(format.SchemaId) || !formatIds.Add(format.FormatId))
                throw Failure("metadata.provider-descriptor-invalid", path, "Provider Descriptor 包含无效或重复格式。");
        }
    }

    private void ValidateCompatibility(MetadataProviderDescriptor descriptor)
    {
        var cli = options.CliMetadataApiVersion;
        if (descriptor.MetadataApiVersion.Major != cli.Major)
            throw Failure("metadata.api-major-incompatible", descriptor.ProviderId, $"Provider metadataApiVersion {descriptor.MetadataApiVersion} 与 CLI {cli} 的主版本不兼容。");
        if (descriptor.MetadataApiVersion.Minor > cli.Minor)
            throw Failure("metadata.api-minor-incompatible", descriptor.ProviderId, $"Provider metadataApiVersion {descriptor.MetadataApiVersion} 高于 CLI 支持的 {cli} 次版本。");
    }

    private static void ValidateDescriptorConsistency(MetadataProviderManifest manifest, MetadataProviderDescriptor descriptor)
    {
        var diagnostics = new List<MetadataDiagnostic>();
        AddIf(!string.Equals(manifest.ProviderId, descriptor.ProviderId, StringComparison.Ordinal), "providerId", "Provider Descriptor 的 providerId 与注册清单不一致。");
        AddIf(!string.Equals(manifest.ModuleId, descriptor.ModuleId, StringComparison.Ordinal), "moduleId", "Provider Descriptor 的 moduleId 与注册清单不一致。");
        AddIf(manifest.MetadataApiVersion != descriptor.MetadataApiVersion, "metadataApiVersion", "Provider Descriptor 的 metadataApiVersion 与注册清单不一致。");
        AddIf(manifest.ProviderVersion != descriptor.ProviderVersion, "providerVersion", "Provider Descriptor 的 providerVersion 与注册清单不一致。");
        var manifestAttributes = new HashSet<string>(manifest.AttributeTypeNames, StringComparer.Ordinal);
        var descriptorAttributes = new HashSet<string>(descriptor.AttributeTypeNames, StringComparer.Ordinal);
        AddIf(!manifestAttributes.SetEquals(descriptorAttributes), "attributeTypeNames", "Provider Descriptor 的 Attribute 全名集合与注册清单不一致。");
        var manifestFormats = manifest.Formats.OrderBy(format => format.FormatId, StringComparer.Ordinal).ToArray();
        var descriptorFormats = descriptor.Formats.OrderBy(format => format.FormatId, StringComparer.Ordinal).ToArray();
        AddIf(manifestFormats.Length != descriptorFormats.Length || manifestFormats.Zip(descriptorFormats).Any(pair => pair.First != pair.Second), "formats", "Provider Descriptor 的 formats 与注册清单不一致。");
        if (diagnostics.Count > 0)
            throw new MetadataProviderRegistryException(diagnostics);

        void AddIf(bool condition, string path, string message)
        {
            if (condition) diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "metadata.provider-descriptor-mismatch", path, message));
        }
    }

    private static IReadOnlyList<MetadataFormatDescriptor> ReadFormats(JsonElement root, string path)
    {
        if (!root.TryGetProperty("formats", out var value) || value.ValueKind != JsonValueKind.Array || value.GetArrayLength() == 0)
            throw Failure("metadata.provider-manifest-invalid", $"{path}.formats", "formats 必须是非空数组。");
        var result = new List<MetadataFormatDescriptor>();
        var keys = new HashSet<string>(StringComparer.Ordinal);
        var index = 0;
        foreach (var element in value.EnumerateArray())
        {
            var itemPath = $"{path}.formats[{index++}]";
            if (element.ValueKind != JsonValueKind.Object)
                throw Failure("metadata.provider-manifest-invalid", itemPath, "format 必须是对象。");
            RejectUnknownProperties(element, FormatFields, itemPath);
            EnsureRequiredProperties(element, FormatFields, itemPath);
            var formatId = RequiredString(element, "formatId", itemPath);
            ValidateIdentifier(formatId, $"{itemPath}.formatId");
            var formatVersion = RequiredInt(element, "formatVersion", itemPath);
            if (formatVersion < 1)
                throw Failure("metadata.provider-manifest-invalid", $"{itemPath}.formatVersion", "formatVersion 必须为正整数。");
            var schemaId = RequiredString(element, "schemaId", itemPath);
            if (!keys.Add(formatId))
                throw Failure("metadata.provider-manifest-invalid", $"{itemPath}.formatId", $"formatId '{formatId}' 重复。");
            result.Add(new MetadataFormatDescriptor(formatId, formatVersion, schemaId));
        }
        return result;
    }

    private static IReadOnlyList<string> ReadStringArray(JsonElement root, string name, string path, bool requireItems)
    {
        if (!root.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Array)
            throw Failure("metadata.provider-manifest-invalid", $"{path}.{name}", $"{name} 必须是数组。");
        var result = new List<string>();
        var index = 0;
        foreach (var item in value.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(item.GetString()))
                throw Failure("metadata.provider-manifest-invalid", $"{path}.{name}[{index}]", $"{name} 只能包含非空字符串。");
            var text = item.GetString()!;
            if (!result.Contains(text, StringComparer.Ordinal))
                result.Add(text);
            else
                throw Failure("metadata.provider-manifest-invalid", $"{path}.{name}[{index}]", $"{name} 不能包含重复值。");
            index++;
        }
        if (requireItems && result.Count == 0)
            throw Failure("metadata.provider-manifest-invalid", $"{path}.{name}", $"{name} 不能为空。");
        return result;
    }

    private static MetadataVersion ParseVersion(string value, string path)
    {
        if (!VersionPattern.IsMatch(value))
            throw Failure("metadata.provider-manifest-invalid", path, "版本必须使用 major.minor.patch 格式。");
        var parts = value.Split('.').Select(int.Parse).ToArray();
        return new MetadataVersion(parts[0], parts[1], parts[2]);
    }

    private static string RequiredString(JsonElement root, string name, string path)
    {
        if (!root.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(value.GetString()))
            throw Failure("metadata.provider-manifest-invalid", $"{path}.{name}", $"缺少非空字符串字段 '{name}'。");
        return value.GetString()!;
    }

    private static int RequiredInt(JsonElement root, string name, string path)
    {
        if (!root.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var result))
            throw Failure("metadata.provider-manifest-invalid", $"{path}.{name}", $"缺少整数字段 '{name}'。");
        return result;
    }

    private static void RejectUnknownProperties(JsonElement root, IReadOnlyList<string> allowed, string path)
    {
        var allowedSet = new HashSet<string>(allowed, StringComparer.Ordinal);
        foreach (var property in root.EnumerateObject())
            if (!allowedSet.Contains(property.Name))
                throw Failure("metadata.provider-manifest-unknown-field", $"{path}.{property.Name}", $"Provider 注册清单不允许未知字段 '{property.Name}'。");
    }

    private static void EnsureRequiredProperties(JsonElement root, IReadOnlyList<string> requiredProperties, string path)
    {
        foreach (var required in requiredProperties)
            if (!root.TryGetProperty(required, out _))
                throw Failure("metadata.provider-manifest-invalid", $"{path}.{required}", $"缺少必填字段 '{required}'。");
    }

    private static void ValidateIdentifier(string value, string path)
    {
        if (!IdentifierPattern.IsMatch(value))
            throw Failure("metadata.provider-manifest-invalid", path, $"标识符 '{value}' 不符合约束。");
    }

    private static void ValidateRelativePath(string value, string path)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Contains('\\') || value.Contains(':') || Path.IsPathRooted(value))
            throw Failure("metadata.provider-path-invalid", path, $"路径 '{value}' 必须是受限的相对路径。");
        var normalized = value.Replace('\\', '/');
        if (normalized.StartsWith('/') || normalized.Split('/').Any(segment => segment is "." or ".." or ""))
            throw Failure("metadata.provider-path-invalid", path, $"路径 '{value}' 不能包含绝对路径、空段或越界段。");
    }

    private static string ResolveTrustedAssemblyPath(string trustedRoot, string entryAssembly, string path)
    {
        ValidateRelativePath(entryAssembly, $"{path}.entryAssembly");
        var fullPath = Path.GetFullPath(Path.Combine(trustedRoot, entryAssembly.Replace('/', Path.DirectorySeparatorChar)));
        if (!IsWithinRoot(trustedRoot, fullPath))
            throw Failure("metadata.provider-root-escape", entryAssembly, "Provider 程序集路径越出受信任工具根目录。");
        if (!File.Exists(fullPath))
            throw Failure("metadata.provider-assembly-not-found", entryAssembly, "Provider 程序集不存在。");
        var resolved = new FileInfo(fullPath).ResolveLinkTarget(true)?.FullName;
        if (resolved is not null && !IsWithinRoot(trustedRoot, Path.GetFullPath(resolved)))
            throw Failure("metadata.provider-root-escape", entryAssembly, "Provider 程序集符号链接越出受信任工具根目录。");
        return fullPath;
    }

    private static string GetFullPath(string path, string code, string diagnosticPath)
    {
        try { return Path.GetFullPath(path); }
        catch (Exception error) { throw Failure(code, diagnosticPath, $"路径无效：{error.Message}"); }
    }

    private static bool IsWithinRoot(string root, string path)
    {
        var rootWithSeparator = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root)) + Path.DirectorySeparatorChar;
        var fullPath = Path.GetFullPath(path);
        return fullPath.StartsWith(rootWithSeparator, StringComparison.OrdinalIgnoreCase)
            || string.Equals(fullPath, Path.TrimEndingDirectorySeparator(Path.GetFullPath(root)), StringComparison.OrdinalIgnoreCase);
    }

    private static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return "sha256:" + Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    private static string NormalizeRelativePath(string path) => path.Replace('\\', '/');

    private static string FormatKey(string moduleId, string formatId) => moduleId + "|" + formatId;

    private static MetadataProviderRegistryException Failure(string code, string? path, string message) =>
        new(new[] { new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, code, path ?? string.Empty, message) });
}
