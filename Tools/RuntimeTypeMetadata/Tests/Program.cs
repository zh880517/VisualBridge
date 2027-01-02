#nullable disable warnings

using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;
using VisualBridge.Metadata.Registry;
using VisualBridge.RuntimeTypeMetadata;

namespace VisualBridge.RuntimeTypeMetadata.Tests;

internal static class Program
{
    private static readonly string RepositoryRoot = FindRepositoryRoot();
    private static readonly string RuntimeProject = Path.Combine(RepositoryRoot, "Tools", "RuntimeTypeMetadata", "RuntimeTypeMetadata.csproj");
    private static readonly string FixturesRoot = Path.Combine(RepositoryRoot, "Tools", "RuntimeTypeMetadata", "Tests", "Fixtures");
    private static readonly string ProviderFixtureProject = Path.Combine(FixturesRoot, "Provider", "Fixture.MetadataProvider.csproj");
    private static readonly string StructuredFixtureProject = Path.Combine(FixturesRoot, "Structured", "Fixture.Structured.csproj");
    private static readonly string EntityFixtureProject = Path.Combine(FixturesRoot, "Entity", "Fixture.Entity.csproj");
    private static readonly string GraphFixtureProject = Path.Combine(FixturesRoot, "Graph", "Fixture.Graph.csproj");
    private static readonly string TableFixtureProject = Path.Combine(FixturesRoot, "Table", "Fixture.Table.csproj");
    private static readonly string DataVisitFixtureProject = Path.Combine(FixturesRoot, "DataVisit", "Fixture.DataVisit.csproj");

    public static int Main()
    {
        var work = Path.Combine(Path.GetTempPath(), "visualbridge-runtime-metadata-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        try
        {
            BuildFixtures();
            var rootOutput = Path.Combine(FixturesRoot, "Root", "bin", "Release", "net10.0");
            var dependencyPath = Path.Combine(rootOutput, "Fixture.Dependency.dll");
            var rootPath = Path.Combine(rootOutput, "Fixture.Root.dll");
            var runtimePath = Path.Combine(rootOutput, "VisualBridge.Runtime.dll");
            Assert(File.Exists(rootPath), "root fixture was not built");
            Assert(File.Exists(dependencyPath), "dependency fixture was not built");
            Assert(File.Exists(runtimePath), "runtime fixture was not built");

            TestMetadataOnlyLoad(rootPath, work);
            TestDataVisitMetadata(work);
            TestDataVisitScannerValidation();
            TestDataVisitCodegenDiagnostics(work);
            TestDataVisitVerticalSliceDrift(work);
            TestAssemblySnapshots(rootPath);
            TestManifestAndSearchPath(rootPath, dependencyPath, runtimePath, work);
            TestMissingDependency(rootPath, dependencyPath, work);
            TestDuplicateSimpleName(rootPath, dependencyPath, work);
            TestMissingRoot(work);
            TestInvalidArchitecture(work);
            TestUnityFallback(rootPath, dependencyPath, runtimePath, work);
            TestAttributeModel(work);
            TestTypeCycle(work);
            TestDuplicateFields(work);
            TestInvalidMetadata();
            TestDeterministicOutputPlanner(work);
            TestSharedAndModuleMetadata(rootPath, work);
            TestProviderRegistry(work);
            TestStructuredProvider(work);
            TestEntityProvider(work);
            TestGraphProvider(work);
            TestTableProvider(work);
            TestMetadataCli(work);
            Console.WriteLine("RuntimeTypeMetadata T02/T03/T04/T05/T06/T07/T08/T09/T10/T11 tests passed.");
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
        finally
        {
            TryDelete(work);
        }
    }

    private static void TestMetadataOnlyLoad(string rootPath, string work)
    {
        var marker = Path.Combine(work, "static-constructor.marker");
        var output = Path.Combine(work, "metadata-only");
        var result = RunRuntime(new[] { "--assembly", rootPath, "--output", output, "--search-path", Path.GetDirectoryName(rootPath)! },
            new Dictionary<string, string?> { ["VB_METADATA_FIXTURE_MARKER"] = marker });
        Assert(result.ExitCode == 0, $"metadata-only load failed: {result.StandardError}");
        Assert(Directory.GetFiles(output, "*.vbtypes.json").Length > 0, "metadata output was not written");
        Assert(!File.Exists(marker), "metadata load executed the fixture static constructor");
    }

    private static void TestDataVisitMetadata(string work)
    {
        var output = Path.Combine(FixturesRoot, "DataVisit", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.DataVisit.dll");
        var ledger = Path.Combine(work, "DataVisit.typeids.json");
        File.WriteAllText(ledger, "{\"formatVersion\":1,\"catalogs\":[{\"catalogKey\":\"game.action\",\"catalogId\":4,\"types\":[{\"typeKey\":\"game.action.child\",\"wireTypeId\":516,\"clrName\":\"old\",\"kind\":\"class\",\"status\":\"active\",\"aliases\":[],\"fields\":[]},{\"typeKey\":\"game.action.damage\",\"wireTypeId\":260,\"clrName\":\"old\",\"kind\":\"class\",\"status\":\"active\",\"aliases\":[],\"fields\":[]}]}]}");
        var generated = Path.Combine(work, "DataVisit.schema.json");
        var result = RunRuntime("metadata", "datavisit", "generate", "--assembly", assemblyPath, "--search-path", output, "--ledger", ledger, "--output", generated);
        Assert(result.ExitCode == 0, $"DataVisit metadata generate failed: {result.StandardError}");
        using var document = JsonDocument.Parse(File.ReadAllBytes(generated));
        var damage = document.RootElement.GetProperty("types").EnumerateArray().Single(value => value.GetProperty("typeKey").GetString() == "game.action.damage");
        Assert(damage.GetProperty("wireTypeId").GetInt32() == 260, "DataVisit metadata did not consume ledger wire ID");
        var child = damage.GetProperty("fields").EnumerateArray().Single(value => value.GetProperty("fieldKey").GetString() == "Child");
        Assert(child.GetProperty("isDynamic").GetBoolean(), "DataVisit dynamic field was not detected metadata-only");
        var check = RunRuntime("metadata", "datavisit", "check", "--assembly", assemblyPath, "--search-path", output, "--ledger", ledger, "--output", generated);
        Assert(check.ExitCode == 0, $"DataVisit metadata check failed: {check.StandardError}");
        var codegen = Path.Combine(work, "DataVisit.Generated");
        var generatedCode = RunRuntime("metadata", "datavisit", "codegen", "--schema", generated, "--output", codegen, "--namespace", "Fixture.Generated", "--class-name", "DataVisitRegistryFixture");
        Assert(generatedCode.ExitCode == 0, $"DataVisit codegen failed: {generatedCode.StandardError}");
        var generatedCodePath = Path.Combine(codegen, "DataVisitRegistryFixture.cs");
        var generatedCodeBytes = File.ReadAllBytes(generatedCodePath);
        Assert(File.ReadAllText(generatedCodePath).Contains("DataVisitRegistry.RegisterManifest", StringComparison.Ordinal), "generated registry manifest hash missing");
        var compileProject = Path.Combine(work, "DataVisit.Generated.csproj");
        var runtimeSource = Path.Combine(RepositoryRoot, "Packages", "com.kyle.datavisit", "Runtime");
        File.WriteAllText(compileProject, string.Join(Environment.NewLine, new[]
        {
            "<Project Sdk=\"Microsoft.NET.Sdk\">",
            "  <PropertyGroup><TargetFramework>net10.0</TargetFramework><LangVersion>latest</LangVersion><Nullable>enable</Nullable><AllowUnsafeBlocks>true</AllowUnsafeBlocks><EnableDefaultCompileItems>false</EnableDefaultCompileItems></PropertyGroup>",
            "  <ItemGroup>",
            $"    <Compile Include=\"{EscapeXml(runtimeSource)}\\**\\*.cs\" />",
            $"    <Compile Include=\"{EscapeXml(generatedCodePath)}\" />",
            $"    <Reference Include=\"Fixture.DataVisit\"><HintPath>{EscapeXml(assemblyPath)}</HintPath></Reference>",
            "  </ItemGroup>",
            "</Project>",
        }));
        var compile = RunProcess("dotnet", new[] { "build", compileProject, "--nologo", "--verbosity", "quiet" }, RepositoryRoot, null);
        Assert(compile.ExitCode == 0, $"DataVisit generated C# did not compile: {compile.StandardError}");

        var multiCatalog = Path.Combine(work, "DataVisit.multi.schema.json");
        File.WriteAllText(multiCatalog, "{\"formatVersion\":1,\"types\":[{\"catalogKey\":\"a\",\"catalogId\":1,\"typeKey\":\"a.one\",\"clrName\":\"Fixture.DataVisit.DamageEvent\",\"kind\":\"class\",\"wireTypeId\":257,\"fields\":[]},{\"catalogKey\":\"b\",\"catalogId\":2,\"typeKey\":\"b.two\",\"clrName\":\"Fixture.DataVisit.DamageEvent\",\"kind\":\"class\",\"wireTypeId\":258,\"fields\":[]}]}" );
        var multiResult = RunRuntime("metadata", "datavisit", "codegen", "--schema", multiCatalog, "--output", Path.Combine(work, "multi-codegen"));
        Assert(multiResult.ExitCode == 1 && HasDiagnosticCode(multiResult, "datavisit.codegen-multiple-catalogs"), "DataVisit codegen accepted multiple catalogs without a deterministic diagnostic");
        var unsupported = Path.Combine(work, "DataVisit.unsupported.schema.json");
        File.WriteAllText(unsupported, "{\"formatVersion\":1,\"types\":[{\"catalogKey\":\"a\",\"catalogId\":1,\"typeKey\":\"a.one\",\"clrName\":\"Fixture.DataVisit.DamageEvent\",\"kind\":\"class\",\"wireTypeId\":257,\"fields\":[{\"name\":\"Amount\",\"fieldIndex\":1,\"tag\":1,\"shape\":\"primitive\",\"typeName\":\"System.Decimal\"}]}]}" );
        var unsupportedResult = RunRuntime("metadata", "datavisit", "codegen", "--schema", unsupported, "--output", Path.Combine(work, "unsupported-codegen"));
        Assert(unsupportedResult.ExitCode == 1 && HasDiagnosticCode(unsupportedResult, "datavisit.codegen-primitive-unsupported"), "DataVisit codegen accepted unsupported decimal primitive");
        var keywordSchema = Path.Combine(work, "DataVisit.keyword.schema.json");
        File.WriteAllText(keywordSchema, "{\"formatVersion\":1,\"types\":[{\"catalogKey\":\"a\",\"catalogId\":1,\"typeKey\":\"a.keyword\",\"clrName\":\"Fixture.DataVisit.DamageEvent\",\"kind\":\"class\",\"wireTypeId\":257,\"fields\":[{\"name\":\"class\",\"fieldIndex\":1,\"tag\":1,\"shape\":\"primitive\",\"typeName\":\"System.Int32\"}]}]}" );
        var keywordOutput = Path.Combine(work, "keyword-codegen");
        var keywordResult = RunRuntime("metadata", "datavisit", "codegen", "--schema", keywordSchema, "--output", keywordOutput);
        Assert(keywordResult.ExitCode == 0 && File.ReadAllText(Path.Combine(keywordOutput, "DataVisitGeneratedRegistry.cs")).Contains("value.@class", StringComparison.Ordinal), "DataVisit codegen did not escape C# keyword identifiers");
        var secondCodegen = RunRuntime("metadata", "datavisit", "codegen", "--schema", generated, "--output", codegen, "--namespace", "Fixture.Generated", "--class-name", "DataVisitRegistryFixture");
        Assert(secondCodegen.ExitCode == 0 && generatedCodeBytes.AsSpan().SequenceEqual(File.ReadAllBytes(generatedCodePath)), "DataVisit codegen is not byte stable");
        File.AppendAllText(generated, "drift");
        var drift = RunRuntime("metadata", "datavisit", "check", "--assembly", assemblyPath, "--search-path", output, "--ledger", ledger, "--output", generated);
        Assert(drift.ExitCode == 2 && HasDiagnosticCode(drift, "datavisit.output-drift"), "DataVisit metadata drift was not fail-closed");
    }

    private static void TestDataVisitVerticalSliceDrift(string work)
    {
        var schema = Path.Combine(RepositoryRoot, "UnityProject", "Assets", "VisualBridgeGenerated", "DataVisit", "DataVisit.schema.json");
        var generatedSource = Path.Combine(RepositoryRoot, "UnityProject", "Assets", "VisualBridgeGenerated", "DataVisit", "DataVisitVerticalSlice.g.cs");
        var output = Path.Combine(work, "vertical-slice-codegen");
        var result = RunRuntime("metadata", "datavisit", "codegen", "--schema", schema, "--output", output,
            "--namespace", "VisualBridge.Generated.DataVisit", "--class-name", "DataVisitVerticalSliceRegistry");
        Assert(result.ExitCode == 0, $"DataVisit vertical slice codegen failed: {result.StandardError}");
        var generated = Path.Combine(output, "DataVisitVerticalSliceRegistry.cs");
        Assert(File.ReadAllBytes(generated).AsSpan().SequenceEqual(File.ReadAllBytes(generatedSource)),
            "DataVisit vertical slice registry drifted from the canonical CLI codegen output");
        Assert(File.ReadLines(generatedSource).FirstOrDefault()?.Contains("Generated by VisualBridge RuntimeTypeMetadata", StringComparison.Ordinal) == true,
            "DataVisit vertical slice registry is missing the generator header");
        using var envelope = JsonDocument.Parse(result.StandardOutput);
        var schemaHash = envelope.RootElement.GetProperty("schemaHash").GetString();
        Assert(schemaHash is not null && schemaHash.StartsWith("sha256:", StringComparison.Ordinal) && schemaHash.Length == 71,
            "DataVisit vertical slice schema hash is not canonical SHA-256");

        var compileProject = Path.Combine(work, "vertical-slice-compile.csproj");
        var runtimeSource = Path.Combine(RepositoryRoot, "Packages", "com.kyle.datavisit", "Runtime");
        var modelSource = Path.Combine(RepositoryRoot, "UnityProject", "Assets", "VisualBridgeGenerated", "DataVisit", "DataVisitVerticalSlice.Models.cs");
        File.WriteAllText(compileProject, string.Join(Environment.NewLine, new[]
        {
            "<Project Sdk=\"Microsoft.NET.Sdk\">",
            "  <PropertyGroup>",
            "    <OutputType>Library</OutputType>",
            "    <TargetFramework>net10.0</TargetFramework>",
            "    <LangVersion>9.0</LangVersion>",
            "    <Nullable>enable</Nullable>",
            "    <AllowUnsafeBlocks>true</AllowUnsafeBlocks>",
            "    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>",
            "  </PropertyGroup>",
            "  <ItemGroup>",
            $"    <Compile Include=\"{EscapeXml(runtimeSource)}\\**\\*.cs\" />",
            $"    <Compile Include=\"{EscapeXml(modelSource)}\" />",
            $"    <Compile Include=\"{EscapeXml(generatedSource)}\" />",
            "  </ItemGroup>",
            "</Project>",
        }));
        var compile = RunProcess("dotnet", new[] { "build", compileProject, "--nologo", "--verbosity", "quiet" }, RepositoryRoot, null);
        Assert(compile.ExitCode == 0, $"DataVisit vertical slice generated C# did not compile: {compile.StandardError}");
    }

    private static void TestDataVisitScannerValidation()
    {
        var catalog = new CSharpAttributeData("DataVisitCatalogAttribute",
            new MetadataValue[] { new StringMetadataValue("fixture.invalid"), new NumberMetadataValue(1) },
            new Dictionary<string, MetadataValue>(), "");
        var typeId = new CSharpAttributeData("DataVisitTypeIdAttribute",
            new MetadataValue[] { new StringMetadataValue("fixture.invalid.type") },
            new Dictionary<string, MetadataValue>(), "");
        var integer = new CSharpTypeReferenceModel("System.Int32", "System.Int32", CSharpTypeReferenceKind.Primitive, true, false, Array.Empty<CSharpTypeReferenceModel>());
        static CSharpAttributeData Field(int index) => new("VisitFieldAttribute",
            new MetadataValue[] { new NumberMetadataValue(index), new NumberMetadataValue(1) },
            new Dictionary<string, MetadataValue>(), "");
        var fields = new[]
        {
            new CSharpFieldModel("private", "PrivateField", "invalid", "System.Int32", new[] { Field(1) }, TypeReference: integer, IsPublic: false),
            new CSharpFieldModel("readonly", "ReadonlyField", "invalid", "System.Int32", new[] { Field(2) }, TypeReference: integer, IsReadOnly: true, IsPublic: true),
            new CSharpFieldModel("static", "StaticField", "invalid", "System.Int32", new[] { Field(3) }, TypeReference: integer, IsStatic: true, IsPublic: true),
            new CSharpFieldModel("zero", "ZeroField", "invalid", "System.Int32", new[] { Field(0) }, TypeReference: integer, IsPublic: true),
        };
        var model = new CSharpTypeModel("invalid", "Fixture.Invalid", "Fixture", CSharpTypeKind.Class, fields, new[] { catalog, typeId });
        var result = new DataVisitMetadataScanner().Scan(new[] { model });
        Assert(result.Diagnostics.Any(diagnostic => diagnostic.Code == "datavisit.field-not-public-instance"), "DataVisit scanner accepted inaccessible fields");
        Assert(result.Diagnostics.Any(diagnostic => diagnostic.Code == "datavisit.field-index-invalid"), "DataVisit scanner accepted fieldIndex zero");
    }

    private static void TestDataVisitCodegenDiagnostics(string work)
    {
        static JsonObject Type(string catalog, string key, string clrName, JsonArray? fields = null) => new()
        {
            ["catalogKey"] = catalog,
            ["catalogId"] = catalog == "first" ? 1 : 2,
            ["typeKey"] = key,
            ["clrName"] = clrName,
            ["kind"] = "class",
            ["wireTypeId"] = catalog == "first" ? 257 : 258,
            ["fields"] = fields ?? new JsonArray(),
        };
        var schemas = new (string Name, JsonObject Schema, string Code)[]
        {
            ("multiple", new JsonObject { ["formatVersion"] = 1, ["types"] = new JsonArray(Type("first", "first.type", "Fixture.First"), Type("second", "second.type", "Fixture.Second")) }, "datavisit.codegen-multiple-catalogs"),
            ("decimal", new JsonObject { ["formatVersion"] = 1, ["types"] = new JsonArray(Type("first", "first.type", "Fixture.First", new JsonArray(new JsonObject { ["name"] = "Amount", ["fieldIndex"] = 1, ["tag"] = 1, ["shape"] = "primitive", ["typeName"] = "System.Decimal" }))) }, "datavisit.codegen-primitive-unsupported"),
            ("generic", new JsonObject { ["formatVersion"] = 1, ["types"] = new JsonArray(Type("first", "first.type", "Fixture.Generic`1")) }, "datavisit.codegen-generic-type"),
        };
        foreach (var item in schemas)
        {
            var schemaPath = Path.Combine(work, item.Name + ".schema.json");
            var output = Path.Combine(work, item.Name + ".generated");
            File.WriteAllText(schemaPath, item.Schema.ToJsonString());
            var result = RunRuntime("metadata", "datavisit", "codegen", "--schema", schemaPath, "--output", output);
            Assert(result.ExitCode == 1 && HasDiagnosticCode(result, item.Code), $"DataVisit codegen diagnostic {item.Code} was not stable");
        }
        var keywordSchema = Path.Combine(work, "keyword.schema.json");
        var keywordOutput = Path.Combine(work, "keyword.generated");
        File.WriteAllText(keywordSchema, new JsonObject
        {
            ["formatVersion"] = 1,
            ["types"] = new JsonArray(Type("first", "first.type", "Fixture.First", new JsonArray(new JsonObject { ["name"] = "class", ["fieldIndex"] = 1, ["tag"] = 1, ["shape"] = "primitive", ["typeName"] = "System.Int32" }))),
        }.ToJsonString());
        var keywordResult = RunRuntime("metadata", "datavisit", "codegen", "--schema", keywordSchema, "--output", keywordOutput);
        Assert(keywordResult.ExitCode == 0 && File.ReadAllText(Path.Combine(keywordOutput, "DataVisitGeneratedRegistry.cs")).Contains("value.@class", StringComparison.Ordinal), "DataVisit codegen did not escape a C# keyword field");
    }

    private static string EscapeXml(string value) => value.Replace("&", "&amp;", StringComparison.Ordinal).Replace("\"", "&quot;", StringComparison.Ordinal);

    private static void TestManifestAndSearchPath(string rootPath, string dependencyPath, string runtimePath, string work)
    {
        var input = Path.Combine(work, "manifest-input");
        var search = Path.Combine(input, "search");
        Directory.CreateDirectory(search);
        var rootCopy = Path.Combine(input, "Fixture.Root.dll");
        File.Copy(rootPath, rootCopy);
        File.Copy(dependencyPath, Path.Combine(search, "Fixture.Dependency.dll"));
        File.Copy(runtimePath, Path.Combine(search, "VisualBridge.Runtime.dll"));
        var manifest = Path.Combine(input, "VisualBridge.metadata.json");
        File.WriteAllText(manifest, """{"formatVersion":1,"assemblies":[{"path":"Fixture.Root.dll","searchPaths":["search"]}],"catalogs":[],"modules":[],"compatibility":{}}""");
        var result = RunRuntime("--manifest", manifest, "--output", Path.Combine(work, "manifest-output"));
        Assert(result.ExitCode == 0, $"manifest load failed: {result.StandardError}");
    }

    private static void TestAssemblySnapshots(string rootPath)
    {
        var request = new AssemblyDiscoveryRequest(
            new[] { rootPath },
            new[] { Path.GetDirectoryName(rootPath)! },
            BaseDirectory: RepositoryRoot);
        var discovery = new AssemblyDiscovery().Discover(request);
        Assert(discovery.IsSuccess, $"snapshot discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        Assert(loaded.Snapshots.Count >= 3, "dependency closure did not produce assembly snapshots");
        var root = loaded.Snapshots.Single(snapshot => snapshot.AssemblyName == "Fixture.Root");
        Assert(root.RelativePath.Contains('/', StringComparison.Ordinal), "snapshot path was not normalized");
        Assert(root.ModuleVersionId != Guid.Empty, "snapshot MVID is empty");
        Assert(root.Sha256.StartsWith("sha256:", StringComparison.Ordinal), "snapshot hash is not SHA-256");
        Assert(root.AssemblyReferences.Any(reference => reference.StartsWith("Fixture.Dependency", StringComparison.Ordinal)), "snapshot references were not recorded");
    }

    private static void TestMissingDependency(string rootPath, string dependencyPath, string work)
    {
        var input = Path.Combine(work, "missing-input");
        Directory.CreateDirectory(input);
        var rootCopy = Path.Combine(input, "Fixture.Root.dll");
        File.Copy(rootPath, rootCopy);
        var result = RunRuntime("--assembly", rootCopy, "--output", Path.Combine(work, "missing-output"));
        Assert(result.ExitCode != 0, "missing dependency unexpectedly succeeded");
        Assert(HasDiagnosticCode(result, "dependency-missing"), $"missing dependency diagnostic absent: {result.StandardError}");
    }

    private static void TestDuplicateSimpleName(string rootPath, string dependencyPath, string work)
    {
        var input = Path.Combine(work, "duplicate-input");
        var first = Path.Combine(input, "one");
        var second = Path.Combine(input, "two");
        Directory.CreateDirectory(first);
        Directory.CreateDirectory(second);
        var rootCopy = Path.Combine(input, "Fixture.Root.dll");
        File.Copy(rootPath, rootCopy);
        File.Copy(dependencyPath, Path.Combine(first, "Fixture.Dependency.dll"));
        var alternate = Path.Combine(FixturesRoot, "AlternateDependency", "bin", "Release", "net10.0", "Fixture.Dependency.dll");
        File.Copy(alternate, Path.Combine(second, "Fixture.Dependency.dll"));
        var runtime = Path.Combine(FixturesRoot, "VisualBridgeRuntime", "bin", "Release", "net10.0", "VisualBridge.Runtime.dll");
        File.Copy(runtime, Path.Combine(first, "VisualBridge.Runtime.dll"));
        var result = RunRuntime("--assembly", rootCopy, "--output", Path.Combine(work, "duplicate-output"), "--search-path", first, "--search-path", second);
        Assert(result.ExitCode != 0, "duplicate simple name unexpectedly succeeded");
        Assert(HasDiagnosticCode(result, "duplicate-simple-name"), $"duplicate diagnostic absent: {result.StandardError}");
    }

    private static void TestMissingRoot(string work)
    {
        var result = RunRuntime("--assembly", Path.Combine(work, "does-not-exist.dll"), "--output", Path.Combine(work, "missing-root-output"));
        Assert(result.ExitCode != 0, "missing root unexpectedly succeeded");
        Assert(HasDiagnosticCode(result, "root-not-found"), $"missing root diagnostic absent: {result.StandardError}");
    }

    private static void TestInvalidArchitecture(string work)
    {
        var invalid = Path.Combine(work, "invalid.dll");
        File.WriteAllText(invalid, "this is not a managed assembly");
        var result = RunRuntime("--assembly", invalid, "--output", Path.Combine(work, "invalid-output"));
        Assert(result.ExitCode != 0, "invalid assembly unexpectedly succeeded");
        Assert(HasAnyDiagnosticCode(result, "invalid-architecture", "invalid-image"), $"invalid assembly diagnostic absent: {result.StandardError}");
    }

    private static void TestUnityFallback(string rootPath, string dependencyPath, string runtimePath, string work)
    {
        var project = Path.Combine(work, "UnityFixture");
        var scriptAssemblies = Path.Combine(project, "Library", "ScriptAssemblies");
        Directory.CreateDirectory(scriptAssemblies);
        File.Copy(rootPath, Path.Combine(scriptAssemblies, "Fixture.Root.dll"));
        File.Copy(dependencyPath, Path.Combine(scriptAssemblies, "Fixture.Dependency.dll"));
        File.Copy(runtimePath, Path.Combine(scriptAssemblies, "VisualBridge.Runtime.dll"));
        var result = RunRuntime("--unity-project", project, "--output", Path.Combine(work, "unity-output"));
        Assert(result.ExitCode == 0, $"Unity fallback failed: {result.StandardError}{result.StandardOutput}");
        Assert(Directory.GetFiles(Path.Combine(work, "unity-output"), "*.vbtypes.json").Length > 0, "Unity fallback produced no metadata");
    }

    private static void BuildFixtures()
    {
        foreach (var project in new[]
        {
            Path.Combine(FixturesRoot, "VisualBridgeRuntime", "VisualBridge.Runtime.csproj"),
            Path.Combine(FixturesRoot, "Dependency", "Fixture.Dependency.csproj"),
            Path.Combine(FixturesRoot, "AlternateDependency", "Fixture.Dependency.csproj"),
            Path.Combine(FixturesRoot, "AttributeModel", "Fixture.AttributeModel.csproj"),
            Path.Combine(FixturesRoot, "Cycle", "Fixture.Cycle.csproj"),
            Path.Combine(FixturesRoot, "DuplicateFields", "Fixture.DuplicateFields.csproj"),
            ProviderFixtureProject,
            StructuredFixtureProject,
            EntityFixtureProject,
            GraphFixtureProject,
            TableFixtureProject,
            DataVisitFixtureProject,
            Path.Combine(FixturesRoot, "Root", "Fixture.Root.csproj"),
        })
        {
            var result = RunProcess("dotnet", new[] { "build", project, "--configuration", "Release", "--nologo", "--verbosity", "quiet" }, RepositoryRoot, null);
            Assert(result.ExitCode == 0, $"fixture build failed for {project}: {result.StandardError}");
        }
    }

    private static void TestAttributeModel(string work)
    {
        var output = Path.Combine(FixturesRoot, "AttributeModel", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.AttributeModel.dll");
        var request = new AssemblyDiscoveryRequest(
            new[] { assemblyPath },
            new[] { output },
            BaseDirectory: RepositoryRoot);
        var discovery = new AssemblyDiscovery().Discover(request);
        Assert(discovery.IsSuccess, $"attribute fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");

        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        var scanner = new MetadataModelScanner();
        IReadOnlyList<CSharpTypeModel> first;
        try
        {
            first = scanner.Scan(loaded);
        }
        catch (MetadataModelScanException error)
        {
            throw new InvalidOperationException(string.Join(Environment.NewLine, error.Diagnostics.Select(diagnostic => $"{diagnostic.Code}: {diagnostic.Path}: {diagnostic.Message}")), error);
        }
        Assert(first.Any(model => model.FullName == "Fixture.AttributeModel.AttributeFixtureModel"), "attribute fixture type was not scanned");
        var model = first.Single(value => value.FullName == "Fixture.AttributeModel.AttributeFixtureModel");
        Assert(model.TypeId.StartsWith("type:", StringComparison.Ordinal), "type identity is not stable hash based");
        Assert(!model.TypeId.Contains(model.FullName, StringComparison.Ordinal), "type identity leaked the C# full name");
        Assert(model.SourcePath.Contains('/', StringComparison.Ordinal), "type source path was not normalized");
        Assert(!Path.IsPathFullyQualified(model.SourcePath.Split("::", StringSplitOptions.None)[0]), "type source path leaked an absolute path");

        var unknownTypeAttribute = model.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("UnknownFixtureAttribute", StringComparison.Ordinal));
        Assert(unknownTypeAttribute.ConstructorArguments.Count == 4, "unknown attribute constructor arguments were not preserved");
        Assert(unknownTypeAttribute.ConstructorArguments[0] is StringMetadataValue { Value: "class" }, "string attribute argument was not preserved");
        Assert(unknownTypeAttribute.ConstructorArguments[1] is TypeMetadataValue typeValue
            && typeValue.TypeName.Contains("Dictionary", StringComparison.Ordinal)
            && typeValue.TypeId.StartsWith("type:", StringComparison.Ordinal), "typeof attribute argument was not preserved");
        Assert(unknownTypeAttribute.ConstructorArguments[2] is EnumMetadataValue { MemberName: "Second", NumericValue: 2 }, "enum attribute argument was not preserved");
        Assert(unknownTypeAttribute.ConstructorArguments[3] is ArrayMetadataValue { Values.Count: 2 } arrayValue
            && arrayValue.Values[1] is NullMetadataValue, "array and null attribute arguments were not preserved");
        Assert(unknownTypeAttribute.NamedArguments.TryGetValue("Note", out var note)
            && note is StringMetadataValue { Value: "extra" }, "named attribute argument was not preserved");

        var field = model.Fields.Single(value => value.Name == "Value");
        Assert(field.Id == "value", "VisualBridge field identity was not preserved");
        var unknownFieldAttribute = field.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("UnknownFixtureAttribute", StringComparison.Ordinal));
        Assert(unknownFieldAttribute.ConstructorArguments[1] is NullMetadataValue, "null attribute argument was not preserved");
        Assert(field.SourcePath.Contains("field:Value", StringComparison.Ordinal), "field declaration path was not recorded");
        Assert(field.AssemblyName == "Fixture.AttributeModel", "field assembly source was not recorded");

        var options = new JsonSerializerOptions { WriteIndented = false, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
        options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
        var firstBytes = JsonSerializer.SerializeToUtf8Bytes(first, options);
        using var loadedAgain = new MetadataAssemblyLoader().Load(discovery);
        var secondBytes = JsonSerializer.SerializeToUtf8Bytes(scanner.Scan(loadedAgain), options);
        Assert(firstBytes.AsSpan().SequenceEqual(secondBytes), "repeated scans did not produce canonical bytes");
    }

    private static void TestTypeCycle(string work)
    {
        var output = Path.Combine(FixturesRoot, "Cycle", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.Cycle.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(
            new[] { assemblyPath },
            new[] { output },
            BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"cycle fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        try
        {
            _ = new MetadataModelScanner().Scan(loaded);
            throw new InvalidOperationException("type cycle unexpectedly scanned successfully");
        }
        catch (MetadataModelScanException error)
        {
            Assert(error.Diagnostics.Any(diagnostic => diagnostic.Code == "metadata.type-cycle"), "type cycle diagnostic was absent");
        }
    }

    private static void TestDuplicateFields(string work)
    {
        var output = Path.Combine(FixturesRoot, "DuplicateFields", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.DuplicateFields.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(
            new[] { assemblyPath },
            new[] { output },
            BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"duplicate fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        try
        {
            _ = new MetadataModelScanner().Scan(loaded);
            throw new InvalidOperationException("duplicate field IDs unexpectedly scanned successfully");
        }
        catch (MetadataModelScanException error)
        {
            Assert(error.Diagnostics.Any(diagnostic => diagnostic.Code == "metadata.duplicate-field"), "duplicate field diagnostic was absent");
        }
    }

    private static void TestInvalidMetadata()
    {
        var output = Path.Combine(FixturesRoot, "AttributeModel", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.AttributeModel.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(
            new[] { assemblyPath },
            new[] { output },
            BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"invalid metadata fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        try
        {
            _ = new MetadataModelScanner().Scan(loaded, "Fixture.DoesNotExist");
            throw new InvalidOperationException("empty metadata scan unexpectedly succeeded");
        }
        catch (MetadataModelScanException error)
        {
            Assert(error.Diagnostics.Any(diagnostic => diagnostic.Code == "metadata.no-types"), "invalid metadata diagnostic was absent");
        }
    }

    private static void TestDeterministicOutputPlanner(string work)
    {
        var planner = new MetadataOutputPlanner();
        var output = Path.Combine(work, "planner-output");
        var firstRequest = CreatePlannerRequest(output, value: "one", includeSecondArtifact: true);
        var first = planner.Generate(firstRequest);
        var firstArtifact = first.Plan.Outputs.Single(plan => plan.RelativePath == "catalog.json");
        var firstBytes = File.ReadAllBytes(firstArtifact.AbsolutePath);
        var repeated = planner.Check(CreatePlannerRequest(output, value: "one", includeSecondArtifact: true));
        Assert(repeated.IsCurrent, "repeated planner input drifted");
        Assert(firstBytes.AsSpan().SequenceEqual(repeated.Plan.Outputs.Single(plan => plan.RelativePath == "catalog.json").Bytes), "canonical output bytes changed between runs");
        Assert(!firstBytes.Contains((byte)0xEF), "canonical output unexpectedly contains a UTF-8 BOM");
        Assert(firstBytes[^1] == (byte)'\n', "canonical output does not end with LF");
        Assert(GetJsonProperty(firstBytes, "sourceHash").StartsWith("sha256:", StringComparison.Ordinal), "semantic sourceHash was not written");
        Assert(firstArtifact.OutputHash != firstArtifact.SourceHash, "semantic sourceHash and output hash were not kept separate");

        var changedField = planner.Plan(CreatePlannerRequest(output, value: "two", includeSecondArtifact: true));
        Assert(changedField.Outputs.Single(plan => plan.RelativePath == "catalog.json").SourceHash != firstArtifact.SourceHash, "field drift did not change sourceHash");
        var changedProvider = planner.Plan(CreatePlannerRequest(output, value: "one", includeSecondArtifact: true, providerVersion: new MetadataVersion(2, 0, 0)));
        Assert(changedProvider.Outputs.Single(plan => plan.RelativePath == "catalog.json").SourceHash != firstArtifact.SourceHash, "provider version drift did not change sourceHash");
        var changedSchema = planner.Plan(CreatePlannerRequest(output, value: "one", includeSecondArtifact: true, schemaId: "schema-v2"));
        Assert(changedSchema.Outputs.Single(plan => plan.RelativePath == "catalog.json").SourceHash != firstArtifact.SourceHash, "schema drift did not change sourceHash");
        var changedAssembly = planner.Plan(CreatePlannerRequest(output, value: "one", includeSecondArtifact: true, assemblyHash: "sha256:bbbb"));
        Assert(changedAssembly.Outputs.Single(plan => plan.RelativePath == "catalog.json").SourceHash != firstArtifact.SourceHash, "assembly hash drift did not change sourceHash");
        var changedAbsolutePath = planner.Plan(CreatePlannerRequest(output, value: "one", includeSecondArtifact: true, absolutePath: Path.Combine(work, "another-machine", "source.csproj")));
        Assert(changedAbsolutePath.Outputs.Single(plan => plan.RelativePath == "catalog.json").SourceHash == firstArtifact.SourceHash, "absolute path changed semantic sourceHash");

        var missingCheckRoot = Path.Combine(work, "planner-check-only");
        var missingCheck = planner.Check(CreatePlannerRequest(missingCheckRoot, value: "one", includeSecondArtifact: false));
        Assert(!missingCheck.IsCurrent, "check unexpectedly passed for missing output");
        Assert(!Directory.Exists(missingCheckRoot), "Check created an output directory");

        var interruptedRequest = CreatePlannerRequest(output, value: "interrupted", includeSecondArtifact: true);
        var beforeInterrupted = File.ReadAllBytes(firstArtifact.AbsolutePath);
        try
        {
            planner.Generate(interruptedRequest, _ => throw new InvalidOperationException("simulated interruption"));
            throw new InvalidOperationException("interrupted generation unexpectedly succeeded");
        }
        catch (InvalidOperationException error) when (error.Message == "simulated interruption")
        {
            Assert(beforeInterrupted.AsSpan().SequenceEqual(File.ReadAllBytes(firstArtifact.AbsolutePath)), "interrupted generation replaced an existing output");
        }

        var conflictPlan = planner.Plan(CreatePlannerRequest(output, value: "conflict", includeSecondArtifact: true));
        try
        {
            planner.Apply(conflictPlan, plan => File.WriteAllText(plan.AbsolutePath, "changed after planning"));
            throw new InvalidOperationException("changed-before-replace conflict was not rejected");
        }
        catch (MetadataOutputConflictException)
        {
            Assert(File.ReadAllText(conflictPlan.Outputs[0].AbsolutePath) == "changed after planning", "conflict handling overwrote the changed output");
        }

        var staleRequest = CreatePlannerRequest(output, value: "one", includeSecondArtifact: false);
        var staleCheck = planner.Check(staleRequest);
        Assert(staleCheck.Plan.StaleOutputs.Any(stale => stale.RelativePath == "secondary.json"), "stale output was not reported from the manifest");
        planner.Generate(staleRequest);
        Assert(File.Exists(Path.Combine(output, "secondary.json")), "Generate removed stale output without clean policy");
        var cleanRequest = CreatePlannerRequest(output, value: "one", includeSecondArtifact: false, cleanStale: true);
        planner.Generate(cleanRequest);
        Assert(!File.Exists(Path.Combine(output, "secondary.json")), "clean stale policy did not remove stale output");
        Assert(planner.Check(cleanRequest).IsCurrent, "outputs were not current after stale cleanup");
    }

    private static void TestSharedAndModuleMetadata(string rootPath, string work)
    {
        var attributePath = Path.Combine(FixturesRoot, "AttributeModel", "bin", "Release", "net10.0", "Fixture.AttributeModel.dll");
        var projectRoot = Path.Combine(work, "T05Project");
        var manifestDirectory = Path.Combine(projectRoot, "Config");
        var sharedRoot = Path.Combine(projectRoot, "VisualBridge", "Meta", "types");
        Directory.CreateDirectory(manifestDirectory);
        var manifest = Path.Combine(manifestDirectory, "VisualBridge.metadata.json");
        File.WriteAllText(manifest, """{"formatVersion":1,"assemblies":[],"catalogs":[],"modules":[{"id":"fixture.module","typeMetadata":[{"namespace":"Fixture.AttributeModel","output":"VisualBridge/Generated/Meta/modules/fixture.module/Fixture.AttributeModel.vbtypes.json"}]}],"compatibility":{}}""");
        var result = RunRuntime(new[] { "--assembly", attributePath, "--output", sharedRoot, "--manifest", manifest });
        Assert(result.ExitCode == 0, $"shared/module metadata generation failed: {result.StandardError}");
        var shared = Path.Combine(sharedRoot, "Fixture.AttributeModel.vbtypes.json");
        var sidecar = Path.Combine(projectRoot, "VisualBridge", "Generated", "Meta", "modules", "fixture.module", "Fixture.AttributeModel.vbtypes.json");
        Assert(File.Exists(shared), "shared type metadata was not generated");
        Assert(File.Exists(sidecar), "module sidecar was not generated under Generated/Meta/modules");
        using var sharedDocument = JsonDocument.Parse(File.ReadAllBytes(shared));
        Assert(sharedDocument.RootElement.GetProperty("namespace").GetString() == "Fixture.AttributeModel", "shared metadata namespace was incorrect");
        Assert(sharedDocument.RootElement.GetProperty("sourceHash").GetString()?.StartsWith("sha256:", StringComparison.Ordinal) == true, "shared metadata sourceHash was not generated");
        using var sidecarDocument = JsonDocument.Parse(File.ReadAllBytes(sidecar));
        Assert(sidecarDocument.RootElement.GetProperty("namespace").GetString() == "Fixture.AttributeModel", "module metadata namespace was incorrect");
        var derived = sidecarDocument.RootElement.GetProperty("types").EnumerateArray().Single(type => type.GetProperty("typeId").GetString() == "Fixture.AttributeModel.DerivedFixtureBase");
        Assert(derived.GetProperty("supportsDerivedTypes").GetBoolean(), "derived type registration was not emitted");
        var container = sidecarDocument.RootElement.GetProperty("types").EnumerateArray().Single(type => type.GetProperty("typeId").GetString() == "Fixture.AttributeModel.DerivedFixtureModel");
        Assert(container.GetProperty("fields").EnumerateArray().Any(field => field.GetProperty("type").GetProperty("kind").GetString() == "dictionary"), "dictionary type metadata was not emitted");
        Assert(container.GetProperty("fields").EnumerateArray().Any(field => field.GetProperty("type").GetProperty("kind").GetString() == "array"), "array type metadata was not emitted");

        var check = RunRuntime(new[] { "--assembly", attributePath, "--output", sharedRoot, "--manifest", manifest, "--check" });
        Assert(check.ExitCode == 0, $"generated shared/module metadata did not pass check: {check.StandardError}");

        var invalidManifest = Path.Combine(manifestDirectory, "invalid.metadata.json");
        File.WriteAllText(invalidManifest, """{"formatVersion":1,"assemblies":[],"catalogs":[],"modules":[{"id":"fixture.module","typeMetadata":[{"namespace":"Fixture.AttributeModel","output":"../outside/Fixture.vbtypes.json"}]}],"compatibility":{}}""");
        var invalid = RunRuntime(new[] { "--assembly", attributePath, "--output", sharedRoot, "--manifest", invalidManifest });
        Assert(invalid.ExitCode != 0 && HasDiagnosticCode(invalid, "invalid-output-path"), "module output path escape did not produce a structured diagnostic");

        var globalOutput = Path.Combine(work, "global-output");
        var globalResult = RunRuntime(new[] { "--assembly", attributePath, "--output", globalOutput, "--namespace", "" });
        Assert(globalResult.ExitCode == 0, $"global namespace generation failed: {globalResult.StandardError}");
        Assert(File.Exists(Path.Combine(globalOutput, "global.vbtypes.json")), "global namespace metadata was not generated");
    }

    private static void TestProviderRegistry(string work)
    {
        var builtIns = new MetadataProviderRegistry();
        builtIns.RegisterBuiltIns();
        Assert(builtIns.Registrations.Count == 5, "built-in provider registration count was incorrect");
        Assert(builtIns.Registrations.Select(registration => registration.Descriptor.ProviderId).SequenceEqual(
            new[] { "csharp", "visualbridge.entity", "visualbridge.graph", "visualbridge.structured", "visualbridge.table" }, StringComparer.Ordinal),
            "built-in providers were not sorted by providerId");

        var providerRoot = Path.Combine(work, "provider-root");
        Directory.CreateDirectory(providerRoot);
        var providerFixtureOutput = Path.Combine(FixturesRoot, "Provider", "bin", "Release", "net10.0", "Fixture.MetadataProvider.dll");
        var providerAssembly = Path.Combine(providerRoot, "Fixture.MetadataProvider.dll");
        File.Copy(providerFixtureOutput, providerAssembly);
        var manifestPath = Path.Combine(providerRoot, "metadata-provider.json");
        WriteProviderManifest(manifestPath, providerAssembly);

        var registry = new MetadataProviderRegistry(new MetadataProviderRegistryOptions(trustedProviderRoot: providerRoot));
        var binding = new MetadataProviderOutputBinding("fixture.provider", "fixture.module", "fixture.catalog", 1, "Catalog/fixture.json", "https://example.invalid/schema/fixture.json");
        var registration = registry.RegisterExternal(manifestPath, outputBindings: new[] { binding });
        Assert(!registration.IsBuiltIn && registration.Provider?.GetType().FullName == "Fixture.MetadataProvider.ValidProvider", "valid external provider was not loaded");

        var unknownManifest = Path.Combine(providerRoot, "unknown.metadata-provider.json");
        WriteProviderManifest(unknownManifest, providerAssembly, new { unknown = true });
        AssertRegistryCode(() => MetadataProviderRegistry.ReadManifest(unknownManifest), "metadata.provider-manifest-unknown-field");

        var hashManifest = Path.Combine(providerRoot, "hash.metadata-provider.json");
        WriteProviderManifest(hashManifest, providerAssembly, assemblySha256: "sha256:" + new string('0', 64));
        AssertRegistryCode(() => new MetadataProviderRegistry(new MetadataProviderRegistryOptions(trustedProviderRoot: providerRoot)).RegisterExternal(hashManifest), "metadata.provider-hash-mismatch");

        var entryTypeManifest = Path.Combine(providerRoot, "entry-type.metadata-provider.json");
        WriteProviderManifest(entryTypeManifest, providerAssembly, entryType: "System.String, System.Private.CoreLib");
        AssertRegistryCode(() => new MetadataProviderRegistry(new MetadataProviderRegistryOptions(trustedProviderRoot: providerRoot)).RegisterExternal(entryTypeManifest), "metadata.provider-entry-type-invalid");

        var pathManifest = Path.Combine(providerRoot, "path.metadata-provider.json");
        WriteProviderManifest(pathManifest, providerAssembly, entryAssembly: "../outside/Fixture.Provider.dll");
        AssertRegistryCode(() => MetadataProviderRegistry.ReadManifest(pathManifest), "metadata.provider-path-invalid");

        var outsideAssembly = Path.Combine(work, "outside-provider.dll");
        File.Copy(providerFixtureOutput, outsideAssembly);
        var linkAssembly = Path.Combine(providerRoot, "escaped-provider.dll");
        try
        {
            File.CreateSymbolicLink(linkAssembly, outsideAssembly);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or PlatformNotSupportedException)
        {
            // Windows 未启用符号链接权限时保留路径越界负例，跳过文件系统能力依赖的链接负例。
        }
        if (File.Exists(linkAssembly))
        {
            var rootEscapeManifest = Path.Combine(providerRoot, "root-escape.metadata-provider.json");
            WriteProviderManifest(rootEscapeManifest, outsideAssembly, entryAssembly: "escaped-provider.dll");
            AssertRegistryCode(() => new MetadataProviderRegistry(new MetadataProviderRegistryOptions(trustedProviderRoot: providerRoot)).RegisterExternal(rootEscapeManifest), "metadata.provider-root-escape");
        }

        var descriptorManifest = Path.Combine(providerRoot, "descriptor.metadata-provider.json");
        WriteProviderManifest(descriptorManifest, providerAssembly, providerVersion: "2.0.0");
        AssertRegistryCode(() => new MetadataProviderRegistry(new MetadataProviderRegistryOptions(trustedProviderRoot: providerRoot)).RegisterExternal(descriptorManifest), "metadata.provider-descriptor-mismatch");

        var majorVersion = new MetadataProviderDescriptor("fixture.major", "fixture.major", new MetadataVersion(2, 0, 0), new MetadataVersion(1, 0, 0),
            new[] { new MetadataFormatDescriptor("fixture.major.format", 1, "schema") }, new HashSet<string>(StringComparer.Ordinal));
        AssertRegistryCode(() => new MetadataProviderRegistry().RegisterBuiltIn(majorVersion), "metadata.api-major-incompatible");
        var minorVersion = majorVersion with { ProviderId = "fixture.minor", ModuleId = "fixture.minor", MetadataApiVersion = new MetadataVersion(1, 1, 0) };
        AssertRegistryCode(() => new MetadataProviderRegistry().RegisterBuiltIn(minorVersion), "metadata.api-minor-incompatible");

        var duplicates = new MetadataProviderRegistry();
        duplicates.RegisterBuiltIn(new MetadataProviderDescriptor("fixture.duplicate", "fixture.duplicate", MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0),
            new[] { new MetadataFormatDescriptor("fixture.duplicate.format", 1, "schema") }, new HashSet<string>(StringComparer.Ordinal)));
        AssertRegistryCode(() => duplicates.RegisterBuiltIn(new MetadataProviderDescriptor("fixture.duplicate", "fixture.other", MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0),
            new[] { new MetadataFormatDescriptor("fixture.other.format", 1, "schema") }, new HashSet<string>(StringComparer.Ordinal))), "metadata.duplicate-provider");
        AssertRegistryCode(() => duplicates.RegisterBuiltIn(new MetadataProviderDescriptor("fixture.other", "fixture.duplicate", MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0),
            new[] { new MetadataFormatDescriptor("fixture.duplicate.format", 1, "schema") }, new HashSet<string>(StringComparer.Ordinal))), "metadata.duplicate-format");
        var duplicateOutput = "Catalog/duplicate-output.json";
        duplicates.ValidateOutputBindings("fixture.duplicate", new[] { new MetadataProviderOutputBinding("fixture.duplicate", "fixture.duplicate", "fixture.duplicate.format", 1, duplicateOutput) });
        AssertRegistryCode(() => duplicates.ValidateOutputBindings("fixture.duplicate", new[] { new MetadataProviderOutputBinding("fixture.duplicate", "fixture.duplicate", "fixture.duplicate.format", 1, duplicateOutput) }), "metadata.duplicate-format");
        duplicates.RegisterBuiltIn(new MetadataProviderDescriptor("fixture.output", "fixture.output", MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0),
            new[] { new MetadataFormatDescriptor("fixture.output.format", 1, "schema") }, new HashSet<string>(StringComparer.Ordinal)));
        AssertRegistryCode(() => duplicates.ValidateOutputBindings("fixture.output", new[] { new MetadataProviderOutputBinding("fixture.output", "fixture.output", "fixture.output.format", 1, duplicateOutput) }), "metadata.duplicate-output");

        var oldOutput = Path.Combine(work, "old-format.json");
        File.WriteAllText(oldOutput, "old-output");
        var incompatible = new MetadataProviderRegistry(new MetadataProviderRegistryOptions(
            trustedProviderRoot: providerRoot,
            existingFormatVersions: new Dictionary<string, int>(StringComparer.Ordinal) { ["fixture.module|fixture.catalog"] = 2 }));
        AssertRegistryCode(() => incompatible.RegisterExternal(manifestPath, outputBindings: new[] { binding }), "metadata.format-incompatible");
        Assert(File.ReadAllText(oldOutput) == "old-output", "format incompatibility changed an existing output");
    }

    private static void TestStructuredProvider(string work)
    {
        var output = Path.Combine(FixturesRoot, "Structured", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.Structured.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(new[] { assemblyPath }, new[] { output }, BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"structured fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        var models = new MetadataModelScanner().Scan(loaded);
        using var optionsDocument = JsonDocument.Parse("""{"catalogs":[{"id":"fixture.structured.catalog","title":"Fixture Structured","output":"Catalog/Fixture.vbstructuredcatalog","documentTypes":[{"id":"fixture.structured.settings","editor":"structured","catalogId":"fixture.structured.catalog"}]}]}""");
        var context = new MetadataProviderContext(
            new MetadataSourceSnapshot("Config/VisualBridge.metadata.json", "fixture-structured", "sha256:fixture", new Dictionary<string, string>(StringComparer.Ordinal)),
            loaded.Snapshots,
            models,
            new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogs"] = optionsDocument.RootElement.GetProperty("catalogs").Clone() },
            Path.Combine(work, "structured-output"),
            CancellationToken.None);
        var provider = new StructuredMetadataProvider();
        var plan = provider.Build(context);
        Assert(!plan.Diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error), string.Join(Environment.NewLine, plan.Diagnostics));
        Assert(plan.Artifacts.Count == 1, "structured provider did not produce one catalog artifact");
        var document = ((JsonArtifactPayload)plan.Artifacts[0].Payload).Document as JsonObject;
        Assert(document is not null && document["source"]?["status"]?.GetValue<string>() == "current", "structured source tracking was not emitted");
        var config = document!["configTypes"]![0]!.AsObject();
        Assert(config["aliases"]!.AsArray().Any(value => value!.GetValue<string>() == "fixture.settings"), "config aliases were not emitted");
        var properties = config["properties"]!.AsArray();
        Assert(properties.Any(value => value!["id"]!.GetValue<string>() == "difficulty" && value["editor"]?["kind"]?.GetValue<string>() == "select"), "enum select metadata was not emitted");
        Assert(properties.Any(value => value!["id"]!.GetValue<string>() == "lookup" && value["item"]?["fields"] is JsonArray), "dictionary metadata was not emitted");
        Assert(properties.Any(value => value!["id"]!.GetValue<string>() == "assetId" && value["reference"]?["kind"]?.GetValue<string>() == "sample.asset"), "reference metadata was not emitted");

        var registry = new MetadataProviderRegistry();
        registry.RegisterBuiltIns();
        var registration = registry.Registrations.Single(value => value.Descriptor.ProviderId == "visualbridge.structured");
        Assert(registration.Provider is StructuredMetadataProvider, "Structured built-in registration was not executable");

        var planner = new MetadataOutputPlanner();
        var request = new MetadataOutputRequest(context.OutputRoot, context.Source, provider.Descriptor, plan.Artifacts, new MetadataOutputPlannerOptions(), loaded.Snapshots);
        planner.Generate(request);
        var generatedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbstructuredcatalog");
        Assert(File.Exists(generatedPath), "structured provider output was not written");
        var before = File.ReadAllBytes(generatedPath);
        var check = planner.Check(request);
        Assert(check.IsCurrent, "fresh structured output did not pass check");
        planner.Generate(request);
        Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(before), "repeated structured generation was not byte deterministic");
        File.WriteAllText(generatedPath, "drift");
        var drift = planner.Check(request);
        Assert(!drift.IsCurrent && File.ReadAllText(generatedPath) == "drift", "structured check modified a drifted output");
        File.WriteAllBytes(generatedPath, before);

        using var invalidOptions = JsonDocument.Parse("""{"catalogId":"fixture.structured.catalog","title":"Fixture Structured","output":"Catalog/Fixture.vbstructuredcatalog","documentTypes":[]}""");
        var invalidContext = context with { Options = new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogId"] = invalidOptions.RootElement.GetProperty("catalogId").Clone(), ["title"] = invalidOptions.RootElement.GetProperty("title").Clone(), ["output"] = invalidOptions.RootElement.GetProperty("output").Clone(), ["documentTypes"] = invalidOptions.RootElement.GetProperty("documentTypes").Clone() } };
        var invalidPlan = provider.Build(invalidContext);
        Assert(invalidPlan.Artifacts.Count == 0 && invalidPlan.Diagnostics.Any(diagnostic => diagnostic.Code == "metadata.structured.document-type-missing"), "unbound structured config did not fail closed");
        Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(before), "structured failure changed the previous output");

        using var invalidIdentifierOptions = JsonDocument.Parse("""{"catalogId":"fixture bad id","title":"Fixture Structured","output":"Catalog/Fixture.vbstructuredcatalog","documentTypes":[{"id":"fixture.structured.settings","editor":"structured","catalogId":"fixture bad id"}]}""");
        var invalidIdentifierContext = context with { Options = new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogId"] = invalidIdentifierOptions.RootElement.GetProperty("catalogId").Clone(), ["title"] = invalidIdentifierOptions.RootElement.GetProperty("title").Clone(), ["output"] = invalidIdentifierOptions.RootElement.GetProperty("output").Clone(), ["documentTypes"] = invalidIdentifierOptions.RootElement.GetProperty("documentTypes").Clone() } };
        var invalidIdentifierPlan = provider.Build(invalidIdentifierContext);
        Assert(invalidIdentifierPlan.Artifacts.Count == 0 && invalidIdentifierPlan.Diagnostics.Any(diagnostic => diagnostic.Code == "metadata.structured.invalid-identifier"), "invalid Structured identifier did not fail closed");

        using var ambiguousOptions = JsonDocument.Parse("""{"catalogId":"fixture.structured.catalog","title":"Fixture Structured","output":"Catalog/Fixture.vbstructuredcatalog","documentTypes":[{"id":"fixture.structured.settings","editor":"structured","catalogId":"fixture.structured.catalog"},{"id":"fixture.structured.settings.copy","configTypeId":"fixture.structured.settings","editor":"structured","catalogId":"fixture.structured.catalog"}]}""");
        var ambiguousContext = context with { Options = new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogId"] = ambiguousOptions.RootElement.GetProperty("catalogId").Clone(), ["title"] = ambiguousOptions.RootElement.GetProperty("title").Clone(), ["output"] = ambiguousOptions.RootElement.GetProperty("output").Clone(), ["documentTypes"] = ambiguousOptions.RootElement.GetProperty("documentTypes").Clone() } };
        var ambiguousPlan = provider.Build(ambiguousContext);
        Assert(ambiguousPlan.Artifacts.Count == 0 && ambiguousPlan.Diagnostics.Any(diagnostic => diagnostic.Code == "metadata.structured.document-type-ambiguous"), "ambiguous Structured binding did not fail closed");
    }

    private static void TestEntityProvider(string work)
    {
        var output = Path.Combine(FixturesRoot, "Entity", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.Entity.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(new[] { assemblyPath }, new[] { output }, BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"entity fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        var models = new MetadataModelScanner().Scan(loaded);
        using var optionsDocument = JsonDocument.Parse("""{"catalogs":[{"id":"fixture.entity.catalog","title":"Fixture Entity","output":"Catalog/Fixture.vbentitycatalog","documentTypes":[{"id":"fixture.entity.hero.document","editor":"entity","catalogId":"fixture.entity.catalog","entityTypeId":"fixture.entity.hero"},{"id":"fixture.entity.health.document","editor":"entity","catalogId":"fixture.entity.catalog","componentTypeId":"fixture.component.health"}]}]}""");
        var context = new MetadataProviderContext(
            new MetadataSourceSnapshot("Config/VisualBridge.metadata.json", "fixture-entity", "sha256:fixture", new Dictionary<string, string>(StringComparer.Ordinal)),
            loaded.Snapshots,
            models,
            new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogs"] = optionsDocument.RootElement.GetProperty("catalogs").Clone() },
            Path.Combine(work, "entity-output"),
            CancellationToken.None);
        var provider = new EntityMetadataProvider();
        var plan = provider.Build(context);
        Assert(!plan.Diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error), string.Join(Environment.NewLine, plan.Diagnostics));
        Assert(plan.Artifacts.Count == 1, "entity provider did not produce one catalog artifact");
        Assert(plan.Artifacts[0].SourceIds.Any(value => value.Contains("Fixture.Entity", StringComparison.Ordinal)), "entity source IDs were not collected");
        Assert(plan.Artifacts[0].SourceIds.Any(value => value.Contains("Position", StringComparison.Ordinal)), "recursive entity source IDs were not collected");
        var document = ((JsonArtifactPayload)plan.Artifacts[0].Payload).Document as JsonObject;
        Assert(document is not null && document["source"]?["status"]?.GetValue<string>() == "current", "entity source tracking was not emitted");
        var groups = document!["componentGroups"]!.AsArray();
        Assert(groups.Any(value => value!["aliases"]!.AsArray().Any(alias => alias!.GetValue<string>() == "legacy.group.combat")), "entity group aliases were not emitted");
        var entity = document["entityTypes"]!.AsArray().Single(value => value!["id"]!.GetValue<string>() == "fixture.entity.hero");
        Assert(entity!["allowedComponentGroupIds"]!.AsArray().Any(value => value!.GetValue<string>() == "legacy.group.combat"), "entity allowed group aliases were not preserved");
        Assert(entity["properties"]!.AsArray().Any(value => value!["id"]!.GetValue<string>() == "position" && value["fields"] is JsonArray), "entity recursive fields were not emitted");
        var component = document["componentTypes"]!.AsArray().Single(value => value!["id"]!.GetValue<string>() == "fixture.component.health");
        Assert(component!["source"]?["typeName"]?.GetValue<string>() == "Fixture.Entity.Health", "component source tracking was not emitted");

        var registry = new MetadataProviderRegistry();
        registry.RegisterBuiltIns();
        var registration = registry.Registrations.Single(value => value.Descriptor.ProviderId == "visualbridge.entity");
        Assert(registration.Provider is EntityMetadataProvider, "Entity built-in registration was not executable");
        Assert(registration.Descriptor.AttributeTypeNames.Contains("VisualBridge.Runtime.VisualBridgeEntityComponentGroupAttribute"), "Entity descriptor omitted component group Attribute");

        var planner = new MetadataOutputPlanner();
        var request = new MetadataOutputRequest(context.OutputRoot, context.Source, provider.Descriptor, plan.Artifacts, new MetadataOutputPlannerOptions(), loaded.Snapshots);
        planner.Generate(request);
        var generatedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbentitycatalog");
        Assert(File.Exists(generatedPath), "entity provider output was not written");
        var before = File.ReadAllBytes(generatedPath);
        Assert(planner.Check(request).IsCurrent, "fresh entity output did not pass check");
        planner.Generate(request);
        Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(before), "repeated entity generation was not byte deterministic");
        File.WriteAllText(generatedPath, "drift");
        var drift = planner.Check(request);
        Assert(!drift.IsCurrent && File.ReadAllText(generatedPath) == "drift", "entity check modified a drifted output");
        File.WriteAllBytes(generatedPath, before);

        AssertEntityFailure(context, "duplicate", "Catalog/Duplicate.vbentitycatalog", "metadata.entity.identity-conflict");
        AssertEntityFailure(context, "unknown-group", "Catalog/Unknown.vbentitycatalog", "metadata.entity.unknown-group");
        AssertEntityFailure(context, "field-error", "Catalog/FieldError.vbentitycatalog", "metadata.structured.invalid-default");
        AssertEntityFailure(context, "type-error", "Catalog/TypeError.vbentitycatalog", "metadata.entity.type-unsupported");
    }

    private static void AssertEntityFailure(MetadataProviderContext context, string failureKind, string output, string diagnosticCode)
    {
        using var document = JsonDocument.Parse($"{{\"catalogId\":\"fixture.entity.catalog\",\"title\":\"Fixture Entity\",\"output\":\"{output}\"}}");
        var options = new Dictionary<string, JsonElement>(StringComparer.Ordinal)
        {
            ["catalogId"] = document.RootElement.GetProperty("catalogId").Clone(),
            ["title"] = document.RootElement.GetProperty("title").Clone(),
            ["output"] = document.RootElement.GetProperty("output").Clone(),
        };
        var hero = context.Types.Single(value => value.FullName == "Fixture.Entity.Hero");
        IReadOnlyList<CSharpTypeModel> models = context.Types;
        if (failureKind == "duplicate")
        {
            models = context.Types.Concat(new[] { hero with { TypeId = "type:synthetic-duplicate", FullName = "Fixture.Entity.DuplicateHero", SourcePath = "Fixture.Entity.dll::Fixture.Entity.DuplicateHero" } }).ToArray();
        }
        else if (failureKind == "unknown-group")
        {
            var entityAttribute = hero.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("VisualBridgeEntityTypeAttribute", StringComparison.Ordinal));
            var named = new Dictionary<string, MetadataValue>(entityAttribute.NamedArguments, StringComparer.Ordinal)
            {
                ["AllowedComponentGroupIds"] = new ArrayMetadataValue(new MetadataValue[] { new StringMetadataValue("fixture.group.missing") }),
            };
            var mutated = entityAttribute with { NamedArguments = named };
            models = context.Types.Select(model => model.FullName == hero.FullName ? hero with { Attributes = hero.Attributes.Select(attribute => ReferenceEquals(attribute, entityAttribute) ? mutated : attribute).ToArray() } : model).ToArray();
        }
        else if (failureKind == "field-error")
        {
            var nameField = hero.Fields.Single(field => field.Name == "Name");
            var fieldAttribute = nameField.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("VisualBridgeFieldAttribute", StringComparison.Ordinal));
            var named = new Dictionary<string, MetadataValue>(fieldAttribute.NamedArguments, StringComparer.Ordinal)
            {
                ["DefaultJson"] = new StringMetadataValue("{"),
            };
            var mutated = fieldAttribute with { NamedArguments = named };
            var fields = hero.Fields.Select(field => field.Name == nameField.Name ? nameField with { Attributes = nameField.Attributes.Select(attribute => ReferenceEquals(attribute, fieldAttribute) ? mutated : attribute).ToArray() } : field).ToArray();
            models = context.Types.Select(model => model.FullName == hero.FullName ? hero with { Fields = fields } : model).ToArray();
        }
        else if (failureKind == "type-error")
        {
            models = context.Types.Select(model => model.FullName == hero.FullName ? hero with { IsAbstract = true } : model).ToArray();
        }
        var generatedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbentitycatalog");
        var previousBytes = File.Exists(generatedPath) ? File.ReadAllBytes(generatedPath) : null;
        var plan = new EntityMetadataProvider().Build(context with { Options = options, Types = models });
        Assert(plan.Artifacts.Count == 0 && plan.Diagnostics.Any(diagnostic => diagnostic.Code == diagnosticCode), $"Entity failure '{diagnosticCode}' did not fail closed");
        if (previousBytes is not null) Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(previousBytes), $"Entity failure '{diagnosticCode}' changed the previous output");
    }

    private static void TestGraphProvider(string work)
    {
        var output = Path.Combine(FixturesRoot, "Graph", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.Graph.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(new[] { assemblyPath }, new[] { output }, BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"graph fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        var models = new MetadataModelScanner().Scan(loaded);
        using var optionsDocument = JsonDocument.Parse("""{"catalogs":[{"id":"fixture.graph.catalog","title":"Fixture Graph","output":"Catalog/Fixture.vbgraphcatalog"}]}""");
        var context = new MetadataProviderContext(
            new MetadataSourceSnapshot("Config/VisualBridge.metadata.json", "fixture-graph", "sha256:fixture", new Dictionary<string, string>(StringComparer.Ordinal)),
            loaded.Snapshots,
            models,
            new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogs"] = optionsDocument.RootElement.GetProperty("catalogs").Clone() },
            Path.Combine(work, "graph-output"),
            CancellationToken.None);
        var provider = new GraphMetadataProvider();
        var plan = provider.Build(context);
        Assert(!plan.Diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error), string.Join(Environment.NewLine, plan.Diagnostics));
        Assert(plan.Artifacts.Count == 1, "graph provider did not produce one catalog artifact");
        Assert(plan.Artifacts[0].SourceIds.Any(value => value.Contains("Fixture.Graph", StringComparison.Ordinal)), "graph source IDs were not collected");
        var document = ((JsonArtifactPayload)plan.Artifacts[0].Payload).Document!.AsObject();
        Assert(document["formatVersion"]!.GetValue<int>() == 4, "graph catalog format version was incorrect");
        Assert(document["dataTypes"]!.AsArray().Select(value => value!["id"]!.GetValue<string>()).SequenceEqual(new[] { "byte", "int", "list.string", "string" }), "graph data types were not sorted");
        var root = document["graphTypes"]!.AsArray().Single(value => value!["id"]!.GetValue<string>() == "fixture.graph.root");
        Assert(root!["initialNodes"]!.AsArray()[0]!["nodeTypeId"]!.GetValue<string>() == "fixture.node.entry", "initial node was not emitted");
        Assert(root["nodeConstraints"]!.AsArray()[0]!["selector"]!["nodeTypeIds"]![0]!.GetValue<string>() == "fixture.node.entry", "node constraint was not emitted");
        var valueNode = document["nodeTypes"]!.AsArray().Single(value => value!["id"]!.GetValue<string>() == "fixture.node.value");
        Assert(valueNode!["ports"]!.AsArray().Any(value => value!["dataTypeId"]?.GetValue<string>() == "int"), "CLR data type inference was not emitted");
        Assert(valueNode["dynamicPortGroups"]!.AsArray().Single()!["port"]!["dataTypeId"]!.GetValue<string>() == "list.string", "dynamic port data type was not emitted");

        var registry = new MetadataProviderRegistry();
        registry.RegisterBuiltIns();
        Assert(registry.Registrations.Single(value => value.Descriptor.ProviderId == "visualbridge.graph").Provider is GraphMetadataProvider, "Graph built-in registration was not executable");
        var planner = new MetadataOutputPlanner();
        var request = new MetadataOutputRequest(context.OutputRoot, context.Source, provider.Descriptor, plan.Artifacts, new MetadataOutputPlannerOptions(), loaded.Snapshots);
        planner.Generate(request);
        var generatedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbgraphcatalog");
        var before = File.ReadAllBytes(generatedPath);
        Assert(planner.Check(request).IsCurrent, "fresh graph output did not pass check");
        planner.Generate(request);
        Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(before), "repeated graph generation was not byte deterministic");
        File.WriteAllText(generatedPath, "drift");
        Assert(!planner.Check(request).IsCurrent && File.ReadAllText(generatedPath) == "drift", "graph check modified a drifted output");
        File.WriteAllBytes(generatedPath, before);

        var node = models.Single(value => value.FullName == "Fixture.Graph.ValueNode");
        var port = node.Fields.Single(value => value.Name == "Value");
        var portAttribute = port.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("VisualBridgePortAttribute", StringComparison.Ordinal));
        var badNamed = new Dictionary<string, MetadataValue>(portAttribute.NamedArguments, StringComparer.Ordinal) { ["DataTypeId"] = new StringMetadataValue("missing") };
        var badAttribute = portAttribute with { NamedArguments = badNamed };
        var badFields = node.Fields.Select(field => field.Name == port.Name ? field with { Attributes = field.Attributes.Select(attribute => ReferenceEquals(attribute, portAttribute) ? badAttribute : attribute).ToArray() } : field).ToArray();
        var badModels = models.Select(model => model.FullName == node.FullName ? node with { Fields = badFields } : model).ToArray();
        var failure = provider.Build(context with { Types = badModels });
        Assert(failure.Artifacts.Count == 0 && failure.Diagnostics.Any(diagnostic => diagnostic.Code.Contains("graph", StringComparison.Ordinal)), "invalid graph reference did not fail closed");
        Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(before), "graph failure changed previous output");
    }

    private static void TestTableProvider(string work)
    {
        var output = Path.Combine(FixturesRoot, "Table", "bin", "Release", "net10.0");
        var assemblyPath = Path.Combine(output, "Fixture.Table.dll");
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(new[] { assemblyPath }, new[] { output }, BaseDirectory: RepositoryRoot));
        Assert(discovery.IsSuccess, $"table fixture discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        var models = new MetadataModelScanner().Scan(loaded);
        using var optionsDocument = JsonDocument.Parse("""{"catalogs":[{"id":"fixture.table.catalog","title":"Fixture Tables","output":"Catalog/Fixture.vbtablecatalog"}]}""");
        var context = new MetadataProviderContext(
            new MetadataSourceSnapshot("Config/VisualBridge.metadata.json", "fixture-table", "sha256:fixture", new Dictionary<string, string>(StringComparer.Ordinal)),
            loaded.Snapshots,
            models,
            new Dictionary<string, JsonElement>(StringComparer.Ordinal) { ["catalogs"] = optionsDocument.RootElement.GetProperty("catalogs").Clone() },
            Path.Combine(work, "table-output"),
            CancellationToken.None);
        var provider = new TableMetadataProvider();
        var plan = provider.Build(context);
        Assert(!plan.Diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error), string.Join(Environment.NewLine, plan.Diagnostics));
        Assert(plan.Artifacts.Count == 1, "table provider did not produce one catalog artifact");
        Assert(plan.Artifacts[0].SourceIds.Any(value => value.Contains("Fixture.Table", StringComparison.Ordinal)), "table source IDs were not collected");
        Assert(plan.Artifacts[0].SourceIds.Any(value => value.Contains("Reward", StringComparison.Ordinal)), "recursive table source IDs were not collected");
        var document = ((JsonArtifactPayload)plan.Artifacts[0].Payload).Document!.AsObject();
        Assert(document["source"]?["status"]?.GetValue<string>() == "current", "table source tracking was not emitted");
        var tableType = document["tableTypes"]!.AsArray().Single(value => value!["id"]!.GetValue<string>() == "fixture.table.skills");
        Assert(tableType!["aliases"]!.AsArray().Any(value => value!.GetValue<string>() == "legacy.table.skills"), "table aliases were not emitted");
        Assert(tableType["csv"]?["delimiter"]?.GetValue<string>() == "\t", "table CSV delimiter was not emitted");
        var sheet = tableType["sheets"]!.AsArray().Single();
        Assert(sheet!["keyColumnId"]?.GetValue<string>() == "id", "table key column was not emitted");
        Assert(sheet["rowDisplayNamePattern"]?.GetValue<string>() == "{id}_{name}", "row display name pattern was not emitted");
        Assert(sheet["nameAliases"]!.AsArray().Any(value => value!.GetValue<string>() == "SkillRows"), "sheet name aliases were not emitted");
        Assert(sheet["partition"]?["deduplicateByColumnId"]?.GetValue<string>() == "id"
            && sheet["partition"]?["duplicatePolicy"]?.GetValue<string>() == "keepFirst", "table partition policy was not emitted");
        var columns = sheet["columns"]!.AsArray();
        Assert(columns.Single(value => value!["id"]!.GetValue<string>() == "id")["cellEncoding"]?["kind"]?.GetValue<string>() == "scalar", "scalar cell encoding was not emitted");
        Assert(columns.Single(value => value!["id"]!.GetValue<string>() == "metadata")["cellEncoding"]?["kind"]?.GetValue<string>() == "json", "JSON cell encoding was not emitted");
        var rewards = columns.Single(value => value!["id"]!.GetValue<string>() == "rewards");
        Assert(rewards["cellEncoding"]?["kind"]?.GetValue<string>() == "delimited"
            && rewards["cellEncoding"]?["item"]?["kind"]?.GetValue<string>() == "delimited", "nested delimited encoding was not emitted");
        var lookup = columns.Single(value => value!["id"]!.GetValue<string>() == "lookup");
        Assert(lookup["dictionary"]?["keyFieldId"]?.GetValue<string>() == "key"
            && lookup["item"]?["fields"] is JsonArray, "dictionary column shape was not emitted");
        Assert(columns.Single(value => value!["id"]!.GetValue<string>() == "id")["nameKeyAliases"]!.AsArray().Any(value => value!.GetValue<string>() == "SkillId"), "column name key aliases were not emitted");

        var registry = new MetadataProviderRegistry();
        registry.RegisterBuiltIns();
        var registration = registry.Registrations.Single(value => value.Descriptor.ProviderId == "visualbridge.table");
        Assert(registration.Provider is TableMetadataProvider, "Table built-in registration was not executable");
        Assert(registration.Descriptor.AttributeTypeNames.Contains("VisualBridge.Runtime.VisualBridgeTableColumnAttribute"), "Table descriptor omitted TableColumn Attribute");

        var planner = new MetadataOutputPlanner();
        var request = new MetadataOutputRequest(context.OutputRoot, context.Source, provider.Descriptor, plan.Artifacts, new MetadataOutputPlannerOptions(), loaded.Snapshots);
        planner.Generate(request);
        var generatedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbtablecatalog");
        Assert(File.Exists(generatedPath), "table provider output was not written");
        var before = File.ReadAllBytes(generatedPath);
        Assert(planner.Check(request).IsCurrent, "fresh table output did not pass check");
        planner.Generate(request);
        Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(before), "repeated table generation was not byte deterministic");
        File.WriteAllText(generatedPath, "drift");
        Assert(!planner.Check(request).IsCurrent && File.ReadAllText(generatedPath) == "drift", "table check modified a drifted output");
        File.WriteAllBytes(generatedPath, before);

        AssertTableFailure(context, "unknown-key", "Catalog/UnknownKey.vbtablecatalog", "metadata.table.invalid-reference");
        AssertTableFailure(context, "invalid-encoding", "Catalog/InvalidEncoding.vbtablecatalog", "metadata.table.invalid-cell-encoding");
        AssertTableFailure(context, "invalid-partition", "Catalog/InvalidPartition.vbtablecatalog", "metadata.table.invalid-partition");
    }

    private static void TestMetadataCli(string work)
    {
        var project = Path.Combine(work, "metadata-cli-project");
        var config = Path.Combine(project, "Config");
        var assemblies = Path.Combine(config, "Assemblies");
        Directory.CreateDirectory(assemblies);
        foreach (var file in new[] { "Fixture.Root.dll", "Fixture.Dependency.dll", "VisualBridge.Runtime.dll" })
        {
            var source = file switch
            {
                "Fixture.Root.dll" => Path.Combine(FixturesRoot, "Root", "bin", "Release", "net10.0", file),
                "Fixture.Dependency.dll" => Path.Combine(FixturesRoot, "Dependency", "bin", "Release", "net10.0", file),
                _ => Path.Combine(FixturesRoot, "VisualBridgeRuntime", "bin", "Release", "net10.0", file),
            };
            File.Copy(source, Path.Combine(assemblies, file));
        }
        foreach (var fixture in new[] { "Structured/Fixture.Structured.dll", "Entity/Fixture.Entity.dll", "Graph/Fixture.Graph.dll", "Table/Fixture.Table.dll" })
        {
            var source = Path.Combine(FixturesRoot, fixture.Split('/')[0], "bin", "Release", "net10.0", fixture.Split('/')[1]);
            File.Copy(source, Path.Combine(assemblies, Path.GetFileName(source)));
        }

        var manifestPath = Path.Combine(config, "VisualBridge.metadata.json");
        var manifest = new JsonObject
        {
            ["formatVersion"] = 1,
            ["assemblies"] = new JsonArray(new JsonObject
            {
                ["path"] = "Assemblies/Fixture.Root.dll",
                ["searchPaths"] = new JsonArray("Assemblies"),
            }),
            ["catalogs"] = new JsonArray(),
            ["modules"] = new JsonArray(new JsonObject
            {
                ["id"] = "fixture.module",
                ["typeMetadata"] = new JsonArray(new JsonObject
                {
                    ["namespace"] = "Fixture.Root",
                    ["output"] = "VisualBridge/Generated/Meta/modules/fixture.module/Fixture.Root.vbtypes.json",
                }),
            }),
            ["compatibility"] = new JsonObject(),
        };
        File.WriteAllText(manifestPath, manifest.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));

        var generate = RunRuntime("metadata", "generate", "--manifest", manifestPath);
        Assert(generate.ExitCode == 0, $"metadata CLI generate failed: {generate.StandardError}");
        using (var generatedJson = JsonDocument.Parse(generate.StandardOutput))
        {
            Assert(generatedJson.RootElement.GetProperty("status").GetString() == "generated", "metadata CLI generate status was not structured");
            Assert(generatedJson.RootElement.GetProperty("outputs").GetArrayLength() >= 3, "metadata CLI did not report shared and module outputs");
        }

        var check = RunRuntime("metadata", "check", "--manifest", manifestPath);
        Assert(check.ExitCode == 0, $"metadata CLI check failed: {check.StandardOutput}{check.StandardError}");
        Assert(check.StandardOutput.Contains("\"status\": \"current\"", StringComparison.Ordinal), "metadata CLI check did not report current status");

        var inspect = RunRuntime("metadata", "inspect", "--manifest", manifestPath);
        Assert(inspect.ExitCode == 0 && inspect.StandardOutput.Contains("Fixture.Root", StringComparison.Ordinal), "metadata CLI inspect did not report closure or output plan");

        var moduleOutput = Path.Combine(project, "VisualBridge", "Generated", "Meta", "modules", "fixture.module", "Fixture.Root.vbtypes.json");
        var before = File.ReadAllBytes(moduleOutput);
        File.WriteAllText(moduleOutput, "drift");
        var drift = RunRuntime("metadata", "check", "--manifest", manifestPath);
        Assert(drift.ExitCode == 2 && HasDiagnosticCode(drift, "metadata.output-drift"), "metadata CLI check did not use deterministic drift exit code");
        Assert(File.ReadAllText(moduleOutput) == "drift", "metadata CLI check modified an old output");
        File.WriteAllBytes(moduleOutput, before);

        var invalidManifestPath = Path.Combine(config, "invalid.json");
        File.WriteAllText(invalidManifestPath, "{\"formatVersion\":1}");
        var invalidManifest = RunRuntime("metadata", "inspect", "--manifest", invalidManifestPath);
        Assert(invalidManifest.ExitCode == 1 && HasDiagnosticCode(invalidManifest, "metadata.manifest-invalid"), "invalid metadata manifest was not fail-closed");

        var missingManifest = (JsonObject)manifest.DeepClone();
        missingManifest["assemblies"] = new JsonArray(new JsonObject { ["path"] = "Assemblies/Missing.dll" });
        var missingManifestPath = Path.Combine(config, "missing.json");
        File.WriteAllText(missingManifestPath, missingManifest.ToJsonString());
        var missing = RunRuntime("metadata", "generate", "--manifest", missingManifestPath);
        Assert(missing.ExitCode == 1 && HasDiagnosticCode(missing, "root-not-found"), "missing metadata DLL was not fail-closed");

        var incompatibleManifest = new JsonObject
        {
            ["formatVersion"] = 1,
            ["assemblies"] = new JsonArray(new JsonObject { ["path"] = "Assemblies/Fixture.Root.dll", ["searchPaths"] = new JsonArray("Assemblies") }),
            ["catalogs"] = new JsonArray(new JsonObject
            {
                ["id"] = "fixture.catalog",
                ["domain"] = "structured",
                ["title"] = "Fixture",
                ["output"] = "Catalog/Fixture.vbstructuredcatalog",
                ["formatVersion"] = 99,
            }),
            ["modules"] = new JsonArray(),
            ["compatibility"] = new JsonObject(),
        };
        var incompatiblePath = Path.Combine(config, "incompatible.json");
        File.WriteAllText(incompatiblePath, incompatibleManifest.ToJsonString());
        var incompatible = RunRuntime("metadata", "generate", "--manifest", incompatiblePath);
        Assert(incompatible.ExitCode == 1 && HasDiagnosticCode(incompatible, "metadata.format-incompatible"), "provider format incompatibility was not fail-closed");
        Assert(File.ReadAllBytes(moduleOutput).AsSpan().SequenceEqual(before), "provider failure changed an existing metadata output");

        var escapeManifest = (JsonObject)manifest.DeepClone();
        escapeManifest["modules"] = new JsonArray(new JsonObject
        {
            ["id"] = "fixture.module",
            ["typeMetadata"] = new JsonArray(new JsonObject { ["namespace"] = "Fixture.Root", ["output"] = "../escape.vbtypes.json" }),
        });
        var escapePath = Path.Combine(config, "escape.json");
        File.WriteAllText(escapePath, escapeManifest.ToJsonString());
        var escape = RunRuntime("metadata", "inspect", "--manifest", escapePath);
        Assert(escape.ExitCode == 1 && HasDiagnosticCode(escape, "metadata.output-path-escape"), "metadata path escape was not rejected");

        var domainManifest = new JsonObject
        {
            ["formatVersion"] = 1,
            ["assemblies"] = new JsonArray(
                new JsonObject { ["path"] = "Assemblies/Fixture.Structured.dll", ["searchPaths"] = new JsonArray("Assemblies") },
                new JsonObject { ["path"] = "Assemblies/Fixture.Entity.dll" },
                new JsonObject { ["path"] = "Assemblies/Fixture.Graph.dll" },
                new JsonObject { ["path"] = "Assemblies/Fixture.Table.dll" }),
            ["catalogs"] = new JsonArray(
                new JsonObject { ["id"] = "fixture.structured.catalog", ["domain"] = "structured", ["title"] = "Fixture Structured", ["output"] = "Catalog/Fixture.vbstructuredcatalog" },
                new JsonObject { ["id"] = "fixture.entity.catalog", ["domain"] = "entity", ["title"] = "Fixture Entity", ["output"] = "Catalog/Fixture.vbentitycatalog" },
                new JsonObject { ["id"] = "fixture.graph.catalog", ["domain"] = "graph", ["title"] = "Fixture Graph", ["output"] = "Catalog/Fixture.vbgraphcatalog" },
                new JsonObject { ["id"] = "fixture.table.catalog", ["domain"] = "table", ["title"] = "Fixture Tables", ["output"] = "Catalog/Fixture.vbtablecatalog" }),
            ["modules"] = new JsonArray(),
            ["compatibility"] = new JsonObject(),
        };
        var domainManifestPath = Path.Combine(config, "domains.json");
        File.WriteAllText(domainManifestPath, domainManifest.ToJsonString());
        var domainInspect = RunRuntime("metadata", "inspect", "--manifest", domainManifestPath);
        Assert(domainInspect.ExitCode == 0, $"domain provider inspect failed: {domainInspect.StandardError}");
        using (var domainJson = JsonDocument.Parse(domainInspect.StandardOutput))
        {
            var providers = domainJson.RootElement.GetProperty("providers").EnumerateArray().Select(value => value.GetProperty("providerId").GetString()).ToArray();
            Assert(providers.SequenceEqual(new[] { "visualbridge.entity", "visualbridge.graph", "visualbridge.structured", "visualbridge.table" }), "domain providers did not execute in deterministic providerId order");
        }
        var domainGenerate = RunRuntime("metadata", "generate", "--manifest", domainManifestPath);
        Assert(domainGenerate.ExitCode == 0, $"domain provider generate failed: {domainGenerate.StandardError}");
    }

    private static void AssertTableFailure(MetadataProviderContext context, string failureKind, string output, string diagnosticCode)
    {
        using var document = JsonDocument.Parse($"{{\"catalogId\":\"fixture.table.catalog\",\"title\":\"Fixture Tables\",\"output\":\"{output}\"}}");
        var options = new Dictionary<string, JsonElement>(StringComparer.Ordinal)
        {
            ["catalogId"] = document.RootElement.GetProperty("catalogId").Clone(),
            ["title"] = document.RootElement.GetProperty("title").Clone(),
            ["output"] = document.RootElement.GetProperty("output").Clone(),
        };
        var row = context.Types.Single(value => value.FullName == "Fixture.Table.SkillRow");
        var tableAttribute = row.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("VisualBridgeTableTypeAttribute", StringComparison.Ordinal));
        var named = new Dictionary<string, MetadataValue>(tableAttribute.NamedArguments, StringComparer.Ordinal);
        if (failureKind == "unknown-key")
        {
            named["KeyColumnId"] = new StringMetadataValue("missing");
        }
        else if (failureKind == "invalid-encoding")
        {
            var tags = row.Fields.Single(field => field.Name == "Tags");
            var tableColumn = tags.Attributes.Single(attribute => attribute.AttributeTypeName.EndsWith("VisualBridgeTableColumnAttribute", StringComparison.Ordinal));
            var columnNamed = new Dictionary<string, MetadataValue>(tableColumn.NamedArguments, StringComparer.Ordinal)
            {
                ["CellEncoding"] = new EnumMetadataValue("VisualBridge.Runtime.VisualBridgeTableCellEncodingKind", "Scalar", 1),
            };
            var invalidColumn = tableColumn with { NamedArguments = columnNamed };
            var fields = row.Fields.Select(field => field.Name == tags.Name
                ? field with { Attributes = field.Attributes.Select(attribute => ReferenceEquals(attribute, tableColumn) ? invalidColumn : attribute).ToArray() }
                : field).ToArray();
            var invalidModels = context.Types.Select(model => model.FullName == row.FullName ? row with { Fields = fields } : model).ToArray();
            var encodingGeneratedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbtablecatalog");
            var encodingPreviousBytes = File.Exists(encodingGeneratedPath) ? File.ReadAllBytes(encodingGeneratedPath) : null;
            var failurePlan = new TableMetadataProvider().Build(context with { Options = options, Types = invalidModels });
            Assert(failurePlan.Artifacts.Count == 0 && failurePlan.Diagnostics.Any(diagnostic => diagnostic.Code == diagnosticCode), $"Table failure '{diagnosticCode}' did not fail closed");
            if (encodingPreviousBytes is not null) Assert(File.ReadAllBytes(encodingGeneratedPath).AsSpan().SequenceEqual(encodingPreviousBytes), $"Table failure '{diagnosticCode}' changed the previous output");
            return;
        }
        else if (failureKind == "invalid-partition")
        {
            named["PartitionNamePattern"] = new StringMetadataValue("Skills_{part}_{extra}");
        }
        var invalidAttribute = tableAttribute with { NamedArguments = named };
        var models = context.Types.Select(model => model.FullName == row.FullName
            ? row with { Attributes = row.Attributes.Select(attribute => ReferenceEquals(attribute, tableAttribute) ? invalidAttribute : attribute).ToArray() }
            : model).ToArray();
        var generatedPath = Path.Combine(context.OutputRoot, "Catalog", "Fixture.vbtablecatalog");
        var previousBytes = File.Exists(generatedPath) ? File.ReadAllBytes(generatedPath) : null;
        var plan = new TableMetadataProvider().Build(context with { Options = options, Types = models });
        Assert(plan.Artifacts.Count == 0 && plan.Diagnostics.Any(diagnostic => diagnostic.Code == diagnosticCode), $"Table failure '{diagnosticCode}' did not fail closed");
        if (previousBytes is not null) Assert(File.ReadAllBytes(generatedPath).AsSpan().SequenceEqual(previousBytes), $"Table failure '{diagnosticCode}' changed the previous output");
    }

    private static void WriteProviderManifest(
        string manifestPath,
        string assemblyPath,
        object? extra = null,
        string? entryAssembly = null,
        string? entryType = null,
        string? assemblySha256 = null,
        string? providerVersion = null)
    {
        var assemblyBytes = File.ReadAllBytes(assemblyPath);
        var document = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["formatVersion"] = 1,
            ["providerId"] = "fixture.provider",
            ["moduleId"] = "fixture.module",
            ["entryAssembly"] = entryAssembly ?? Path.GetFileName(assemblyPath),
            ["entryType"] = entryType ?? "Fixture.MetadataProvider.ValidProvider, Fixture.MetadataProvider",
            ["assemblySha256"] = assemblySha256 ?? "sha256:" + Convert.ToHexString(SHA256.HashData(assemblyBytes)).ToLowerInvariant(),
            ["metadataApiVersion"] = "1.0.0",
            ["providerVersion"] = providerVersion ?? "1.0.0",
            ["attributeTypeNames"] = new[] { "Fixture.Provider.Attribute" },
            ["formats"] = new[] { new { formatId = "fixture.catalog", formatVersion = 1, schemaId = "https://example.invalid/schema/fixture.json" } },
        };
        if (extra is not null) document["unknown"] = extra;
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(document));
    }

    private static void AssertRegistryCode(Action action, string code)
    {
        try
        {
            action();
            throw new InvalidOperationException($"Expected provider registry diagnostic '{code}'.");
        }
        catch (MetadataProviderRegistryException error)
        {
            Assert(error.Diagnostics.Any(diagnostic => diagnostic.Code == code), $"Expected '{code}', got {string.Join(", ", error.Diagnostics.Select(diagnostic => diagnostic.Code))}.");
        }
    }

    private static MetadataOutputRequest CreatePlannerRequest(
        string outputRoot,
        string value,
        bool includeSecondArtifact,
        MetadataVersion? providerVersion = null,
        string schemaId = "schema-v1",
        string assemblyHash = "sha256:aaaa",
        string? absolutePath = null,
        bool cleanStale = false)
    {
        var format = new MetadataFormatDescriptor("fixture.catalog", 1, schemaId);
        var provider = new MetadataProviderDescriptor(
            "fixture",
            "fixture.module",
            MetadataVersion.CurrentApiVersion,
            providerVersion ?? new MetadataVersion(1, 0, 0),
            new[] { format },
            new HashSet<string>(new[] { "Fixture.Attribute" }, StringComparer.Ordinal));
        var source = new MetadataSourceSnapshot(
            Path.Combine(outputRoot, "manifest.json"),
            "fixture-project",
            "sha256:manifest",
            new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["sourcePath"] = absolutePath ?? Path.Combine(outputRoot, "source.csproj"),
                ["mode"] = "test",
            });
        var assemblies = new[]
        {
            new CSharpAssemblySnapshot("Library/Fixture.dll", "Fixture", Guid.Parse("11111111-1111-1111-1111-111111111111"), assemblyHash, new[] { "System.Runtime" }),
        };
        var artifacts = new List<MetadataArtifactPlan>
        {
            new(
                "catalog.json",
                format,
                new JsonArtifactPayload(new JsonObject
                {
                    ["zeta"] = value,
                    ["sourceHash"] = "stale-value",
                    ["items"] = new JsonArray(
                        new JsonObject { ["id"] = "b", ["value"] = 2 },
                        new JsonObject { ["id"] = "a", ["value"] = 1 }),
                }),
                new[] { "fixture:type" }),
        };
        if (includeSecondArtifact)
        {
            artifacts.Add(new MetadataArtifactPlan(
                "secondary.json",
                format,
                new JsonArtifactPayload(new JsonObject { ["value"] = value }),
                new[] { "fixture:secondary" }));
        }
        return new MetadataOutputRequest(
            outputRoot,
            source,
            provider,
            artifacts,
            new MetadataOutputPlannerOptions(
                CleanStaleOutputs: cleanStale,
                ArrayComparer: (path, left, right) => string.CompareOrdinal(
                    left?["id"]?.GetValue<string>() ?? CanonicalJson.Stringify(left),
                    right?["id"]?.GetValue<string>() ?? CanonicalJson.Stringify(right))),
            assemblies);
    }

    private static string GetJsonProperty(byte[] bytes, string propertyName)
    {
        using var document = JsonDocument.Parse(bytes);
        return document.RootElement.GetProperty(propertyName).GetString() ?? string.Empty;
    }

    private static ProcessResult RunRuntime(params string[] arguments)
    {
        return RunRuntime(arguments, null);
    }

    private static ProcessResult RunRuntime(string[] arguments, IDictionary<string, string?>? environment)
    {
        var command = new List<string> { "run", "--project", RuntimeProject, "--no-restore", "--" };
        command.AddRange(arguments);
        return RunProcess("dotnet", command, RepositoryRoot, environment);
    }

    private static ProcessResult RunProcess(string fileName, IEnumerable<string> arguments, string workingDirectory, IDictionary<string, string?>? environment)
    {
        var startInfo = new ProcessStartInfo(fileName)
        {
            WorkingDirectory = workingDirectory,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var argument in arguments)
            startInfo.ArgumentList.Add(argument);
        if (environment is not null)
            foreach (var pair in environment)
                startInfo.Environment[pair.Key] = pair.Value;
        using var process = Process.Start(startInfo) ?? throw new InvalidOperationException($"Unable to start {fileName}.");
        var output = process.StandardOutput.ReadToEnd();
        var error = process.StandardError.ReadToEnd();
        process.WaitForExit();
        return new ProcessResult(process.ExitCode, output, error);
    }

    private static bool HasDiagnosticCode(ProcessResult result, string code) =>
        result.StandardError.Contains(code, StringComparison.OrdinalIgnoreCase)
        || result.StandardOutput.Contains(code, StringComparison.OrdinalIgnoreCase);

    private static bool HasAnyDiagnosticCode(ProcessResult result, params string[] codes) => codes.Any(code => HasDiagnosticCode(result, code));

    private static string FindRepositoryRoot()
    {
        var current = Directory.GetCurrentDirectory();
        while (!File.Exists(Path.Combine(current, "package.json")))
        {
            var parent = Directory.GetParent(current)?.FullName;
            if (parent is null)
                throw new InvalidOperationException("Unable to locate repository root.");
            current = parent;
        }
        return current;
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        }
        catch
        {
            // 临时目录清理失败不应掩盖测试结果。
        }
    }

    private sealed record ProcessResult(int ExitCode, string StandardOutput, string StandardError);
}
