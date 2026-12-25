#nullable enable

using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Unity.Pipeline.Commands;
using UnityEngine;

namespace VisualBridge.Editor.ConfigExport
{
    /// <summary>
    /// Unity Pipeline 暴露的配置导出入口。请求和事件文件构成跨进程协议，目标文件事务仍由外部调用方负责。
    /// </summary>
    public static class VisualBridgeConfigExportCliCommand
    {
        private const int ProtocolVersion = 1;

        [CliCommand("visualbridge.config_export", "Export VisualBridge configurations from the Editor", Effect = CommandEffect.Idempotent)]
        public static string Export(
            [CliArg("request-path", "Path to a VisualBridge config export request JSON file", Required = true)] string requestPath,
            [CliArg("events-path", "Path to the NDJSON export event file", Required = true)] string eventsPath)
        {
            var request = ReadRequest(requestPath);
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var service = new VisualBridgeConfigExportService(projectRoot);
            var fullEventsPath = Path.GetFullPath(eventsPath);
            var parent = Path.GetDirectoryName(fullEventsPath);
            if (!string.IsNullOrEmpty(parent))
                Directory.CreateDirectory(parent);

            using (var callbacks = new VisualBridgeConfigExportNdjsonCallbacks(fullEventsPath, request))
            {
                var configIds = ResolveConfigSelection(service, request);
                ExportResult result;
                try
                {
                    result = service.Export(request.ModuleId, callbacks, configIds);
                }
                catch (Exception exception)
                {
                    Debug.LogException(exception);
                    throw;
                }
                return JsonConvert.SerializeObject(new
                {
                    version = ProtocolVersion,
                    moduleId = request.ModuleId,
                    eventsPath = fullEventsPath,
                    success = !IsBlocking(result.Diagnostics),
                    exportedCount = result.Exported.Count,
                    diagnostics = result.Diagnostics,
                });
            }
        }

        private static ConfigExportRequest ReadRequest(string requestPath)
        {
            if (string.IsNullOrWhiteSpace(requestPath))
                throw new ArgumentException("The request path is required.", nameof(requestPath));

            var fullPath = Path.GetFullPath(requestPath);
            var json = JObject.Parse(File.ReadAllText(fullPath, Encoding.UTF8));
            var allowed = new HashSet<string>(StringComparer.Ordinal)
            {
                "type", "version", "requestId", "moduleId", "configIds", "configPaths",
            };
            foreach (var property in json.Properties())
            {
                if (!allowed.Contains(property.Name))
                    throw new InvalidDataException($"Unknown config export request property '{property.Name}'.");
            }

            if (!string.Equals((string?)json["type"], "configExportRequest", StringComparison.Ordinal))
                throw new InvalidDataException("Config export request type must be 'configExportRequest'.");
            if ((int?)json["version"] != ProtocolVersion)
                throw new InvalidDataException($"Unsupported config export protocol version. Expected {ProtocolVersion}.");

            var moduleId = (string?)json["moduleId"];
            if (string.IsNullOrWhiteSpace(moduleId))
                throw new InvalidDataException("Config export request moduleId is required.");

            var configIds = ReadStringArray(json["configIds"], "configIds");
            var configPaths = ReadStringArray(json["configPaths"], "configPaths");
            if (configIds != null && configPaths != null)
                throw new InvalidDataException("Only one of configIds and configPaths may be provided.");

            return new ConfigExportRequest(
                (string?)json["requestId"],
                moduleId!,
                configIds,
                configPaths);
        }

        private static IReadOnlyList<string>? ReadStringArray(JToken? token, string propertyName)
        {
            if (token == null)
                return null;
            if (token.Type != JTokenType.Array)
                throw new InvalidDataException($"Config export request {propertyName} must be an array.");

            var values = new List<string>();
            foreach (var item in token)
            {
                var value = (string?)item;
                if (string.IsNullOrWhiteSpace(value))
                    throw new InvalidDataException($"Config export request {propertyName} contains an empty value.");
                if (values.Contains(value, StringComparer.Ordinal))
                    throw new InvalidDataException($"Config export request {propertyName} contains a duplicate value '{value}'.");
                values.Add(value!);
            }

            return values;
        }

        private static IReadOnlyList<string>? ResolveConfigSelection(
            VisualBridgeConfigExportService service,
            ConfigExportRequest request)
        {
            if (request.ConfigPaths == null)
                return request.ConfigIds;

            var module = service.QueryModules().Modules.FirstOrDefault(value =>
                string.Equals(value.Id, request.ModuleId, StringComparison.Ordinal));
            var configs = service.QueryConfigs(request.ModuleId).Configs;
            var selected = new List<string>(request.ConfigPaths.Count);
            foreach (var path in request.ConfigPaths)
            {
                var normalized = NormalizePath(path);
                var match = configs.FirstOrDefault(config =>
                    string.Equals(NormalizePath(config.RelativePath), normalized, StringComparison.Ordinal)
                    || normalized.EndsWith("/" + NormalizePath(config.RelativePath), StringComparison.Ordinal)
                    || (module != null && string.Equals(
                        NormalizePath(Path.Combine(module.ConfigRootPath, path)),
                        NormalizePath(config.RelativePath),
                        StringComparison.Ordinal)));
                selected.Add(match?.ConfigId ?? path);
            }

            return selected;
        }

        private static string NormalizePath(string path)
        {
            return path.Replace('\\', '/').TrimStart('/');
        }

        private static bool IsBlocking(IReadOnlyList<Diagnostic> diagnostics)
        {
            return diagnostics.Any(diagnostic =>
                diagnostic.Code == "config.moduleUnknown"
                || diagnostic.Code == "config.moduleRootMissing"
                || diagnostic.Code == "config.scanFailed"
                || diagnostic.Code == "compile.pathOutsideProject");
        }

        private sealed record ConfigExportRequest(
            string? RequestId,
            string ModuleId,
            IReadOnlyList<string>? ConfigIds,
            IReadOnlyList<string>? ConfigPaths);

        private sealed class VisualBridgeConfigExportNdjsonCallbacks : IVisualBridgeConfigExportCallbacks, IDisposable
        {
            private readonly StreamWriter writer;
            private readonly ConfigExportRequest request;

            public VisualBridgeConfigExportNdjsonCallbacks(string path, ConfigExportRequest request)
            {
                this.request = request;
                writer = new StreamWriter(path, false, new UTF8Encoding(false));
            }

            public void OnExportBegin(ExportRequest exportRequest)
            {
                Write(new
                {
                    type = "exportBegin",
                    version = ProtocolVersion,
                    moduleId = request.ModuleId,
                    requestId = request.RequestId,
                });
            }

            public void OnModuleBegin(ModuleInfo module)
            {
                Write(new
                {
                    type = "moduleBegin",
                    version = ProtocolVersion,
                    moduleId = module.Id,
                    configRootPath = module.ConfigRootPath,
                });
            }

            public void OnConfigBegin(ConfigInfo config)
            {
                Write(new
                {
                    type = "configBegin",
                    version = ProtocolVersion,
                    moduleId = config.ModuleId,
                    configId = config.ConfigId,
                    relativePath = config.RelativePath,
                });
            }

            public void OnConfigWritten(ConfigInfo config, byte[] bytes)
            {
                Write(new
                {
                    type = "configWritten",
                    version = ProtocolVersion,
                    moduleId = config.ModuleId,
                    configId = config.ConfigId,
                    relativePath = config.RelativePath,
                    payloadBase64 = Convert.ToBase64String(bytes),
                    byteLength = bytes.Length,
                    sha256 = Sha256(bytes),
                });
            }

            public void OnConfigSkipped(ConfigInfo config, Diagnostic diagnostic)
            {
                Write(new
                {
                    type = "configSkipped",
                    version = ProtocolVersion,
                    moduleId = config.ModuleId,
                    configId = string.IsNullOrEmpty(config.ConfigId) ? "unknown" : config.ConfigId,
                    relativePath = config.RelativePath,
                    diagnostic,
                });
            }

            public void OnConfigEnd(ConfigInfo config)
            {
                Write(new
                {
                    type = "configEnd",
                    version = ProtocolVersion,
                    moduleId = config.ModuleId,
                    configId = config.ConfigId,
                });
            }

            public void OnModuleEnd(ModuleInfo module)
            {
                Write(new
                {
                    type = "moduleEnd",
                    version = ProtocolVersion,
                    moduleId = module.Id,
                });
            }

            public void OnExportEnd(ExportResult result)
            {
                Write(new
                {
                    type = "exportEnd",
                    version = ProtocolVersion,
                    success = !IsBlocking(result.Diagnostics),
                    exportedCount = result.Exported.Count,
                    diagnostics = result.Diagnostics,
                });
                writer.Flush();
            }

            public void Dispose()
            {
                writer.Dispose();
            }

            private void Write(object value)
            {
                writer.WriteLine(JsonConvert.SerializeObject(value));
                writer.Flush();
            }

            private static string Sha256(byte[] bytes)
            {
                using (var algorithm = SHA256.Create())
                {
                    return BitConverter.ToString(algorithm.ComputeHash(bytes)).Replace("-", string.Empty).ToLowerInvariant();
                }
            }
        }

        [VisualBridgeConfigModule("*")]
        private sealed class VisualBridgeConfigTraceIntegration : IVisualBridgeConfigModuleIntegration
        {
            public IVisualBridgeConfigWriter CreateWriter() => new VisualBridgeConfigTraceWriter();
        }

        private sealed class VisualBridgeConfigTraceWriter : IVisualBridgeConfigWriter
        {
            private readonly List<JObject> operations = new List<JObject>();

            public void BeginConfig(VisualBridgeExportContext context)
            {
                operations.Clear();
                Add("beginConfig", new JObject
                {
                    ["moduleId"] = context.ModuleId,
                    ["configId"] = context.ConfigId,
                    ["relativePath"] = context.RelativePath,
                });
            }

            public void BeginType(VisualBridgeTypeContext context) => Add("beginType", JObject.FromObject(context));
            public void WriteBool(VisualBridgeValueContext field, bool value) => WriteScalar("bool", field, value);
            public void WriteByte(VisualBridgeValueContext field, byte value) => WriteScalar("byte", field, value);
            public void WriteSByte(VisualBridgeValueContext field, sbyte value) => WriteScalar("sbyte", field, value);
            public void WriteInt16(VisualBridgeValueContext field, short value) => WriteScalar("int16", field, value);
            public void WriteUInt16(VisualBridgeValueContext field, ushort value) => WriteScalar("uint16", field, value);
            public void WriteInt32(VisualBridgeValueContext field, int value) => WriteScalar("int32", field, value);
            public void WriteUInt32(VisualBridgeValueContext field, uint value) => WriteScalar("uint32", field, value);
            public void WriteInt64(VisualBridgeValueContext field, long value) => WriteScalar("int64", field, value);
            public void WriteUInt64(VisualBridgeValueContext field, ulong value) => WriteScalar("uint64", field, value);
            public void WriteFloat(VisualBridgeValueContext field, float value) => WriteScalar("float", field, value);
            public void WriteDouble(VisualBridgeValueContext field, double value) => WriteScalar("double", field, value);
            public void WriteString(VisualBridgeValueContext field, string value) => WriteScalar("string", field, value);

            public void WriteEnum(VisualBridgeValueContext field, VisualBridgeEnumValue value)
            {
                Add("enum", new JObject
                {
                    ["field"] = JObject.FromObject(field),
                    ["value"] = JObject.FromObject(value),
                });
            }

            public void WriteNull(VisualBridgeValueContext field) => Add("null", new JObject { ["field"] = JObject.FromObject(field) });

            public void BeginContainer(VisualBridgeContainerContext context) => Add("beginContainer", JObject.FromObject(context));
            public void EndContainer() => Add("endContainer", new JObject());
            public void EndType() => Add("endType", new JObject());
            public void EndConfig() => Add("endConfig", new JObject());

            public byte[] ToBytes()
            {
                return Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(operations, Formatting.None));
            }

            private void WriteScalar(string valueType, VisualBridgeValueContext field, object value)
            {
                Add("scalar", new JObject
                {
                    ["valueType"] = valueType,
                    ["field"] = JObject.FromObject(field),
                    ["value"] = JToken.FromObject(value),
                });
            }

            private void Add(string operation, JObject value)
            {
                value["operation"] = operation;
                operations.Add(value);
            }
        }
    }
}
