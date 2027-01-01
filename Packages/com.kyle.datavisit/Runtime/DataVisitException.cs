using System;

namespace DataVisit
{
    public enum DataVisitErrorCode
    {
        TruncatedPayload,
        InvalidLength,
        PayloadLimitExceeded,
        NumberTooLarge,
        UnknownTypeId,
        UnknownDataType,
        IncompatibleDataType,
        RegistryConflict,
        InvalidEnvelope,
        UnknownCodec,
        UnsupportedFormatVersion,
        SchemaMismatch,
        ChecksumMismatch,
        EndiannessMismatch,
    }

    public sealed class DataVisitException : Exception
    {
        public DataVisitErrorCode Code { get; }

        public DataVisitException(DataVisitErrorCode code, string message)
            : base(message)
        {
            Code = code;
        }

        public DataVisitException(DataVisitErrorCode code, string message, Exception inner)
            : base(message, inner)
        {
            Code = code;
        }
    }

    public static class DataVisitLimits
    {
        public const int MaxPayloadBytes = 16 * 1024 * 1024;
        public const int MaxCollectionCount = 1_000_000;
        public const int MaxStringBytes = 4 * 1024 * 1024;
        public const int MaxRecursionDepth = 128;
        public const int MaxDynamicObjectCount = 100_000;
    }
}
