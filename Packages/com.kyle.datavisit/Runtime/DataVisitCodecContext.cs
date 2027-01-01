using System;

namespace DataVisit
{
    /// <summary>在一次 DataVisit 编解码操作中共享资源预算和递归状态。</summary>
    internal sealed class DataVisitCodecContext
    {
        public int PayloadBytes { get; private set; }
        public int CollectionCount { get; private set; }
        public int StringBytes { get; private set; }
        public int RecursionDepth { get; private set; }
        public int DynamicObjectCount { get; private set; }

        public DataVisitCodecContext(int payloadBytes = 0)
        {
            if (payloadBytes < 0 || payloadBytes > DataVisitLimits.MaxPayloadBytes)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit payload exceeds MaxPayloadBytes.");
            PayloadBytes = payloadBytes;
        }

        public void AddPayloadBytes(int count)
        {
            if (count < 0 || PayloadBytes > DataVisitLimits.MaxPayloadBytes - count)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit payload exceeds MaxPayloadBytes.");
            PayloadBytes += count;
        }

        public void ResetPayloadBytes(int count)
        {
            if (count < 0 || count > DataVisitLimits.MaxPayloadBytes)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit payload exceeds MaxPayloadBytes.");
            PayloadBytes = count;
        }

        public void AddStringBytes(int count)
        {
            if (count < 0 || StringBytes > DataVisitLimits.MaxStringBytes - count)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit strings exceed MaxStringBytes.");
            StringBytes += count;
        }

        public IDisposable EnterStructure(string kind)
        {
            if (RecursionDepth >= DataVisitLimits.MaxRecursionDepth)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, $"DataVisit {kind} recursion exceeds MaxRecursionDepth.");
            RecursionDepth++;
            return new Scope(() => RecursionDepth--);
        }

        public IDisposable EnterContainer(int count, string kind)
        {
            if (count < 0 || count > DataVisitLimits.MaxCollectionCount)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, $"DataVisit {kind} count exceeds MaxCollectionCount.");
            if (CollectionCount > DataVisitLimits.MaxCollectionCount - count)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit collection budget exceeds MaxCollectionCount.");
            CollectionCount += count;
            return new Scope(() => CollectionCount -= count);
        }

        public void EnterDynamicObject()
        {
            if (DynamicObjectCount >= DataVisitLimits.MaxDynamicObjectCount)
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded, "DataVisit dynamic object count exceeds MaxDynamicObjectCount.");
            DynamicObjectCount++;
        }

        private sealed class Scope : IDisposable
        {
            private Action? _dispose;

            public Scope(Action dispose) => _dispose = dispose;

            public void Dispose()
            {
                var dispose = _dispose;
                _dispose = null;
                dispose?.Invoke();
            }
        }
    }
}
