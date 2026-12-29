#nullable enable

using System;
using System.Collections.Generic;
using System.Linq;

namespace VisualBridge.Editor.V2.Compilation
{
    public sealed class UnityCompilationPlan
    {
        public UnityCompilationPlan(string outputRoot, IReadOnlyList<UnityModuleCompilation> modules)
        {
            OutputRoot = RequireText(outputRoot, nameof(outputRoot));
            Modules = modules ?? throw new ArgumentNullException(nameof(modules));
            if (Modules.Count == 0)
            {
                throw new ArgumentException("At least one module is required.", nameof(modules));
            }

            var duplicateIds = Modules.GroupBy(module => module.ModuleId, StringComparer.Ordinal)
                .Where(group => group.Count() > 1)
                .Select(group => group.Key)
                .ToArray();
            if (duplicateIds.Length > 0)
            {
                throw new ArgumentException("Compilation modules must have unique IDs.", nameof(modules));
            }
        }

        public string OutputRoot { get; }

        public IReadOnlyList<UnityModuleCompilation> Modules { get; }

        private static string RequireText(string value, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ArgumentException("Value is required.", parameterName);
            }

            return value;
        }
    }

    public sealed class UnityModuleCompilation
    {
        public UnityModuleCompilation(string moduleId, string catalogPath, string outputPath)
        {
            ModuleId = RequireText(moduleId, nameof(moduleId));
            CatalogPath = RequireText(catalogPath, nameof(catalogPath));
            OutputPath = RequireText(outputPath, nameof(outputPath));
        }

        public string ModuleId { get; }

        public string CatalogPath { get; }

        public string OutputPath { get; }

        private static string RequireText(string value, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ArgumentException("Value is required.", parameterName);
            }

            return value;
        }
    }

    public interface IUnityModuleCompiler
    {
        UnityModuleCompilationResult Compile(UnityModuleCompilation module);
    }

    public sealed class UnityModuleCompilationResult
    {
        public UnityModuleCompilationResult(string moduleId, string outputPath, IReadOnlyList<string> diagnostics)
        {
            ModuleId = moduleId ?? throw new ArgumentNullException(nameof(moduleId));
            OutputPath = outputPath ?? throw new ArgumentNullException(nameof(outputPath));
            Diagnostics = diagnostics ?? throw new ArgumentNullException(nameof(diagnostics));
        }

        public string ModuleId { get; }

        public string OutputPath { get; }

        public IReadOnlyList<string> Diagnostics { get; }
    }

    public sealed class UnityCompilationReport
    {
        public UnityCompilationReport(IReadOnlyList<UnityModuleCompilationResult> results)
        {
            Results = results ?? throw new ArgumentNullException(nameof(results));
        }

        public IReadOnlyList<UnityModuleCompilationResult> Results { get; }
    }

    public sealed class UnityCompilationCoordinator
    {
        private readonly IUnityModuleCompiler compiler;

        public UnityCompilationCoordinator(IUnityModuleCompiler compiler)
        {
            this.compiler = compiler ?? throw new ArgumentNullException(nameof(compiler));
        }

        public UnityCompilationReport Compile(UnityCompilationPlan plan)
        {
            if (plan == null)
            {
                throw new ArgumentNullException(nameof(plan));
            }

            var results = new List<UnityModuleCompilationResult>(plan.Modules.Count);
            foreach (var module in plan.Modules)
            {
                results.Add(compiler.Compile(module));
            }

            return new UnityCompilationReport(results);
        }
    }
}
