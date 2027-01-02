using System;
using System.Buffers;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace DataVisit
{
    public class SevenBitPackVisitier : SevenBitBase, IVisitier
    {
        private const int StackallocByteLimit = 256;
        private readonly MemoryStream _memory;
        private readonly DataVisitCodecContext _context = new DataVisitCodecContext();
        private unsafe void Write(byte* bytes, int size)
        {
            _context.AddPayloadBytes(size);
            _memory.Write(new ReadOnlySpan<byte>(bytes, size));
        }

        private unsafe void Write(byte[] value)
        {
            if (value.Length == 0)
                return;
            fixed (byte* bytes = value)
                Write(bytes, value.Length);
        }

        private unsafe void Write(bool[] v)
        {
            if (v.Length == 0)
                return;

            if (v.Length <= StackallocByteLimit)
            {
                byte* bytes = stackalloc byte[v.Length];
                for (int i = 0; i < v.Length; i++)
                {
                    bytes[i] = v[i] ? (byte)1 : (byte)0;
                }
                Write(bytes, v.Length);
                return;
            }

            var rented = ArrayPool<byte>.Shared.Rent(v.Length);
            try
            {
                for (int i = 0; i < v.Length; i++)
                {
                    rented[i] = v[i] ? (byte)1 : (byte)0;
                }
                fixed (byte* bytes = rented)
                {
                    Write(bytes, v.Length);
                }
            }
            finally
            {
                ArrayPool<byte>.Shared.Return(rented);
            }
        }

        private unsafe void PackStringBytes(string value)
        {
            int byteCount = Encoding.UTF8.GetByteCount(value);
            _context.AddStringBytes(byteCount);
            PackNumber((uint)byteCount);
            if (byteCount == 0)
                return;

            if (byteCount <= StackallocByteLimit)
            {
                byte* bytes = stackalloc byte[byteCount];
                fixed (char* chars = value)
                {
                    int written = Encoding.UTF8.GetBytes(chars, value.Length, bytes, byteCount);
                    Write(bytes, written);
                }
                return;
            }

            var rented = ArrayPool<byte>.Shared.Rent(byteCount);
            try
            {
                int written = Encoding.UTF8.GetBytes(value, 0, value.Length, rented, 0);
                fixed (byte* bytes = rented)
                {
                    Write(bytes, written);
                }
            }
            finally
            {
                ArrayPool<byte>.Shared.Return(rented);
            }
        }

        private unsafe void PackHeader(uint tag, SevenBitDataType type)
        {
            byte header = (byte)((byte)type << 4);
            var array = stackalloc byte[1];
            if(tag < 15)
            {
                header |= (byte)tag;
                array[0] = header;
                Write(array, 1);
            }
            else
            {
                header |= 0xf;
                array[0] = header;
                Write(array, 1);
                PackNumber(tag);
            }
        }
        private unsafe void PackNumber(uint val)
        {
            byte* bytes = stackalloc byte[5];
            int n = 0;
            while (val > 0x7f)
            {
                bytes[n++] = (byte)(((byte)(val) & 0x7f) | 0x80);
                val >>= 7;
            }
            bytes[n++] = (byte)val;
            Write(bytes, n);
        }
        private unsafe void PackNumber(ulong val)
        {
            byte* bytes = stackalloc byte[10];
            int n = 0;
            while (val > 0x7f)
            {
                bytes[n++] = (byte)(((byte)(val) & 0x7f) | 0x80);
                val >>= 7;
            }
            bytes[n++] = (byte)val;
            Write(bytes, n);
        }

        private unsafe void PackNumber(float val)
        {
            uint v = *(uint*)&val;
            PackNumber(v);
        }

        private unsafe void PackNumber(double val)
        {
            ulong v = *(ulong*)&val;
            PackNumber(v);
        }

        private void PackInt(uint tag, int v)
        {
            if (v >= 0)
            {
                PackHeader(tag, SevenBitDataType.Positive);
                PackNumber((uint)v);
            }
            else
            {
                PackHeader(tag, SevenBitDataType.Negative);
                PackNumber((uint)(-v));
            }
        }

        private void PackUInt(uint tag, uint v)
        {
            PackHeader(tag, SevenBitDataType.Positive);
            PackNumber(v);
        }

        public MemoryStream Memory => _memory;

        public SevenBitPackVisitier(MemoryStream memory)
        {
            _memory = memory ?? new MemoryStream();
        }

        public void Visit(uint tag, string name, uint flag, ref bool value)
        {
            if (!value && !IsRequired(flag))
                return;
            PackHeader(tag, SevenBitDataType.Positive);
            PackNumber(1);
        }

        public void Visit(uint tag, string name, uint flag, ref bool[]? value)
        {
            if (value == null)
            {
                if(IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.String);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "bool array");
            PackHeader(tag, SevenBitDataType.String);
            PackNumber((uint)value.Length);
            Write(value);
        }

        public void Visit(uint tag, string name, uint flag, ref byte value)
        {
            if(value == 0 && !IsRequired(flag))
                return;
            PackHeader(tag, SevenBitDataType.Positive);
            PackNumber(value);
        }

        public void Visit(uint tag, string name, uint flag, ref byte[]? value)
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.String);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "byte array");
            PackHeader(tag, SevenBitDataType.String);
            PackNumber((uint)value.Length);
            unsafe
            {
                fixed (byte* bytes = value)
                {
                    Write(bytes, value.Length);
                }
            }
        }

        public void Visit(uint tag, string name, uint flag, ref sbyte value)
        {
            if(value == 0 && !IsRequired(flag))
                return;
            PackInt(tag, value);
        }

        public void Visit(uint tag, string name, uint flag, ref sbyte[]? value)
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.String);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "sbyte array");
            PackHeader(tag, SevenBitDataType.String);
            PackNumber((uint)value.Length);
            unsafe
            {
                fixed (sbyte* bytes = value)
                {
                    Write((byte*)bytes, value.Length);
                }
            }
        }

        public void Visit(uint tag, string name, uint flag, ref short value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackInt(tag, value);
        }

        public void Visit(uint tag, string name, uint flag, ref ushort value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackUInt(tag, value);
        }

        public void Visit(uint tag, string name, uint flag, ref int value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackInt(tag, value);
        }

        public void Visit(uint tag, string name, uint flag, ref uint value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackUInt(tag, value);
        }

        public void Visit(uint tag, string name, uint flag, ref long value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackLong(tag, value);
        }

        private void PackLong(uint tag, long value)
        {
            if (value >= 0)
            {
                PackHeader(tag, SevenBitDataType.Positive);
                PackNumber((ulong)value);
            }
            else
            {
                PackHeader(tag, SevenBitDataType.Negative);
                PackNumber(unchecked((ulong)(-(value + 1)) + 1UL));
            }
        }

        public void Visit(uint tag, string name, uint flag, ref ulong value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackHeader(tag, SevenBitDataType.Positive);
            PackNumber(value);
        }

        public void Visit(uint tag, string name, uint flag, ref float value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackHeader(tag, SevenBitDataType.Float);
            PackNumber(value);
        }

        public void Visit(uint tag, string name, uint flag, ref double value)
        {
            if (value == 0 && !IsRequired(flag))
                return;
            PackHeader(tag, SevenBitDataType.Double);
            PackNumber(value);
        }

        public void Visit(uint tag, string name, uint flag, ref string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.String);
                    PackNumber(0);
                }
                return;
            }
            PackHeader(tag, SevenBitDataType.String);
            PackStringBytes(value);
        }

        public void VisitEnum<T>(uint tag, string name, uint flag, ref T value) where T : Enum
        {
            var underlyingType = Enum.GetUnderlyingType(typeof(T));
            if (underlyingType == typeof(ulong))
            {
                ulong unsignedValue = Convert.ToUInt64(value);
                if (unsignedValue == 0 && !IsRequired(flag))
                    return;
                PackHeader(tag, SevenBitDataType.Positive);
                PackNumber(unsignedValue);
                return;
            }

            long signedValue = Convert.ToInt64(value);
            if (signedValue == 0 && !IsRequired(flag))
                return;
            PackLong(tag, signedValue);
        }

        public void VisitStruct<T>(uint tag, string name, uint flag, ref T value) where T : struct
        {
            using var recursionScope = _context.EnterStructure("struct");
            var posBefore = _memory.Position;
            PackHeader(tag, SevenBitDataType.StructBegin);
            var posAfterHeader = _memory.Position;
            TypeVisitT<T>.Visit(this, 0, "", flag & UnRequiredFlag, ref value);
            if (!IsRequired(flag) && _memory.Position == posAfterHeader)
            {
                //没有内容，回退
                _memory.Position = posBefore;
                _memory.SetLength(posBefore);
                _context.ResetPayloadBytes(checked((int)posBefore));
                return;
            }
            PackHeader(0, SevenBitDataType.StructEnd);
        }

        public void VisitClass<T>(uint tag, string name, uint flag, ref T? value) where T : class, new()
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.StructBegin);
                    PackHeader(0, SevenBitDataType.StructEnd);
                }
                return;
            }
            var posBefore = _memory.Position;
            using var recursionScope = _context.EnterStructure("class");
            PackHeader(tag, SevenBitDataType.StructBegin);
            var posAfterHeader = _memory.Position;
            TypeVisitT<T>.Visit(this, 0, "", flag & UnRequiredFlag, ref value);
            if (!IsRequired(flag) && _memory.Position == posAfterHeader)
            {
                //没有内容，回退
                _memory.Position = posBefore;
                _memory.SetLength(posBefore);
                _context.ResetPayloadBytes(checked((int)posBefore));
                return;
            }
            PackHeader(0, SevenBitDataType.StructEnd);
        }
        public void VisitDynamicClass<T>(uint tag, string name, uint flag, ref T? value) where T : class, new()
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.StructBegin);
                    PackHeader(0, SevenBitDataType.StructEnd);
                }
                return;
            }
            using var recursionScope = _context.EnterStructure("dynamic");
            _context.EnterDynamicObject();
            int id = TypeVisit.GetTypeId(value);
            var visitier = TypeVisit.GetVisit(id);
            if(id == -1 || visitier.Visit == null)
            {
                throw new Exception($"Dynamic type value is null for tag = {tag}, name = {name}.");
            }
            var posBefore = _memory.Position;
            PackHeader(tag, SevenBitDataType.DynamicBegin);//写入动态类型开始
            var posAfterHeader = _memory.Position;

            Visit(0, string.Empty, flag | RequiredFlag, ref id);//写入类型id
            PackHeader(1, SevenBitDataType.StructBegin);//写入实际类型
            object obj = value;
            visitier.Visit(this, 0, "", flag & UnRequiredFlag, ref obj);
            if (!IsRequired(flag) && _memory.Position == posAfterHeader)
            {
                //没有内容，回退
                _memory.Position = posBefore;
                _memory.SetLength(posBefore);
                _context.ResetPayloadBytes(checked((int)posBefore));
                return;
            }
            PackHeader(0, SevenBitDataType.StructEnd);//写入实际类型结束

            PackHeader(0, SevenBitDataType.StructEnd);//写入动态类型结束
        }
        public void VisitArray<T>(uint tag, string name, uint flag, ref T[]? value)
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "array");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Length);
            for (int i = 0; i < value.Length; i++)
            {
                if (TypeVisitT<T>.IsCustomStruct)
                    PackHeader(0, SevenBitDataType.StructBegin);
                TypeVisitT<T>.Visit(this, 0, "", flag | RequiredFlag, ref value[i]);
                if (TypeVisitT<T>.IsCustomStruct)
                    PackHeader(0, SevenBitDataType.StructEnd);
            }
        }

        public void VisitDynamicArray<T>(uint tag, string name, uint flag, ref T?[]? value) where T : class, new()
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Length, "dynamic array");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Length);
            for (int i = 0; i < value.Length; i++)
            {
                if (value[i] == null)
                    PackHeader(0, SevenBitDataType.StructEnd);
                else
                    VisitDynamicClass(0, "", flag | RequiredFlag, ref value[i]);
            }
        }

        public void VisitDictionary<TKey, TValue>(uint tag, string name, uint flag, ref Dictionary<TKey, TValue>? value) where TKey : notnull
        {
            if(value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Count, "dictionary");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Count);
            var entries = new List<(byte[] Bytes, TKey Key, TValue Value)>(value.Count);
            foreach (var kv in value)
            {
                var key = kv.Key;
                var val = kv.Value;
                using var entryMemory = new MemoryStream();
                var entryPacker = new SevenBitPackVisitier(entryMemory);
                entryPacker.PackHeader(0, SevenBitDataType.StructBegin);
                TypeVisitT<TKey>.Visit(entryPacker, 0, "", flag & UnRequiredFlag, ref key);
                if (TypeVisitT<TValue>.IsCustomStruct)
                    entryPacker.PackHeader(1, SevenBitDataType.StructBegin);
                TypeVisitT<TValue>.Visit(entryPacker, 1, "", flag & UnRequiredFlag, ref val);
                if (TypeVisitT<TValue>.IsCustomStruct)
                    entryPacker.PackHeader(0, SevenBitDataType.StructEnd);
                entryPacker.PackHeader(0, SevenBitDataType.StructEnd);
                entries.Add((entryMemory.ToArray(), kv.Key, kv.Value));
            }
            entries.Sort((left, right) => DataVisitDeterministicOrdering.Compare(left.Bytes, right.Bytes));
            foreach (var entry in entries)
                Write(entry.Bytes);
        }

        public void VisitDynamicDictionary<TKey, TValue>(uint tag, string name, uint flag, ref Dictionary<TKey, TValue>? value) where TKey : notnull where TValue : class, new()
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Count, "dynamic dictionary");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Count);
            var entries = new List<(byte[] Bytes, TKey Key, TValue Value)>(value.Count);
            foreach (var kv in value)
            {
                var key = kv.Key;
                var val = kv.Value;
                using var entryMemory = new MemoryStream();
                var entryPacker = new SevenBitPackVisitier(entryMemory);
                entryPacker.PackHeader(0, SevenBitDataType.StructBegin);
                TypeVisitT<TKey>.Visit(entryPacker, 0, "", flag & UnRequiredFlag, ref key);
                entryPacker.VisitDynamicClass(1, "", flag & UnRequiredFlag, ref val);
                entryPacker.PackHeader(0, SevenBitDataType.StructEnd);
                entries.Add((entryMemory.ToArray(), kv.Key, kv.Value));
            }
            entries.Sort((left, right) => DataVisitDeterministicOrdering.Compare(left.Bytes, right.Bytes));
            foreach (var entry in entries)
                Write(entry.Bytes);
        }

        public void VisitHashSet<T>(uint tag, string name, uint flag, ref HashSet<T>? value)
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Count, "hash set");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Count);
            var entries = new List<(byte[] Bytes, T Item)>(value.Count);
            foreach (var item in value)
            {
                var itemCopy = item;
                using var entryMemory = new MemoryStream();
                var entryPacker = new SevenBitPackVisitier(entryMemory);
                if (TypeVisitT<T>.IsCustomStruct)
                    entryPacker.PackHeader(0, SevenBitDataType.StructBegin);
                TypeVisitT<T>.Visit(entryPacker, 0, "", flag | RequiredFlag, ref itemCopy);
                if (TypeVisitT<T>.IsCustomStruct)
                    entryPacker.PackHeader(0, SevenBitDataType.StructEnd);
                entries.Add((entryMemory.ToArray(), item));
            }
            entries.Sort((left, right) => DataVisitDeterministicOrdering.Compare(left.Bytes, right.Bytes));
            foreach (var entry in entries)
                Write(entry.Bytes);
        }
        public void VisitList<T>(uint tag, string name, uint flag, ref List<T>? value)
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Count, "list");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Count);
            for (int i = 0; i < value.Count; i++)
            {
                var item = value[i];
                if (TypeVisitT<T>.IsCustomStruct)
                    PackHeader(0, SevenBitDataType.StructBegin);
                TypeVisitT<T>.Visit(this, 0, "", flag | RequiredFlag, ref item);
                if (TypeVisitT<T>.IsCustomStruct)
                    PackHeader(0, SevenBitDataType.StructEnd);
            }
        }
        public void VisitDynamicList<T>(uint tag, string name, uint flag, ref List<T>? value) where T : class, new()
        {
            if (value == null)
            {
                if (IsRequired(flag))
                {
                    PackHeader(tag, SevenBitDataType.Vector);
                    PackNumber(0);
                }
                return;
            }
            using var collectionScope = _context.EnterContainer(value.Count, "dynamic list");
            PackHeader(tag, SevenBitDataType.Vector);
            PackNumber((uint)value.Count);
            for (int i = 0; i < value.Count; i++)
            {
                var item = value[i];
                VisitDynamicClass(0, "", flag|RequiredFlag, ref item);
            }
        }
    }
}
