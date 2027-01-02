#nullable disable

using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using DataVisit;

namespace DataVisitGolden;

internal static class Program
{
    private const uint Required = VisitFlag.Required;

    private static int Main()
    {
        try
        {
            TestBuiltinBootstrap();
            RegisterTypes();
            TestRegistrationRollback();
            TestGoldenBytes();
            TestRoundTrips();
            TestDeterministicCollections();
            TestStructuredFailures();
            Console.WriteLine("DataVisit DV-02 golden tests passed.");
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
    }

    private static void RegisterTypes()
    {
        InnerTypeVisit.ClearForTests();
        Parallel.For(0, 16, _ => InnerTypeVisit.Register());
        TypeVisitT<SampleStruct>.RegisterStruct(VisitSampleStruct);
        TypeVisitClassT<SampleEvent>.Register(1028, VisitSampleEvent);
    }

    private static void TestBuiltinBootstrap()
    {
        InnerTypeVisit.ClearForTests();
        var original = 17;
        using var memory = new MemoryStream();
        TypeVisitT<int>.Visit(new SevenBitPackVisitier(memory), 0, string.Empty, 0, ref original);
        var restored = 0;
        TypeVisitT<int>.Visit(new SevenBitUnPackVisitier(memory.ToArray()), 0, string.Empty, 0, ref restored);
        Assert(restored == original, "primitive bootstrap did not initialize automatically");
    }

    private static void TestRegistrationRollback()
    {
        try
        {
            using (TypeVisit.BeginRegistration())
            {
                TypeVisitClassT<TransactionEvent>.Register(4090, VisitTransactionEvent);
                throw new InvalidOperationException("simulate registration failure");
            }
        }
        catch (InvalidOperationException error) when (error.Message.Contains("simulate", StringComparison.Ordinal))
        {
        }

        ExpectCode(DataVisitErrorCode.UnknownTypeId, () => TypeVisit.GetVisit(4090));
        using (var registration = TypeVisit.BeginRegistration())
        {
            TypeVisitClassT<TransactionEvent>.Register(4090, VisitTransactionEvent);
            registration.Commit();
        }
        Assert(TypeVisit.GetTypeId(new TransactionEvent()) == 4090, "registration retry did not restore a clean registry");
    }

    private static void TestGoldenBytes()
    {
        AssertHex("RawBit primitives", PackRaw<byte>((IVisitier visitier, ref byte value) =>
        {
            value = 1;
            visitier.Visit(1, "byte", 0, ref value);
            value = 0xFF;
            visitier.Visit(2, "byte", 0, ref value);
        }, 0), "01ff");

        AssertHex("RawBit little-endian integer", PackRaw<int>((IVisitier visitier, ref int value) =>
        {
            value = 0x01020304;
            visitier.Visit(1, "integer", 0, ref value);
        }), "04030201");

        AssertHex("RawBit little-endian numbers", PackRaw<RawNumbers>((IVisitier visitier, ref RawNumbers value) =>
        {
            visitier.Visit(1, "short", VisitFlag.Required, ref value.Short);
            visitier.Visit(2, "int", VisitFlag.Required, ref value.Int);
            visitier.Visit(3, "long", VisitFlag.Required, ref value.Long);
            visitier.Visit(4, "float", VisitFlag.Required, ref value.Float);
            visitier.Visit(5, "double", VisitFlag.Required, ref value.Double);
        }, new RawNumbers { Short = 0x0102, Int = 0x01020304, Long = 0x0102030405060708, Float = 1f, Double = 1d }), "02010403020108070605040302010000803f000000000000f03f");

        AssertHex("RawBit null and empty", PackRaw<byte[]>((IVisitier visitier, ref byte[] value) =>
        {
            byte[] bytes = null!;
            visitier.Visit(1, "bytes", 0, ref bytes);
            bytes = Array.Empty<byte>();
            visitier.Visit(2, "empty", 0, ref bytes);
            string text = null!;
            visitier.Visit(3, "text", 0, ref text);
        }, null!), "ffffffff00000000ffffffff");

        AssertHex("SevenBit primitive and unknown field", PackSevenBit<int>((IVisitier visitier, ref int value) =>
        {
            value = 7;
            visitier.Visit(1, "value", 0, ref value);
            value = 0;
            visitier.Visit(9, "unknown", 0, ref value);
        }, 0), "0107");

        AssertHex("SevenBit required null string", PackSevenBit<string>((IVisitier visitier, ref string value) =>
        {
            value = null!;
            visitier.Visit(3, "required", Required, ref value);
        }, null!), "4300");

        AssertHex("SevenBit dynamic class", PackSevenBit<SampleEvent>((IVisitier visitier, ref SampleEvent value) =>
        {
            value = new SampleEvent { Amount = 7, Label = "hit" };
            visitier.VisitDynamicClass(4, "event", 0, ref value);
        }, null!), "7400840861010742036869748080");
    }

    private static void TestRoundTrips()
    {
        var raw = new SampleStruct { Count = 12, Mode = SampleMode.Fast, Name = "raw" };
        var rawBytes = PackRaw<SampleStruct>((IVisitier visitier, ref SampleStruct value) => visitier.VisitStruct(1, "model", 0, ref value), raw);
        var rawResult = default(SampleStruct);
        UnpackRaw(rawBytes, (IVisitier visitier, ref SampleStruct value) => visitier.VisitStruct(1, "model", 0, ref value), ref rawResult);
        Assert(rawResult.Equals(raw), "RawBit struct round-trip failed.");

        var model = new SampleEvent { Amount = 17, Label = "event" };
        var bytes = PackSevenBit<SampleEvent>((IVisitier visitier, ref SampleEvent value) => visitier.VisitDynamicClass(4, "event", 0, ref value), model);
        SampleEvent result = null!;
        UnpackSevenBit(bytes, (IVisitier visitier, ref SampleEvent value) => visitier.VisitDynamicClass(4, "event", 0, ref value), ref result);
        Assert(result is not null && result.Amount == model.Amount && result.Label == model.Label, "SevenBit dynamic class round-trip failed.");

        var values = new List<int> { 2, 4, 8 };
        var listBytes = PackSevenBit<List<int>>((IVisitier visitier, ref List<int> value) => visitier.VisitList(2, "values", 0, ref value), values);
        List<int> listResult = null!;
        UnpackSevenBit(listBytes, (IVisitier visitier, ref List<int> value) => visitier.VisitList(2, "values", 0, ref value), ref listResult);
        Assert(listResult.SequenceEqual(values), "SevenBit list round-trip failed.");
    }

    private static void TestDeterministicCollections()
    {
        var endianReader = new RawBitUnPackVisitier(new byte[] { 0x04, 0x03, 0x02, 0x01 });
        int endianValue = 0;
        endianReader.Visit(1, "value", VisitFlag.Required, ref endianValue);
        Assert(endianValue == 0x01020304, "RawBit did not decode little-endian integers consistently.");

        var first = new Dictionary<int, int> { [3] = 30, [1] = 10, [2] = 20 };
        var second = new Dictionary<int, int> { [2] = 20, [3] = 30, [1] = 10 };
        var firstSeven = PackSevenBit<Dictionary<int, int>>((IVisitier visitier, ref Dictionary<int, int> value) => visitier.VisitDictionary(1, "values", 0, ref value), first);
        var secondSeven = PackSevenBit<Dictionary<int, int>>((IVisitier visitier, ref Dictionary<int, int> value) => visitier.VisitDictionary(1, "values", 0, ref value), second);
        Assert(firstSeven.AsSpan().SequenceEqual(secondSeven), "SevenBit dictionary output depends on insertion order.");

        var firstRaw = PackRaw<Dictionary<int, int>>((IVisitier visitier, ref Dictionary<int, int> value) => visitier.VisitDictionary(1, "values", 0, ref value), first);
        var secondRaw = PackRaw<Dictionary<int, int>>((IVisitier visitier, ref Dictionary<int, int> value) => visitier.VisitDictionary(1, "values", 0, ref value), second);
        Assert(firstRaw.AsSpan().SequenceEqual(secondRaw), "RawBit dictionary output depends on insertion order.");

        var firstSet = new HashSet<int> { 3, 1, 2 };
        var secondSet = new HashSet<int> { 2, 3, 1 };
        var firstSetSeven = PackSevenBit<HashSet<int>>((IVisitier visitier, ref HashSet<int> value) => visitier.VisitHashSet(1, "values", 0, ref value), firstSet);
        var secondSetSeven = PackSevenBit<HashSet<int>>((IVisitier visitier, ref HashSet<int> value) => visitier.VisitHashSet(1, "values", 0, ref value), secondSet);
        Assert(firstSetSeven.AsSpan().SequenceEqual(secondSetSeven), "SevenBit HashSet output depends on insertion order.");
        var firstSetRaw = PackRaw<HashSet<int>>((IVisitier visitier, ref HashSet<int> value) => visitier.VisitHashSet(1, "values", 0, ref value), firstSet);
        var secondSetRaw = PackRaw<HashSet<int>>((IVisitier visitier, ref HashSet<int> value) => visitier.VisitHashSet(1, "values", 0, ref value), secondSet);
        Assert(firstSetRaw.AsSpan().SequenceEqual(secondSetRaw), "RawBit HashSet output depends on insertion order.");
        const string schema = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        var firstEnvelope = DataVisitPayloadEnvelope.Wrap(DataVisitCodec.RawBit, schema, firstRaw);
        var secondEnvelope = DataVisitPayloadEnvelope.Wrap(DataVisitCodec.RawBit, schema, secondRaw);
        Assert(firstEnvelope.AsSpan().SequenceEqual(secondEnvelope), "Envelope checksum depends on dictionary insertion order.");
    }

    private static void TestStructuredFailures()
    {
        ExpectCode(DataVisitErrorCode.TruncatedPayload, () =>
        {
            var reader = new RawBitUnPackVisitier(new byte[] { 1, 2 });
            int value = 0;
            reader.Visit(0, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.PayloadLimitExceeded, () =>
        {
            var data = new byte[5];
            BitConverter.GetBytes(DataVisitLimits.MaxCollectionCount + 1).CopyTo(data, 0);
            var reader = new RawBitUnPackVisitier(data);
            byte[] value = null!;
            reader.Visit(0, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.UnknownTypeId, () =>
        {
            var data = new byte[] { (byte)RawBitDataType.Dynamic, 0xFF, 0xFF, 0xFF, 0x7F };
            var reader = new RawBitUnPackVisitier(data);
            SampleEvent value = null!;
            reader.VisitDynamicClass(0, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.IncompatibleDataType, () =>
        {
            var reader = new SevenBitUnPackVisitier(new byte[] { (byte)(((byte)SevenBitDataType.String << 4) | 1), 0 });
            float value = 0;
            reader.Visit(1, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.NumberTooLarge, () =>
        {
            var data = new byte[] { 0, 0x80, 0x80, 0x80, 0x80, 0x10 };
            var reader = new SevenBitUnPackVisitier(data);
            uint value = 0;
            reader.Visit(0, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.NumberTooLarge, () =>
        {
            var data = new byte[] { 0, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02 };
            var reader = new SevenBitUnPackVisitier(data);
            ulong value = 0;
            reader.Visit(0, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.IncompatibleDataType, () =>
        {
            var data = new byte[] { (byte)(((byte)SevenBitDataType.Vector << 4) | 0), 1, 0 };
            var reader = new SevenBitUnPackVisitier(data);
            Dictionary<int, int> value = null!;
            reader.VisitDictionary(0, "value", 0, ref value);
        });

        var unknownDynamicWithFollowingField = new byte[]
        {
            (byte)(((byte)SevenBitDataType.DynamicBegin << 4) | 1),
            0, 0xE7, 0x07,
            (byte)(((byte)SevenBitDataType.StructBegin << 4) | 1),
            (byte)(((byte)SevenBitDataType.StructEnd << 4) | 0),
            (byte)(((byte)SevenBitDataType.StructEnd << 4) | 0),
            (byte)(((byte)SevenBitDataType.Positive << 4) | 2), 42,
        };
        var followingReader = new SevenBitUnPackVisitier(unknownDynamicWithFollowingField);
        int followingValue = 0;
        followingReader.Visit(2, "following", 0, ref followingValue);
        Assert(followingValue == 42, "unknown dynamic field did not consume its complete structure");

        ExpectCode(DataVisitErrorCode.UnknownTypeId, () =>
        {
            var reader = new SevenBitUnPackVisitier(unknownDynamicWithFollowingField);
            SampleEvent value = null!;
            reader.VisitDynamicClass(1, "value", 0, ref value);
        });

        var deepPayload = new List<byte>();
        for (var i = 0; i <= DataVisitLimits.MaxRecursionDepth; i++)
            deepPayload.Add((byte)((byte)SevenBitDataType.StructBegin << 4));
        for (var i = 0; i <= DataVisitLimits.MaxRecursionDepth; i++)
            deepPayload.Add((byte)((byte)SevenBitDataType.StructEnd << 4));
        ExpectCode(DataVisitErrorCode.PayloadLimitExceeded, () => new SevenBitUnPackVisitier(deepPayload.ToArray()).SkipField());

        var dynamicPayload = new List<byte>((DataVisitLimits.MaxDynamicObjectCount + 1) * 6);
        for (var i = 0; i <= DataVisitLimits.MaxDynamicObjectCount; i++)
        {
            dynamicPayload.Add((byte)((byte)SevenBitDataType.DynamicBegin << 4));
            dynamicPayload.Add((byte)((byte)SevenBitDataType.Positive << 4));
            dynamicPayload.Add(1);
            dynamicPayload.Add((byte)((byte)SevenBitDataType.StructBegin << 4));
            dynamicPayload.Add((byte)((byte)SevenBitDataType.StructEnd << 4));
            dynamicPayload.Add((byte)((byte)SevenBitDataType.StructEnd << 4));
        }
        ExpectCode(DataVisitErrorCode.PayloadLimitExceeded, () =>
        {
            var reader = new SevenBitUnPackVisitier(dynamicPayload.ToArray());
            for (var i = 0; i <= DataVisitLimits.MaxDynamicObjectCount; i++)
                reader.SkipField();
        });

        var oversizedString = new List<byte> { (byte)((byte)SevenBitDataType.String << 4) };
        AppendSevenBitNumber(oversizedString, (uint)DataVisitLimits.MaxStringBytes + 1);
        ExpectCode(DataVisitErrorCode.PayloadLimitExceeded, () =>
        {
            var reader = new SevenBitUnPackVisitier(oversizedString.ToArray());
            string value = string.Empty;
            reader.Visit(0, "value", 0, ref value);
        });

        var oversizedCollection = new List<byte> { (byte)((byte)SevenBitDataType.Vector << 4) };
        AppendSevenBitNumber(oversizedCollection, (uint)DataVisitLimits.MaxCollectionCount + 1);
        ExpectCode(DataVisitErrorCode.PayloadLimitExceeded, () =>
        {
            var reader = new SevenBitUnPackVisitier(oversizedCollection.ToArray());
            var value = new List<int>();
            reader.VisitList(0, "value", 0, ref value);
        });

        ExpectCode(DataVisitErrorCode.InvalidLength, () =>
        {
            var reader = new RawBitUnPackVisitier(BitConverter.GetBytes(-2));
            string value = string.Empty;
            reader.Visit(0, "value", 0, ref value);
        });
    }

    private static void AppendSevenBitNumber(List<byte> target, uint value)
    {
        while (value > 0x7f)
        {
            target.Add((byte)((value & 0x7f) | 0x80));
            value >>= 7;
        }
        target.Add((byte)value);
    }

    private static void VisitSampleStruct(IVisitier visitier, uint tag, string name, uint flag, ref SampleStruct value)
    {
        visitier.Visit(1, "count", flag, ref value.Count);
        visitier.VisitEnum(2, "mode", flag, ref value.Mode);
        visitier.Visit(3, "name", flag, ref value.Name);
    }

    private static void VisitSampleEvent(IVisitier visitier, uint tag, string name, uint flag, ref SampleEvent value)
    {
        visitier.Visit(1, "amount", flag, ref value.Amount);
        visitier.Visit(2, "label", flag, ref value.Label);
    }

    private static void VisitTransactionEvent(IVisitier visitier, uint tag, string name, uint flag, ref TransactionEvent value)
    {
        visitier.Visit(1, "value", flag, ref value.Value);
    }

    private static byte[] PackRaw<T>(RefVisitor<T> visitor, T value = default!)
    {
        using var memory = new MemoryStream();
        var visitier = new RawBitPackVisitier(memory);
        visitor(visitier, ref value);
        return memory.ToArray();
    }

    private static byte[] PackSevenBit<T>(RefVisitor<T> visitor, T value = default!)
    {
        using var memory = new MemoryStream();
        var visitier = new SevenBitPackVisitier(memory);
        visitor(visitier, ref value);
        return memory.ToArray();
    }

    private static void UnpackRaw<T>(byte[] data, RefVisitor<T> visitor, ref T value)
    {
        var visitier = new RawBitUnPackVisitier(data);
        visitor(visitier, ref value);
    }

    private static void UnpackSevenBit<T>(byte[] data, RefVisitor<T> visitor, ref T value)
    {
        var visitier = new SevenBitUnPackVisitier(data);
        visitor(visitier, ref value);
    }

    private static void AssertHex(string name, byte[] actual, string expected)
    {
        var actualHex = Convert.ToHexString(actual).ToLowerInvariant();
        Assert(actualHex == expected, $"{name} golden bytes changed. Expected {expected}, got {actualHex}.");
    }

    private static void ExpectCode(DataVisitErrorCode expected, Action action)
    {
        try
        {
            action();
        }
        catch (DataVisitException error)
        {
            Assert(error.Code == expected, $"Expected {expected}, got {error.Code}.");
            return;
        }
        throw new InvalidOperationException($"Expected DataVisitException with code {expected}.");
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }

    private delegate void RefVisitor<T>(IVisitier visitier, ref T value);

    private sealed class SampleEvent
    {
        public int Amount;
        public string Label = string.Empty;
    }

    private sealed class TransactionEvent
    {
        public int Value;
    }

    private struct RawNumbers
    {
        public short Short;
        public int Int;
        public long Long;
        public float Float;
        public double Double;
    }

    private struct SampleStruct : IEquatable<SampleStruct>
    {
        public int Count;
        public SampleMode Mode;
        public string Name;

        public bool Equals(SampleStruct other) => Count == other.Count && Mode == other.Mode && Name == other.Name;
        public override bool Equals(object obj) => obj is SampleStruct other && Equals(other);
        public override int GetHashCode() => HashCode.Combine(Count, Mode, Name);
    }

    private enum SampleMode
    {
        Slow = 1,
        Fast = 2,
    }
}
