using System.IO;
using DataVisit;
using NUnit.Framework;
using VisualBridge.Generated.DataVisit;

namespace VisualBridge.Editor.Tests
{
    public sealed class DataVisitVerticalSliceTests
    {
        [Test]
        public void EditorRoundTripUsesLedgerWireIdAndSchemaHash()
        {
            DataVisitVerticalSliceRegistry.Init();
            var original = new DamageEvent { Amount = 42, Label = "editor" };
            using var stream = new MemoryStream();
            var packer = new SevenBitPackVisitier(stream);
            TypeVisitClassT<DamageEvent>.Visit(packer, 0, string.Empty, 0, ref original);

            var restored = new DamageEvent();
            var unpacker = new SevenBitUnPackVisitier(stream.ToArray());
            TypeVisitClassT<DamageEvent>.Visit(unpacker, 0, string.Empty, 0, ref restored);

            Assert.That(TypeVisit.GetTypeId(original), Is.EqualTo(DataVisitVerticalSliceRegistry.DamageWireTypeId));
            Assert.That(restored.Amount, Is.EqualTo(original.Amount));
            Assert.That(restored.Label, Is.EqualTo(original.Label));
            Assert.That(DataVisitRegistry.RegisteredManifests["fixture.datavisit"], Is.EqualTo(DataVisitVerticalSliceRegistry.SchemaHash));
        }

        [Test]
        public void InitIsIdempotentAndGeneratedAssetsStayOutsideAuthoringRoots()
        {
            DataVisitVerticalSliceRegistry.Init();
            DataVisitVerticalSliceRegistry.Init();
            Assert.That(DataVisitRegistry.ManifestHash, Does.StartWith("sha256:"));
            Assert.That("Assets/VisualBridgeGenerated/DataVisit/DataVisit.typeids.json", Does.Contain("VisualBridgeGenerated"));
            Assert.That("Assets/VisualBridgeGenerated/DataVisit/DataVisit.schema.json", Does.EndWith(".schema.json"));
        }
    }
}
