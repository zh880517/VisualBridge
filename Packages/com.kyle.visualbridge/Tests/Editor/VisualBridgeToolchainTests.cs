using System.IO;
using NUnit.Framework;

namespace VisualBridge.Editor.Tests
{
    public sealed class VisualBridgeToolchainTests
    {
        [Test]
        public void ReleaseManifestRequiresHashesAndParsesAssets()
        {
            var manifest = VisualBridgeReleaseManifest.Parse("{\"formatVersion\":1,\"version\":\"0.1.0\",\"tag\":\"v0.1.0\",\"assets\":[{\"kind\":\"vsix\",\"url\":\"https://example.test/a.vsix\",\"sha256\":\"sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\"}]}");
            Assert.AreEqual("v0.1.0", manifest.tag);
            Assert.AreEqual(1, manifest.assets.Count);
        }

        [Test]
        public void UpdateTransactionRestoresOriginalFileWhenNotCommitted()
        {
            var root = Path.Combine(Path.GetTempPath(), "visualbridge-toolchain-test-" + Path.GetRandomFileName());
            Directory.CreateDirectory(root);
            var path = Path.Combine(root, "value.txt");
            File.WriteAllText(path, "before");
            try
            {
                using (var transaction = new VisualBridgeUpdateTransaction(root))
                {
                    transaction.Backup(path);
                    File.WriteAllText(path, "after");
                }
                Assert.AreEqual("before", File.ReadAllText(path));
            }
            finally
            {
                if (Directory.Exists(root)) Directory.Delete(root, true);
            }
        }

        [Test]
        public void PackageReferenceRejectsFloatingBranch()
        {
            Assert.Throws<System.IO.InvalidDataException>(() => VisualBridgePackageReference.Parse("https://github.com/zh880517/VisualBridge.git?path=Packages/com.kyle.visualbridge#main"));
            var reference = VisualBridgePackageReference.FromRelease("zh880517/VisualBridge", "v0.1.0");
            Assert.AreEqual("v0.1.0", reference.Revision);
        }
    }
}
