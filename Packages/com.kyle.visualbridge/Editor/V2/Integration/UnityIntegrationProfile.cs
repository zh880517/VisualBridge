#nullable enable

using System;
using System.Collections.Generic;

namespace VisualBridge.Editor.V2.Integration
{
    public sealed class UnityIntegrationProfile
    {
        public UnityIntegrationProfile(
            int formatVersion,
            string authoringProject,
            string compileOutputRoot,
            IReadOnlyList<CatalogExport> catalogExports)
        {
            if (formatVersion < 1)
            {
                throw new ArgumentOutOfRangeException(nameof(formatVersion));
            }

            FormatVersion = formatVersion;
            AuthoringProject = RequireText(authoringProject, nameof(authoringProject));
            CompileOutputRoot = RequireText(compileOutputRoot, nameof(compileOutputRoot));
            CatalogExports = catalogExports ?? throw new ArgumentNullException(nameof(catalogExports));
            if (CatalogExports.Count == 0)
            {
                throw new ArgumentException("At least one catalog export is required.", nameof(catalogExports));
            }
        }

        public int FormatVersion { get; }

        public string AuthoringProject { get; }

        public string CompileOutputRoot { get; }

        public IReadOnlyList<CatalogExport> CatalogExports { get; }

        private static string RequireText(string value, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ArgumentException("Value is required.", parameterName);
            }

            return value;
        }
    }

    public sealed class CatalogExport
    {
        public CatalogExport(string catalogId, string title, string output, IReadOnlyList<string> types)
        {
            CatalogId = RequireText(catalogId, nameof(catalogId));
            Title = RequireText(title, nameof(title));
            Output = RequireText(output, nameof(output));
            Types = types ?? throw new ArgumentNullException(nameof(types));
            if (Types.Count == 0)
            {
                throw new ArgumentException("At least one type is required.", nameof(types));
            }
        }

        public string CatalogId { get; }

        public string Title { get; }

        public string Output { get; }

        public IReadOnlyList<string> Types { get; }

        private static string RequireText(string value, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ArgumentException("Value is required.", parameterName);
            }

            return value;
        }
    }

    public sealed class UnityIntegrationProfileException : Exception
    {
        public UnityIntegrationProfileException(string code, string jsonPath, string detail)
            : base(code + " at " + jsonPath + ": " + detail)
        {
            Code = code;
            JsonPath = jsonPath;
            Detail = detail;
        }

        public string Code { get; }

        public string JsonPath { get; }

        public string Detail { get; }
    }
}
