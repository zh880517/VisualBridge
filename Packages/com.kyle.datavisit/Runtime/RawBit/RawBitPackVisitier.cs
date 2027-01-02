using System;
using System.Buffers;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace DataVisit
{
    public class RawBitPackVisitier : IVisitier
    {
        private const int StackallocByteLimit = 256;
        private readonly MemoryStream _memory;
        private readonly DataVisitCodecContext _context = new DataVisitCodecContext();

        public RawBitPackVisitier(MemoryStream memory)
        {
            _memory = memory ?? new MemoryStream();
        }

        public MemoryStream Memory => _memory;

        private void WriteByte(byte value)
        {
            _context.AddPayloadBytes(1);
            _memory.WriteByte(value);
        }

        private void WriteBytes(byte[] value)
        {
            _context.AddPayloadBytes(value.Length);
            _memory.Write(value, 0, value.Length);
        }

        private void WriteBytes(byte[] value, int offset, int count)
        {
            _context.AddPayloadBytes(count);
            _memory.Write(value, offset, count);
        }

        private unsafe void WriteRaw(void* bytes, int size)
        {
            _context.AddPayloadBytes(size);
            _memory.Write(new ReadOnlySpan<byte>(bytes, size));
        }

        private void WriteInt16(short value)
        {
            Span<byte> bytes = stackalloc byte[2];
            bytes[0] = (byte)value;
            bytes[1] = (byte)(value >> 8);
            WriteBytes(bytes);
        }

        private void WriteUInt16(ushort value)
        {
            Span<byte> bytes = stackalloc byte[2];
            bytes[0] = (byte)value;
            bytes[1] = (byte)(value >> 8);
            WriteBytes(bytes);
        }

        private void WriteInt32(int value) => WriteUInt32(unchecked((uint)value));

        private void WriteUInt32(uint value)
        {
            Span<byte> bytes = stackalloc byte[4];
            bytes[0] = (byte)value;
            bytes[1] = (byte)(value >> 8);
            bytes[2] = (byte)(value >> 16);
            bytes[3] = (byte)(value >> 24);
            WriteBytes(bytes);
        }

        private void WriteInt64(long value) => WriteUInt64(unchecked((ulong)value));

        private void WriteUInt64(ulong value)
        {
            Span<byte> bytes = stackalloc byte[8];
            for (var index = 0; index < bytes.Length; index++)
                bytes[index] = (byte)(value >> (index * 8));
            WriteBytes(bytes);
        }

        private void WriteSingle(float value) => WriteInt32(BitConverter.SingleToInt32Bits(value));

        private void WriteDouble(double value) => WriteInt64(BitConverter.DoubleToInt64Bits(value));

        private void WriteBytes(ReadOnlySpan<byte> value)
        {
            _context.AddPayloadBytes(value.Length);
            _memory.Write(value);
        }

        private unsafe void WriteString(string? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }

            int byteCount = Encoding.UTF8.GetByteCount(value);
            _context.AddStringBytes(byteCount);
            WriteInt32(byteCount);
            if (byteCount == 0)
                return;

            if (byteCount <= StackallocByteLimit)
            {
                byte* bytes = stackalloc byte[byteCount];
                fixed (char* chars = value)
                {
                    int written = Encoding.UTF8.GetBytes(chars, value.Length, bytes, byteCount);
                    WriteRaw(bytes, written);
                }
                return;
            }

            var rented = ArrayPool<byte>.Shared.Rent(byteCount);
            try
            {
                int written = Encoding.UTF8.GetBytes(value, 0, value.Length, rented, 0);
                WriteBytes(rented, 0, written);
            }
            finally
            {
                ArrayPool<byte>.Shared.Return(rented);
            }
        }

        private void WriteBytesWithLength(byte[]? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            if (value.Length == 0)
            {
                WriteInt32(0);
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "byte array");
            WriteInt32(value.Length);
            WriteBytes(value);
        }

        private unsafe void WriteSBytesWithLength(sbyte[]? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            if (value.Length == 0)
            {
                WriteInt32(0);
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "sbyte array");
            WriteInt32(value.Length);
            fixed (sbyte* ptr = value)
            {
                WriteRaw(ptr, value.Length);
            }
        }

        private unsafe void WriteBoolsWithLength(bool[]? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            if (value.Length == 0)
            {
                WriteInt32(0);
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "bool array");
            WriteInt32(value.Length);

            if (value.Length <= StackallocByteLimit)
            {
                byte* bytes = stackalloc byte[value.Length];
                for (int i = 0; i < value.Length; i++)
                {
                    bytes[i] = value[i] ? (byte)1 : (byte)0;
                }
                WriteRaw(bytes, value.Length);
                return;
            }

            var rented = ArrayPool<byte>.Shared.Rent(value.Length);
            try
            {
                for (int i = 0; i < value.Length; i++)
                {
                    rented[i] = value[i] ? (byte)1 : (byte)0;
                }
                WriteBytes(rented, 0, value.Length);
            }
            finally
            {
                ArrayPool<byte>.Shared.Return(rented);
            }
        }

        public void Visit(uint tag, string name, uint flag, ref bool value)
        {
            WriteByte(value ? (byte)1 : (byte)0);
        }

        public void Visit(uint tag, string name, uint flag, ref bool[]? value)
        {
            WriteBoolsWithLength(value);
        }

        public void Visit(uint tag, string name, uint flag, ref byte value)
        {
            WriteByte(value);
        }

        public void Visit(uint tag, string name, uint flag, ref byte[]? value)
        {
            WriteBytesWithLength(value);
        }

        public void Visit(uint tag, string name, uint flag, ref sbyte value)
        {
            WriteByte((byte)value);
        }

        public void Visit(uint tag, string name, uint flag, ref sbyte[]? value)
        {
            WriteSBytesWithLength(value);
        }

        public void Visit(uint tag, string name, uint flag, ref short value)
        {
            WriteInt16(value);
        }

        public void Visit(uint tag, string name, uint flag, ref ushort value)
        {
            WriteUInt16(value);
        }

        public void Visit(uint tag, string name, uint flag, ref int value)
        {
            WriteInt32(value);
        }

        public void Visit(uint tag, string name, uint flag, ref uint value)
        {
            WriteUInt32(value);
        }

        public void Visit(uint tag, string name, uint flag, ref long value)
        {
            WriteInt64(value);
        }

        public void Visit(uint tag, string name, uint flag, ref ulong value)
        {
            WriteUInt64(value);
        }

        public void Visit(uint tag, string name, uint flag, ref float value)
        {
            WriteSingle(value);
        }

        public void Visit(uint tag, string name, uint flag, ref double value)
        {
            WriteDouble(value);
        }

        public void Visit(uint tag, string name, uint flag, ref string? value)
        {
            WriteString(value);
        }

        public void VisitEnum<T>(uint tag, string name, uint flag, ref T value) where T : Enum
        {
            var underlyingType = Enum.GetUnderlyingType(typeof(T));
            if (underlyingType == typeof(uint))
            {
                WriteInt32(unchecked((int)Convert.ToUInt32(value)));
                return;
            }
            if (underlyingType == typeof(ulong))
            {
                ulong raw = Convert.ToUInt64(value);
                if (raw > uint.MaxValue)
                    throw new OverflowException($"RawBit enum {typeof(T).FullName} value {raw} cannot fit in the legacy 32-bit enum format.");
                WriteInt32(unchecked((int)(uint)raw));
                return;
            }
            long signed = Convert.ToInt64(value);
            if (signed < int.MinValue || signed > int.MaxValue)
                throw new OverflowException($"RawBit enum {typeof(T).FullName} value {signed} cannot fit in the legacy 32-bit enum format.");
            WriteInt32((int)signed);
        }

        public void VisitStruct<T>(uint tag, string name, uint flag, ref T value) where T : struct
        {
            using var recursionScope = _context.EnterStructure("struct");
            TypeVisitT<T>.Visit(this, 0, string.Empty, 0, ref value);
        }

        public void VisitClass<T>(uint tag, string name, uint flag, ref T? value) where T : class, new()
        {
            if (value == null)
            {
                WriteByte((byte)RawBitDataType.Null);
                return;
            }
            using var recursionScope = _context.EnterStructure("class");
            WriteByte((byte)RawBitDataType.Static);
            TypeVisitT<T>.Visit(this, 0, string.Empty, 0, ref value);
        }

        public void VisitDynamicClass<T>(uint tag, string name, uint flag, ref T? value) where T : class, new()
        {
            if (value == null)
            {
                WriteByte((byte)RawBitDataType.Null);
                return;
            }
            using var recursionScope = _context.EnterStructure("dynamic");
            _context.EnterDynamicObject();
            WriteByte((byte)RawBitDataType.Dynamic);
            int id = TypeVisit.GetTypeId(value);
            WriteInt32(id);
            var visitier = TypeVisit.GetVisit(id);
            object obj = value;
            visitier.Visit(this, 0, string.Empty, 0, ref obj);
            value = (T)obj;
        }

        public void VisitArray<T>(uint tag, string name, uint flag, ref T[]? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int length = value.Length;
            using var collectionScope = _context.EnterContainer(length, "array");
            WriteInt32(length);
            if (length == 0)
                return;
            for (int i = 0; i < value.Length; i++)
            {
                TypeVisitT<T>.Visit(this, 0, string.Empty, 0, ref value[i]);
            }
        }

        public void VisitDynamicArray<T>(uint tag, string name, uint flag, ref T?[]? value) where T : class, new()
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int length = value.Length;
            using var collectionScope = _context.EnterContainer(length, "dynamic array");
            WriteInt32(length);
            if (length == 0)
                return;
            for (int i = 0; i < value.Length; i++)
            {
                VisitDynamicClass(0, string.Empty, 0, ref value[i]);
            }
        }

        public void VisitList<T>(uint tag, string name, uint flag, ref List<T>? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int count = value.Count;
            using var collectionScope = _context.EnterContainer(count, "list");
            WriteInt32(count);
            if (count == 0)
                return;
            for (int i = 0; i < count; i++)
            {
                var item = value[i];
                TypeVisitT<T>.Visit(this, 0, string.Empty, 0, ref item);
            }
        }

        public void VisitDynamicList<T>(uint tag, string name, uint flag, ref List<T>? value) where T : class, new()
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int count = value.Count;
            using var collectionScope = _context.EnterContainer(count, "dynamic list");
            WriteInt32(count);
            if (count == 0)
                return;
            for (int i = 0; i < count; i++)
            {
                var item = value[i];
                VisitDynamicClass(0, string.Empty, 0, ref item);
            }
        }

        public void VisitDictionary<TKey, TValue>(uint tag, string name, uint flag, ref Dictionary<TKey, TValue>? value) where TKey : notnull
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int count = value.Count;
            using var collectionScope = _context.EnterContainer(count, "dictionary");
            WriteInt32(count);
            if (count == 0)
                return;
            var entries = new List<(byte[] Bytes, TKey Key, TValue Value)>(count);
            foreach (var kv in value)
            {
                var key = kv.Key;
                var val = kv.Value;
                using var entryMemory = new MemoryStream();
                var entryPacker = new RawBitPackVisitier(entryMemory);
                TypeVisitT<TKey>.Visit(entryPacker, 0, string.Empty, 0, ref key);
                TypeVisitT<TValue>.Visit(entryPacker, 1, string.Empty, 0, ref val);
                entries.Add((entryMemory.ToArray(), kv.Key, kv.Value));
            }
            entries.Sort((left, right) => DataVisitDeterministicOrdering.Compare(left.Bytes, right.Bytes));
            foreach (var entry in entries)
                WriteBytes(entry.Bytes);
        }

        public void VisitDynamicDictionary<TKey, TValue>(uint tag, string name, uint flag, ref Dictionary<TKey, TValue>? value)
            where TKey : notnull where TValue : class, new()
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int count = value.Count;
            using var collectionScope = _context.EnterContainer(count, "dynamic dictionary");
            WriteInt32(count);
            if (count == 0)
                return;
            var entries = new List<(byte[] Bytes, TKey Key, TValue Value)>(count);
            foreach (var kv in value)
            {
                var key = kv.Key;
                var val = kv.Value;
                using var entryMemory = new MemoryStream();
                var entryPacker = new RawBitPackVisitier(entryMemory);
                TypeVisitT<TKey>.Visit(entryPacker, 0, string.Empty, 0, ref key);
                entryPacker.VisitDynamicClass(1, string.Empty, 0, ref val);
                entries.Add((entryMemory.ToArray(), kv.Key, kv.Value));
            }
            entries.Sort((left, right) => DataVisitDeterministicOrdering.Compare(left.Bytes, right.Bytes));
            foreach (var entry in entries)
                WriteBytes(entry.Bytes);
        }

        public void VisitHashSet<T>(uint tag, string name, uint flag, ref HashSet<T>? value)
        {
            if (value == null)
            {
                WriteInt32(-1);
                return;
            }
            int count = value.Count;
            using var collectionScope = _context.EnterContainer(count, "hash set");
            WriteInt32(count);
            if (count == 0)
                return;
            var entries = new List<(byte[] Bytes, T Item)>(count);
            foreach (var itemValue in value)
            {
                var item = itemValue;
                using var entryMemory = new MemoryStream();
                var entryPacker = new RawBitPackVisitier(entryMemory);
                TypeVisitT<T>.Visit(entryPacker, 0, string.Empty, 0, ref item);
                entries.Add((entryMemory.ToArray(), itemValue));
            }
            entries.Sort((left, right) => DataVisitDeterministicOrdering.Compare(left.Bytes, right.Bytes));
            foreach (var entry in entries)
                WriteBytes(entry.Bytes);
        }
    }
}
