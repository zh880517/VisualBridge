#nullable enable

using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using UnityEditor;

namespace VisualBridge.Editor.ConfigExport
{
    internal static class VisualBridgeConfigModuleIntegrationDiscovery
    {
        public static IVisualBridgeConfigWriter CreateWriter(string moduleId)
        {
            var candidates = TypeCache.GetTypesWithAttribute<VisualBridgeConfigModuleAttribute>()
                .Where(type => !type.IsAbstract && typeof(IVisualBridgeConfigModuleIntegration).IsAssignableFrom(type))
                .Select(type => new Candidate(type, (VisualBridgeConfigModuleAttribute)Attribute.GetCustomAttribute(
                    type,
                    typeof(VisualBridgeConfigModuleAttribute))))
                .Where(value => value.Attribute != null
                    && (string.Equals(value.Attribute.ModuleId, moduleId, StringComparison.Ordinal)
                        || value.Attribute.ModuleId == "*"))
                .OrderBy(value => value.Attribute.ModuleId == "*" ? 1 : 0)
                .ThenBy(value => value.Type.FullName, StringComparer.Ordinal)
                .ToArray();

            if (candidates.Length == 0)
                throw new InvalidOperationException($"No config module integration was found for '{moduleId}'.");

            var exact = candidates.Where(value => value.Attribute.ModuleId == moduleId).ToArray();
            if (exact.Length > 1)
                throw new InvalidOperationException($"Multiple config module integrations were found for '{moduleId}': {string.Join(", ", exact.Select(value => value.Type.FullName))}.");

            var selected = exact.Length == 1 ? exact[0] : candidates[0];
            if (selected.Type.GetConstructor(
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
                    null,
                    Type.EmptyTypes,
                    null) == null)
                throw new InvalidOperationException($"Config module integration '{selected.Type.FullName}' must have a parameterless constructor.");

            var integration = (IVisualBridgeConfigModuleIntegration)Activator.CreateInstance(selected.Type, true);
            return integration.CreateWriter() ?? throw new InvalidOperationException($"Config module integration '{selected.Type.FullName}' returned a null writer.");
        }

        private sealed record Candidate(Type Type, VisualBridgeConfigModuleAttribute Attribute);
    }
}
