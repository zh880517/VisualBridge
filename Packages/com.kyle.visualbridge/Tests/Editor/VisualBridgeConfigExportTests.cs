using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using NUnit.Framework;
using VisualBridge.Editor.ConfigExport;

namespace VisualBridge.Editor.Tests
{
    public sealed class VisualBridgeConfigExportTests
    {
        [Test]
        public void QueriesConfigsAndDependenciesWithCycleProtection()
        {
            using (var fixture = new ConfigExportFixture())
            {
                var service = new VisualBridgeConfigExportService(fixture.Root);
                var modules = service.QueryModules();
                Assert.That(modules.Modules.Single().PathStatus, Is.EqualTo(PathStatus.Valid));
                Assert.That(modules.Modules.Single().DeclarationOrder, Is.Zero);

                var configs = service.QueryConfigs("test");
                Assert.That(configs.Configs.Select(value => value.ConfigId), Is.EqualTo(new[] { "a", "b", "c" }));
                Assert.That(configs.Diagnostics.Any(value => value.Code == "config.invalidJson"), Is.True);

                var all = service.QueryAllDependencies(configs.Configs[0]);
                Assert.That(all.Dependencies.Select(value => value.ConfigId), Is.EqualTo(new[] { "b", "c" }));
            }
        }

        [Test]
        public void ExportPreservesRequestedOrderAndPropagatesWriterErrors()
        {
            using (var fixture = new ConfigExportFixture())
            {
                var writer = new RecordingWriter();
                var callbacks = new RecordingCallbacks();
                var service = new VisualBridgeConfigExportService(fixture.Root);
                var result = service.Export(new ExportRequest(writer, callbacks, "test", new[] { "c", "unknown", "a" }));

                Assert.That(result.Exported.Select(value => value.ConfigId), Is.EqualTo(new[] { "c", "a" }));
                Assert.That(result.Diagnostics.Any(value => value.Code == "config.unknownId"), Is.True);
                Assert.That(writer.ConfigIds, Is.EqualTo(new[] { "c", "a" }));
                Assert.That(callbacks.Events.First(), Is.EqualTo("export.begin"));
                Assert.That(callbacks.Events.Last(), Is.EqualTo("export.end"));

                var failing = new RecordingWriter { ThrowOnBegin = true };
                Assert.Throws<InvalidOperationException>(() => service.Export(new ExportRequest(failing, callbacks, "test", new[] { "a" })));
            }
        }

        [Test]
        public void FindsModuleIntegrationByAttributeWithoutRegistration()
        {
            var writer = VisualBridgeConfigModuleIntegrationDiscovery.CreateWriter("test.discovery");
            Assert.That(writer, Is.TypeOf<RecordingWriter>());
        }

        private sealed class RecordingWriter : IVisualBridgeConfigWriter
        {
            public readonly List<string> ConfigIds = new List<string>();
            public bool ThrowOnBegin;
            public void BeginConfig(VisualBridgeExportContext context) { if (ThrowOnBegin) throw new InvalidOperationException("writer"); ConfigIds.Add(context.ConfigId); }
            public void BeginType(VisualBridgeTypeContext context) { }
            public void WriteBool(VisualBridgeValueContext field, bool value) { }
            public void WriteByte(VisualBridgeValueContext field, byte value) { }
            public void WriteSByte(VisualBridgeValueContext field, sbyte value) { }
            public void WriteInt16(VisualBridgeValueContext field, short value) { }
            public void WriteUInt16(VisualBridgeValueContext field, ushort value) { }
            public void WriteInt32(VisualBridgeValueContext field, int value) { }
            public void WriteUInt32(VisualBridgeValueContext field, uint value) { }
            public void WriteInt64(VisualBridgeValueContext field, long value) { }
            public void WriteUInt64(VisualBridgeValueContext field, ulong value) { }
            public void WriteFloat(VisualBridgeValueContext field, float value) { }
            public void WriteDouble(VisualBridgeValueContext field, double value) { }
            public void WriteString(VisualBridgeValueContext field, string value) { }
            public void WriteEnum(VisualBridgeValueContext field, VisualBridgeEnumValue value) { }
            public void WriteNull(VisualBridgeValueContext field) { }
            public void BeginContainer(VisualBridgeContainerContext context) { }
            public void EndContainer() { }
            public void EndType() { }
            public void EndConfig() { }
            public byte[] ToBytes() { return new byte[] { 1 }; }
        }

        [VisualBridgeConfigModule("test.discovery")]
        private sealed class TestModuleIntegration : IVisualBridgeConfigModuleIntegration
        {
            public IVisualBridgeConfigWriter CreateWriter() => new RecordingWriter();
        }

        private sealed class RecordingCallbacks : IVisualBridgeConfigExportCallbacks
        {
            public readonly List<string> Events = new List<string>();
            public void OnExportBegin(ExportRequest request) { Events.Add("export.begin"); }
            public void OnModuleBegin(ModuleInfo module) { Events.Add("module.begin"); }
            public void OnConfigBegin(ConfigInfo config) { Events.Add("config.begin:" + config.ConfigId); }
            public void OnConfigWritten(ConfigInfo config, byte[] bytes) { Events.Add("config.written:" + config.ConfigId); }
            public void OnConfigSkipped(ConfigInfo config, Diagnostic diagnostic) { Events.Add("config.skipped:" + config.ConfigId); }
            public void OnConfigEnd(ConfigInfo config) { Events.Add("config.end:" + config.ConfigId); }
            public void OnModuleEnd(ModuleInfo module) { Events.Add("module.end"); }
            public void OnExportEnd(ExportResult result) { Events.Add("export.end"); }
        }

        private sealed class ConfigExportFixture : IDisposable
        {
            public ConfigExportFixture()
            {
                Root = Path.Combine(Path.GetTempPath(), "VisualBridgeConfigExportTests", Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(Path.Combine(Root, "ProjectSettings"));
                Directory.CreateDirectory(Path.Combine(Root, "Authoring", "Config"));
                Directory.CreateDirectory(Path.Combine(Root, "Authoring", "Catalog"));
                File.WriteAllText(Path.Combine(Root, "ProjectSettings", "VisualBridgeIntegration.json"),
                    "{\"formatVersion\":1,\"authoringProject\":\"Authoring/VisualBridge.project.vbjson\",\"catalogExports\":[{\"catalogId\":\"test.catalog\",\"title\":\"Test\",\"output\":\"Authoring/Catalog/Test.vbstructuredcatalog\",\"types\":[\"Test.Settings, Test\"]}],\"compileOutputRoot\":\"Library/VisualBridge/Compiled\"}");
                File.WriteAllText(Path.Combine(Root, "Authoring", "VisualBridge.project.vbjson"),
                    "{\"formatVersion\":2,\"projectId\":\"test.project\",\"documentRoots\":[\"Config\"],\"modules\":[{\"id\":\"test\",\"entry\":\"Modules/test.vbmodule.js\",\"options\":{\"configRoot\":\"Config\"}}],\"documentTypes\":[{\"id\":\"test.settings\",\"editor\":\"test\",\"include\":[\"Config/**/*.json\"],\"exclude\":[],\"catalogs\":[\"Catalog/Test.vbstructuredcatalog\"]}]}");
                File.WriteAllText(Path.Combine(Root, "Authoring", "Catalog", "Test.vbstructuredcatalog"),
                    "{\"formatVersion\":1,\"catalogId\":\"test.catalog\",\"title\":\"Test\",\"source\":{},\"configTypes\":[{\"id\":\"test.settings\",\"typeName\":\"Test.Settings\",\"properties\":[{\"id\":\"value\",\"valueType\":\"number\",\"dataTypeId\":\"int\",\"tag\":1}]}]}");
                Write("a", "b"); Write("b", "c"); Write("c", "a");
                File.WriteAllText(Path.Combine(Root, "Authoring", "Config", "bad.json"), "{ invalid");
            }

            public string Root { get; }
            private void Write(string id, string dependency)
            {
                File.WriteAllText(Path.Combine(Root, "Authoring", "Config", id + ".json"),
                    JsonConvert.SerializeObject(new { documentId = id, configTypeId = "test.settings", properties = new { value = 1 }, dependencies = new[] { dependency } }));
            }
            public void Dispose() { if (Directory.Exists(Root)) Directory.Delete(Root, true); }
        }
    }
}
