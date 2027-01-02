using System;
using System.Security.Cryptography;
using System.Text;

namespace DataVisit
{
    public enum DataVisitCodec : byte
    {
        SevenBit = 1,
        RawBit = 2,
    }

    public enum DataVisitEndianness : byte
    {
        Little = 1,
    }

    public sealed class DataVisitPayloadEnvelopeResult
    {
        internal DataVisitPayloadEnvelopeResult(DataVisitCodec codec, byte formatVersion, string schemaHash, byte[] payload)
        {
            Codec = codec;
            FormatVersion = formatVersion;
            SchemaHash = schemaHash;
            Payload = payload;
        }

        public DataVisitCodec Codec { get; }
        public byte FormatVersion { get; }
        public string SchemaHash { get; }
        public byte[] Payload { get; }
    }

    /// <summary>DataVisit 二进制 payload 的版本、schema 和校验包络。</summary>
    public static class DataVisitPayloadEnvelope
    {
        public const int HeaderBytes = 76;
        public const byte SevenBitFormatVersion = 1;
        public const byte RawBitFormatVersion = 1;

        private static readonly byte[] Magic = { (byte)'D', (byte)'V', (byte)'P', (byte)'L' };

        public static byte[] Wrap(DataVisitCodec codec, string? schemaHash, byte[]? payload)
        {
            var formatVersion = GetCurrentFormatVersion(codec);
            return Wrap(codec, formatVersion, schemaHash, payload);
        }

        public static byte[] Wrap(DataVisitCodec codec, byte formatVersion, string? schemaHash, byte[]? payload)
        {
            if (payload is null)
                throw new DataVisitException(DataVisitErrorCode.InvalidEnvelope, "DataVisit payload cannot be null.");
            ValidateCodec(codec);
            ValidateFormatVersion(codec, formatVersion);
            var schema = ParseSchemaHash(schemaHash);
            if (payload.Length > DataVisitLimits.MaxPayloadBytes)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit payload exceeds MaxPayloadBytes.");
            var checksum = Hash(payload);
            var result = new byte[HeaderBytes + payload.Length];
            Buffer.BlockCopy(Magic, 0, result, 0, Magic.Length);
            result[4] = (byte)codec;
            result[5] = formatVersion;
            result[6] = (byte)DataVisitEndianness.Little;
            result[7] = 0;
            WriteUInt32(result, 8, checked((uint)payload.Length));
            Buffer.BlockCopy(schema, 0, result, 12, schema.Length);
            Buffer.BlockCopy(checksum, 0, result, 44, checksum.Length);
            Buffer.BlockCopy(payload, 0, result, HeaderBytes, payload.Length);
            return result;
        }

        public static byte[] Unwrap(byte[]? envelope, string? expectedSchemaHash = null, DataVisitCodec? expectedCodec = null)
        {
            return Read(envelope, expectedSchemaHash, expectedCodec).Payload;
        }

        public static DataVisitPayloadEnvelopeResult Read(byte[]? envelope, string? expectedSchemaHash = null, DataVisitCodec? expectedCodec = null)
        {
            if (envelope is null || envelope.Length < HeaderBytes)
                throw new DataVisitException(DataVisitErrorCode.InvalidEnvelope, "DataVisit envelope is truncated.");
            for (var index = 0; index < Magic.Length; index++)
                if (envelope[index] != Magic[index])
                    throw new DataVisitException(DataVisitErrorCode.InvalidEnvelope, "DataVisit envelope magic is invalid.");
            var codec = (DataVisitCodec)envelope[4];
            ValidateCodec(codec);
            if (expectedCodec.HasValue && codec != expectedCodec.Value)
                throw new DataVisitException(DataVisitErrorCode.UnknownCodec, "DataVisit envelope codec does not match the expected codec.");
            var formatVersion = envelope[5];
            ValidateFormatVersion(codec, formatVersion);
            if (envelope[6] != (byte)DataVisitEndianness.Little || envelope[7] != 0)
                throw new DataVisitException(DataVisitErrorCode.EndiannessMismatch, "DataVisit envelope endianness or reserved byte is invalid.");
            var payloadLength = ReadUInt32(envelope, 8);
            if (payloadLength > DataVisitLimits.MaxPayloadBytes)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit envelope payload exceeds MaxPayloadBytes.");
            if (payloadLength != (uint)(envelope.Length - HeaderBytes))
                throw new DataVisitException(DataVisitErrorCode.InvalidEnvelope, "DataVisit envelope payloadLength does not match the buffer length.");
            var schemaHash = "sha256:" + Hex(envelope, 12, 32);
            if (expectedSchemaHash is not null && !string.Equals(schemaHash, expectedSchemaHash, StringComparison.OrdinalIgnoreCase))
                throw new DataVisitException(DataVisitErrorCode.SchemaMismatch, "DataVisit envelope schema hash does not match the expected schema.");
            var payload = new byte[checked((int)payloadLength)];
            Buffer.BlockCopy(envelope, HeaderBytes, payload, 0, payload.Length);
            var checksum = Hash(payload);
            for (var index = 0; index < checksum.Length; index++)
                if (envelope[44 + index] != checksum[index])
                    throw new DataVisitException(DataVisitErrorCode.ChecksumMismatch, "DataVisit envelope checksum is invalid.");
            return new DataVisitPayloadEnvelopeResult(codec, formatVersion, schemaHash, payload);
        }

        private static byte GetCurrentFormatVersion(DataVisitCodec codec) => codec switch
        {
            DataVisitCodec.SevenBit => SevenBitFormatVersion,
            DataVisitCodec.RawBit => RawBitFormatVersion,
            _ => throw new DataVisitException(DataVisitErrorCode.UnknownCodec, "DataVisit codec is not supported."),
        };

        private static void ValidateCodec(DataVisitCodec codec)
        {
            if (codec is not (DataVisitCodec.SevenBit or DataVisitCodec.RawBit))
                throw new DataVisitException(DataVisitErrorCode.UnknownCodec, "DataVisit codec is not supported.");
        }

        private static void ValidateFormatVersion(DataVisitCodec codec, byte version)
        {
            if (version != GetCurrentFormatVersion(codec))
                throw new DataVisitException(DataVisitErrorCode.UnsupportedFormatVersion, "DataVisit formatVersion is not supported for this codec.");
        }

        private static byte[] ParseSchemaHash(string? schemaHash)
        {
            if (string.IsNullOrWhiteSpace(schemaHash) || !schemaHash.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase) || schemaHash.Length != 71)
                throw new DataVisitException(DataVisitErrorCode.SchemaMismatch, "DataVisit schema hash must be sha256: followed by 64 hexadecimal characters.");
            var result = new byte[32];
            for (var index = 0; index < result.Length; index++)
            {
                var high = HexValue(schemaHash[7 + index * 2]);
                var low = HexValue(schemaHash[8 + index * 2]);
                if (high < 0 || low < 0)
                    throw new DataVisitException(DataVisitErrorCode.SchemaMismatch, "DataVisit schema hash contains invalid hexadecimal characters.");
                result[index] = (byte)((high << 4) | low);
            }
            return result;
        }

        private static byte[] Hash(byte[] value)
        {
            using (var sha = SHA256.Create())
                return sha.ComputeHash(value);
        }

        private static void WriteUInt32(byte[] buffer, int offset, uint value)
        {
            buffer[offset] = (byte)value;
            buffer[offset + 1] = (byte)(value >> 8);
            buffer[offset + 2] = (byte)(value >> 16);
            buffer[offset + 3] = (byte)(value >> 24);
        }

        private static uint ReadUInt32(byte[] buffer, int offset) =>
            (uint)(buffer[offset] | buffer[offset + 1] << 8 | buffer[offset + 2] << 16 | buffer[offset + 3] << 24);

        private static string Hex(byte[] bytes, int offset, int count)
        {
            var builder = new StringBuilder(count * 2);
            for (var index = 0; index < count; index++)
                builder.Append(bytes[offset + index].ToString("x2", System.Globalization.CultureInfo.InvariantCulture));
            return builder.ToString();
        }

        private static int HexValue(char value) => value is >= '0' and <= '9' ? value - '0' : value is >= 'a' and <= 'f' ? value - 'a' + 10 : value is >= 'A' and <= 'F' ? value - 'A' + 10 : -1;
    }
}
