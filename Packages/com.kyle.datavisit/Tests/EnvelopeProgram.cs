using System;
using DataVisit;

const string Schema = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
var payload = new byte[] { 1, 2, 3, 4 };
var seven = DataVisitPayloadEnvelope.Wrap(DataVisitCodec.SevenBit, Schema, payload);
var result = DataVisitPayloadEnvelope.Read(seven, Schema, DataVisitCodec.SevenBit);
Assert(result.FormatVersion == DataVisitPayloadEnvelope.SevenBitFormatVersion, "SevenBit version");
Assert(result.Payload.AsSpan().SequenceEqual(payload), "SevenBit payload");

var raw = DataVisitPayloadEnvelope.Wrap(DataVisitCodec.RawBit, Schema, payload);
Assert(DataVisitPayloadEnvelope.Unwrap(raw, Schema, DataVisitCodec.RawBit).AsSpan().SequenceEqual(payload), "RawBit payload");

var checksum = (byte[])seven.Clone();
checksum[^1] ^= 0xff;
Expect(DataVisitErrorCode.ChecksumMismatch, () => DataVisitPayloadEnvelope.Read(checksum));
Expect(DataVisitErrorCode.SchemaMismatch, () => DataVisitPayloadEnvelope.Read(seven, "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"));
var unknownCodec = (byte[])seven.Clone();
unknownCodec[4] = 99;
Expect(DataVisitErrorCode.UnknownCodec, () => DataVisitPayloadEnvelope.Read(unknownCodec));
var badVersion = (byte[])seven.Clone();
badVersion[5] = 99;
Expect(DataVisitErrorCode.UnsupportedFormatVersion, () => DataVisitPayloadEnvelope.Read(badVersion));
Expect(DataVisitErrorCode.InvalidEnvelope, () => DataVisitPayloadEnvelope.Read(new byte[DataVisitPayloadEnvelope.HeaderBytes - 1]));
var tooLarge = new byte[DataVisitPayloadEnvelope.HeaderBytes];
tooLarge[0] = (byte)'D'; tooLarge[1] = (byte)'V'; tooLarge[2] = (byte)'P'; tooLarge[3] = (byte)'L';
tooLarge[4] = (byte)DataVisitCodec.SevenBit; tooLarge[5] = DataVisitPayloadEnvelope.SevenBitFormatVersion; tooLarge[6] = 1;
var max = (uint)DataVisitLimits.MaxPayloadBytes + 1;
tooLarge[8] = (byte)max; tooLarge[9] = (byte)(max >> 8); tooLarge[10] = (byte)(max >> 16); tooLarge[11] = (byte)(max >> 24);
Expect(DataVisitErrorCode.PayloadLimitExceeded, () => DataVisitPayloadEnvelope.Read(tooLarge));
Console.WriteLine("DataVisit DV-07 envelope tests passed.");

static void Expect(DataVisitErrorCode code, Action action)
{
    try { action(); }
    catch (DataVisitException error)
    {
        Assert(error.Code == code, $"Expected {code}, got {error.Code}.");
        return;
    }
    throw new InvalidOperationException($"Expected {code}.");
}

static void Assert(bool condition, string message)
{
    if (!condition) throw new InvalidOperationException(message);
}
