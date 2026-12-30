using System;
using System.Collections.Generic;
using System.Linq;

namespace VisualBridge.Editor.Tests
{
    /// <summary>
    /// Project File 的测试构造器：集中 artifacts、externRoot、modules 与 tableLayout 的位置，避免每个
    /// EditMode fixture 各写一份容易漂移的内联字符串。
    /// </summary>
    internal static class VisualBridgeProjectFixture
    {
        public const string TableModuleId = "visualbridge.table";
        public const string TableModuleEntry = "Generated/modules.vbmodule.js";
        public const string DefaultTableLayoutJson = "{ \"nameKeyRow\": 2, \"dataStartRow\": 3 }";

        public static string Module(string id, string entry, string optionsJson = null, string hash = null)
        {
            return "{ \"id\": \"" + id + "\", \"typeMetadata\": [],"
                + " \"export\": { \"formatId\": \"" + FormatId(id) + "\", \"outputRoot\": \"Compiled\", \"extension\": \".bytes\" }"
                + (optionsJson == null ? string.Empty : ", \"options\": " + optionsJson)
                + " }";
        }

        public static string TableModule(string layoutJson = DefaultTableLayoutJson)
        {
            return layoutJson == null
                ? Module(TableModuleId, TableModuleEntry)
                : Module(TableModuleId, TableModuleEntry, "{ \"tableLayout\": " + layoutJson + " }");
        }

        public static string Project(
            string projectId,
            string documentRootsJson,
            string documentTypesJson,
            IEnumerable<string> modules = null,
            string providersJson = null)
        {
            var moduleList = modules == null ? Array.Empty<string>() : modules.ToArray();
            return "{\n"
                + "  \"projectId\": \"" + projectId + "\",\n"
                + "  \"externRoot\": \".\",\n"
                + "  \"artifacts\": { \"shared\": { \"entry\": \"shared.js\", \"hash\": \"sha256:" + new string('0', 64) + "\" }, \"modules\": { \"entry\": \"modules.vbmodule.js\", \"hash\": \"sha256:" + new string('0', 64) + "\" }, \"mcp\": { \"entry\": \"mcp.js\", \"hash\": \"sha256:" + new string('0', 64) + "\" } },\n"
                + "  \"typeMetadata\": [],\n"
                + "  \"documentRoots\": [" + documentRootsJson + "],\n"
                + "  \"modules\": [" + string.Join(", ", moduleList) + "],\n"
                + "  \"documentTypes\": [" + documentTypesJson + "]"
                + (providersJson == null ? string.Empty : ",\n  \"providers\": [" + providersJson + "]")
                + "\n}\n";
        }

        private static string FormatId(string moduleId)
        {
            var suffix = moduleId.StartsWith("visualbridge.", StringComparison.Ordinal)
                ? moduleId.Substring("visualbridge.".Length)
                : "module";
            return "visualbridge." + suffix + ".runtime.bytes";
        }
    }
}
