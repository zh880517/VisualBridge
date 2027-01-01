using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace DataVisit
{
    /// <summary>保存已初始化 DataVisit 模块的确定性 manifest hash。</summary>
    public static class DataVisitRegistry
    {
        private static readonly object Gate = new object();
        private static readonly Dictionary<string, string> Manifests = new Dictionary<string, string>(StringComparer.Ordinal);

        public static IReadOnlyDictionary<string, string> RegisteredManifests
        {
            get
            {
                lock (Gate)
                    return new Dictionary<string, string>(Manifests, StringComparer.Ordinal);
            }
        }

        public static string ManifestHash
        {
            get
            {
                lock (Gate)
                {
                    var text = string.Join("\n", Manifests.OrderBy(value => value.Key, StringComparer.Ordinal).Select(value => value.Key + "=" + value.Value));
                    return "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
                }
            }
        }

        public static void RegisterManifest(string moduleKey, string manifestHash)
        {
            if (string.IsNullOrWhiteSpace(moduleKey) || string.IsNullOrWhiteSpace(manifestHash))
                throw new DataVisitException(DataVisitErrorCode.RegistryConflict, "DataVisit registry manifest identity cannot be empty.");
            lock (Gate)
            {
                if (Manifests.TryGetValue(moduleKey, out var existing))
                {
                    if (!string.Equals(existing, manifestHash, StringComparison.Ordinal))
                        throw new DataVisitException(DataVisitErrorCode.RegistryConflict, $"DataVisit manifest for '{moduleKey}' changed after initialization.");
                    return;
                }
                Manifests.Add(moduleKey, manifestHash);
            }
        }

        public static void ClearForTests()
        {
            lock (Gate)
                Manifests.Clear();
        }
    }
}
