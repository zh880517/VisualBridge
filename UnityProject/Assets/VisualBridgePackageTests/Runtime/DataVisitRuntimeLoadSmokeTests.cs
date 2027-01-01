using System.IO;
using DataVisit;
using NUnit.Framework;

namespace VisualBridge.Runtime.Tests
{
    public sealed class DataVisitRuntimeLoadSmokeTests
    {
        [Test]
        public void PlayerRuntimeCanLoadAndRoundTripPrimitiveData()
        {
            InnerTypeVisit.ClearForTests();
            var value = 73;
            using var stream = new MemoryStream();
            TypeVisitT<int>.Visit(new RawBitPackVisitier(stream), 0, string.Empty, 0, ref value);
            var restored = 0;
            TypeVisitT<int>.Visit(new RawBitUnPackVisitier(stream.ToArray()), 0, string.Empty, 0, ref restored);
            Assert.That(restored, Is.EqualTo(value));
        }
    }
}
