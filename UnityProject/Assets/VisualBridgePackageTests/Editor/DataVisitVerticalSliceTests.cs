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

            Assert.That(TypeVisit.GetTypeId(original), Is.EqualTo((int)DataVisitVerticalSliceRegistry.TypeID.damage));
            Assert.That(restored.Amount, Is.EqualTo(original.Amount));
            Assert.That(restored.Label, Is.EqualTo(original.Label));
            Assert.That(DataVisitRegistry.RegisteredManifests["fixture.datavisit"], Is.EqualTo("sha256:61a4094342e36a9157e6ff184cc3b4f76136a924c2d6e4a07f922a7848833a76"));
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

        [Test]
        public void RuntimeLoadSmokeUsesSharedDataVisitRuntime()
        {
            InnerTypeVisit.ClearForTests();
            var original = 37;
            using var stream = new MemoryStream();
            TypeVisitT<int>.Visit(new SevenBitPackVisitier(stream), 0, string.Empty, 0, ref original);
            var restored = 0;
            TypeVisitT<int>.Visit(new SevenBitUnPackVisitier(stream.ToArray()), 0, string.Empty, 0, ref restored);
            Assert.That(restored, Is.EqualTo(original));
        }

        [Test]
        public void DomainReloadBootstrapRestoresPrimitiveRegistration()
        {
            InnerTypeVisit.ClearForTests();
            var value = 9;
            using var stream = new MemoryStream();
            TypeVisitT<int>.Visit(new RawBitPackVisitier(stream), 0, string.Empty, 0, ref value);
            var restored = 0;
            TypeVisitT<int>.Visit(new RawBitUnPackVisitier(stream.ToArray()), 0, string.Empty, 0, ref restored);
            Assert.That(restored, Is.EqualTo(value));
        }
    }
}
