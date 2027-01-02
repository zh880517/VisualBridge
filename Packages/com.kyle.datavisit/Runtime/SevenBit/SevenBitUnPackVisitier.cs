#nullable disable warnings
// SevenBit 的结构标记和 null 状态由解码流程校验，旧 ref 泛型接口无法完整表达条件可空性。

using System;
using System.Collections.Generic;

namespace DataVisit
{
    public class SevenBitUnPackVisitier : SevenBitBase, IVisitier
    {
        private ArraySegment<byte> _data;
        private int _pos;
        private DataVisitCodecContext _context = new DataVisitCodecContext();

        public SevenBitUnPackVisitier(ArraySegment<byte> data)
        {
            Reset(data);
        }

        public SevenBitUnPackVisitier(byte[] data) : this(new ArraySegment<byte>(data)) { }

        public void Reset(byte[] data)
        {
            Reset(new ArraySegment<byte>(data));
        }

        public void Reset(ArraySegment<byte> data)
        {
            if (data.Array == null || data.Offset < 0 || data.Count < 0 ||
                data.Offset > data.Array.Length - data.Count || data.Count > DataVisitLimits.MaxPayloadBytes)
            {
                throw new DataVisitException(DataVisitErrorCode.PayloadLimitExceeded,
                    "SevenBit payload is invalid or exceeds the configured limit.");
            }
            _data = data;
            _pos = 0;
            _context = new DataVisitCodecContext(data.Count);
        }

        private void EnsureIndex(int index)
        {
            if (index < 0 || index >= _data.Count)
            {
                throw new DataVisitException(DataVisitErrorCode.TruncatedPayload,
                    "SevenBitUnPack reached the end of the payload.");
            }
        }

        private byte PeekByte()
        {
            EnsureIndex(_pos);
            return _data[_pos];
        }
        private byte PeekByte(uint offset)
        {
            var index = _pos + (int)offset;
            EnsureIndex(index);
            return _data[index];
        }
        private byte UnPackByte()
        {
            var val = PeekByte();
            _pos++;
            return val;
        }
        private void Skip(uint n)
        {
            var newPos = _pos + (int)n;
            if (newPos < 0 || newPos > _data.Count)
            {
                throw new DataVisitException(DataVisitErrorCode.TruncatedPayload,
                    "SevenBitUnPack reached the end of the payload.");
            }
            _pos = newPos;
        }
        private void MovePos(int offset)
        {
            var newPos = _pos + offset;
            if (newPos < 0 || newPos >= _data.Count)
            {
                throw new DataVisitException(DataVisitErrorCode.TruncatedPayload,
                    "SevenBitUnPack reached the end of the payload.");
            }
            _pos = newPos;
        }

        private uint PeekNumber(out uint val)
        {
            uint n = 0;
            byte b = PeekByte(n);
            val = (uint)(b & 0x7f);
            while ((b & 0x80) != 0)
            {
                if (n >= 4)
                {
                    throw new DataVisitException(DataVisitErrorCode.NumberTooLarge,
                        "SevenBitUnPack number is too large.");
                }
                n++;
                b = PeekByte(n);
                if (n == 4 && (b & 0x7f) > 0x0f)
                {
                    throw new DataVisitException(DataVisitErrorCode.NumberTooLarge,
                        "SevenBitUnPack uint has non-zero bits beyond 32 bits.");
                }
                uint hi = (uint)(b & 0x7f);
                val |= (uint)(hi << (7 * (int)n));
            }
            return n + 1;
        }
        public uint PeekNumber(out ulong val)
        {
            uint n = 0;
            byte b = PeekByte(n);
            val = (ulong)(b & 0x7f);
            while ((b & 0x80) != 0)
            {
                if (n >= 9)
                {
                    throw new DataVisitException(DataVisitErrorCode.NumberTooLarge,
                        "SevenBitUnPack number is too large.");
                }
                n++;
                b = PeekByte(n);
                if (n == 9 && (b & 0x7f) > 0x01)
                {
                    throw new DataVisitException(DataVisitErrorCode.NumberTooLarge,
                        "SevenBitUnPack ulong has non-zero bits beyond 64 bits.");
                }
                ulong hi = (ulong)(b & 0x7f);
                val |= (ulong)(hi << (7 * (int)n));
            }
            return n + 1;
        }

        private uint PeekHeader(out uint tag, out SevenBitDataType type)
        {
            uint n = 1;
            var val = PeekByte();
            type = (SevenBitDataType)(val >> 4);
            tag = (uint)(val & 0xf); 
            if (tag == 0xf)
            {
                MovePos(1);
                n += PeekNumber(out tag);
                MovePos(-1);
            }
            return n;
        }
        private void UnPackHeader(out uint tag, out SevenBitDataType type)
        {
            var val = UnPackByte();
            type = (SevenBitDataType)(val >> 4);
            tag = (uint)(val & 0xf);
            if (tag == 0xf)
            {
                UnPackNumber(out tag);
            }
        }
        private void UnPackNumber(out uint v)
        {
            uint n = PeekNumber(out v);
            Skip(n);
        }
        private void UnPackNumber(out ulong v)
        {
            uint n = PeekNumber(out v);
            Skip(n);
        }
        public void SkipField()
        {
            UnPackHeader(out uint _, out SevenBitDataType curtype);
            SkipField(curtype);
        }
        public void SkipToStructEnd()
        {
            while (true)
            {
                UnPackHeader(out uint _, out SevenBitDataType curtype);
                if (curtype == SevenBitDataType.StructEnd)
                {
                    break;
                }
                SkipField(curtype);
            }
        }
        private void SkipField(SevenBitDataType type)
        {
            switch (type)
            {
                case SevenBitDataType.Positive:
                case SevenBitDataType.Negative:
                case SevenBitDataType.Float:
                case SevenBitDataType.Double:
                    {
                        UnPackNumber(out ulong val);
                    }
                    break;
                case SevenBitDataType.String:
                    {
                        UnPackNumber(out uint size);
                        EnsureStringLength(size, "string");
                        Skip(size);
                    }
                    break;
                case SevenBitDataType.Vector:
                    {
                        UnPackNumber(out uint size);
                        using var scope = EnterContainer(size, "vector");
                        for (UInt32 i = 0; i < size; ++i)
                        {
                            SkipField();
                        }
                    }
                    break;
                case SevenBitDataType.StructBegin:
                    using (var scope = _context.EnterStructure("struct"))
                        SkipToStructEnd();
                    break;
                case SevenBitDataType.DynamicBegin:
                    using (var scope = _context.EnterStructure("dynamic"))
                    {
                        _context.EnterDynamicObject();
                        SkipField();
                        UnPackHeader(out uint _, out SevenBitDataType dynamicType);
                        if (dynamicType != SevenBitDataType.StructBegin)
                            ThrowIncompatibleType(dynamicType);
                        SkipToStructEnd();
                        UnPackHeader(out uint _, out var dynamicEnd);
                        if (dynamicEnd != SevenBitDataType.StructEnd)
                            ThrowIncompatibleType(dynamicEnd);
                    }
                    break;
                case SevenBitDataType.StructEnd:
                    break;
                default:
                    throw new DataVisitException(DataVisitErrorCode.UnknownDataType,
                        $"SevenBitUnPack unknown type : {type}");
            }
        }

        private void EnsureStringLength(uint size, string kind)
        {
            if (size > DataVisitLimits.MaxStringBytes ||
                size > (uint)(_data.Count - _pos))
            {
                throw new DataVisitException(
                    size > DataVisitLimits.MaxStringBytes
                        ? DataVisitErrorCode.PayloadLimitExceeded
                        : DataVisitErrorCode.TruncatedPayload,
                    $"SevenBit {kind} length {size} is invalid or exceeds the configured limit.");
            }
            _context.AddStringBytes(checked((int)size));
        }

        private void EnsureByteLength(uint size, string kind)
        {
            if (size > DataVisitLimits.MaxCollectionCount || size > (uint)(_data.Count - _pos))
                throw new DataVisitException(
                    size > DataVisitLimits.MaxCollectionCount
                        ? DataVisitErrorCode.PayloadLimitExceeded
                        : DataVisitErrorCode.TruncatedPayload,
                    $"SevenBit {kind} length {size} is invalid or exceeds the configured limit.");
        }

        private IDisposable EnterContainer(uint count, string kind)
        {
            return _context.EnterContainer(checked((int)count), kind);
        }
        private bool SkipToTag(uint tag)
        {
            while(_pos < _data.Count)
            {
                var n = PeekHeader(out uint curtag, out SevenBitDataType type);
                if (type == SevenBitDataType.StructEnd || curtag > tag)
                    break;
                if (curtag == tag)
                    return true;
                Skip(n);
                SkipField(type);
            }
            return false;
        }

        private uint UnPackUInt(uint tag)
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Positive)
                {
                    UnPackNumber(out uint v);
                    return v;
                }
                else if (type == SevenBitDataType.Negative)
                {
                    UnPackNumber(out uint v);
                    return (uint)(-((int)v));
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            return 0;
        }

        private ulong UnPackULong(uint tag)
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Positive)
                {
                    UnPackNumber(out ulong v);
                    return v;
                }
                else if (type == SevenBitDataType.Negative)
                {
                    UnPackNumber(out ulong v);
                    return (ulong)(-((long)v));
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            return 0;
        }

        private static T CreateOrResetValue<T>(T value)
        {
            if (value == null)
            {
                return TypeVisitT<T>.New();
            }

            TypeVisitT<T>.Visit(ResetVisitier.Default, 0, string.Empty, 0, ref value);
            return value;
        }

        public void Visit(uint tag, string name, uint flag, ref bool value)
        {
            var v = UnPackUInt(tag);
            value = v != 0;
        }

        public void Visit(uint tag, string name, uint flag, ref bool[]? value)
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.String)
                {
                    UnPackNumber(out uint size);
                    EnsureByteLength(size, "array");
                    using var collectionScope = EnterContainer(size, "array");
                    if(value == null || value.Length != size)
                    {
                        value = new bool[size];
                    }
                    for (int i = 0; i < size; i++)
                    {
                        value[i] = _data.Array[_data.Offset + _pos + i] != 0;
                    }
                    Skip(size);
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            value = EmptyArray<bool>.Array;
        }

        public void Visit(uint tag, string name, uint flag, ref byte value)
        {
            value = (byte)UnPackUInt(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref byte[]? value)
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.String)
                {
                    UnPackNumber(out uint size);
                    EnsureByteLength(size, "array");
                    using var collectionScope = EnterContainer(size, "array");
                    if (value == null || value.Length != size)
                    {
                        value = new byte[size];
                    }
                    Array.Copy(_data.Array, _data.Offset + _pos, value, 0, size);
                    Skip(size);
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            value = EmptyArray<byte>.Array;
        }

        public void Visit(uint tag, string name, uint flag, ref sbyte value)
        {
            value = (sbyte)UnPackUInt(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref sbyte[]? value)
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.String)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    if (value == null || value.Length != size)
                    {
                        value = new sbyte[size];
                    }
                    for (int i = 0; i < size; i++)
                    {
                        value[i] = (sbyte)_data.Array[_data.Offset + _pos + i];
                    }
                    Skip(size);
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            value = EmptyArray<sbyte>.Array;
        }

        public void Visit(uint tag, string name, uint flag, ref short value)
        {
            value = (short)UnPackUInt(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref ushort value)
        {
            value = (ushort)UnPackUInt(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref int value)
        {
            value = (int)UnPackUInt(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref uint value)
        {
            value = UnPackUInt(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref long value)
        {
            value = (long)UnPackULong(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref ulong value)
        {
            value = UnPackULong(tag);
        }

        public void Visit(uint tag, string name, uint flag, ref float value)
        {
            value = 0;
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if(type == SevenBitDataType.Float)
                {
                    UnPackNumber(out uint v);
                    unsafe
                    {
                        value = *((float*)(&v));
                    }
                }
                else if (type == SevenBitDataType.Double)
                {
                    UnPackNumber(out ulong v);
                    unsafe
                    {
                        double d = *((double*)(&v));
                        value = (float)d;
                    }
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }

        public void Visit(uint tag, string name, uint flag, ref double value)
        {
            value = 0;
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Double)
                {
                    UnPackNumber(out ulong v);
                    unsafe
                    {
                        value = *((double*)(&v));
                    }
                }
                else if (type == SevenBitDataType.Float)
                {
                    UnPackNumber(out uint v);
                    unsafe
                    {
                        float f = *((float*)(&v));
                        value = (double)f;
                    }
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }

        public void Visit(uint tag, string name, uint flag, ref string? value)
        {
            value = string.Empty;
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.String)
                {
                    UnPackNumber(out uint size);
                    EnsureStringLength(size, "string");
                    value = System.Text.Encoding.UTF8.GetString(_data.Array, _data.Offset + _pos, (int)size);
                    Skip(size);
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }

        public void VisitEnum<T>(uint tag, string name, uint flag, ref T value) where T : Enum
        {
            var underlyingType = Enum.GetUnderlyingType(typeof(T));
            object rawValue;
            if (underlyingType == typeof(byte))
                rawValue = (byte)UnPackUInt(tag);
            else if (underlyingType == typeof(sbyte))
                rawValue = (sbyte)UnPackUInt(tag);
            else if (underlyingType == typeof(short))
                rawValue = (short)UnPackUInt(tag);
            else if (underlyingType == typeof(ushort))
                rawValue = (ushort)UnPackUInt(tag);
            else if (underlyingType == typeof(int))
                rawValue = (int)UnPackUInt(tag);
            else if (underlyingType == typeof(uint))
                rawValue = UnPackUInt(tag);
            else if (underlyingType == typeof(long))
                rawValue = (long)UnPackULong(tag);
            else if (underlyingType == typeof(ulong))
                rawValue = UnPackULong(tag);
            else
                throw new NotSupportedException($"Unsupported enum underlying type: {underlyingType}");
            value = (T)Enum.ToObject(typeof(T), rawValue);
        }

        public void VisitStruct<T>(uint tag, string name, uint flag, ref T value) where T : struct
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.StructBegin)
                {
                    using var recursionScope = _context.EnterStructure("struct");
                    TypeVisitT<T>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref value);
                    SkipToStructEnd();
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            //value = default;
        }

        public void VisitClass<T>(uint tag, string name, uint flag, ref T? value) where T : class, new()
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.StructBegin)
                {
                    using var recursionScope = _context.EnterStructure("class");
                    value ??= new T();
                    TypeVisitT<T>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref value);
                    SkipToStructEnd();
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            //暂时不重置，减少不必要的对象创建
            //value = new T();
        }
        public void VisitDynamicClass<T>(uint tag, string name, uint flag, ref T? value) where T : class, new()
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.DynamicBegin)
                {
                    using var recursionScope = _context.EnterStructure("dynamic");
                    _context.EnterDynamicObject();
                    int typeId = 0;
                    Visit(0, string.Empty, flag & (~RequiredFlag), ref typeId);
                    var visititer = TypeVisit.GetVisit(typeId);
                    UnPackHeader(out uint _, out SevenBitDataType structType);
                    if (structType != SevenBitDataType.StructBegin)
                        ThrowIncompatibleType(structType);
                    object obj = value;
                    bool canReuse = false;
                    if (obj != null)
                    {
                        try
                        {
                            canReuse = TypeVisit.GetTypeId(obj) == typeId;
                        }
                        catch
                        {
                            // 旧对象可能来自未注册类型，不能复用。
                            canReuse = false;
                        }
                    }
                    if (!canReuse)
                    {
                        obj = visititer.New();
                    }
                    else
                    {
                        // SevenBit 会跳过默认字段，复用动态对象前先清理旧状态。
                        visititer.Visit(ResetVisitier.Default, 1, string.Empty, flag & UnRequiredFlag, ref obj);
                    }
                    visititer.Visit(this, 1, string.Empty, flag & UnRequiredFlag, ref obj);
                    value = (T)obj;
                    SkipToStructEnd();
                    SkipToStructEnd();
                    return;
                }
                else if(type == SevenBitDataType.StructBegin)
                {
                    value = null;
                    SkipToStructEnd();
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }
        public void VisitArray<T>(uint tag, string name, uint flag, ref T[]? value)
        {
            if (SkipToTag(tag)) 
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    if (value == null || value.Length != size)
                    {
                        value = new T[size];
                    }
                    for (uint i = 0; i < size; i++)
                    {
                        value[i] = CreateOrResetValue(value[i]);
                        if (TypeVisitT<T>.IsCustomStruct)
                        {
                            UnPackHeader(out uint _, out SevenBitDataType fieldType);
                            if (fieldType != SevenBitDataType.StructBegin)
                                ThrowIncompatibleType(fieldType);
                        }
                        TypeVisitT<T>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref value[i]);
                        if (TypeVisitT<T>.IsCustomStruct)
                            SkipToStructEnd();
                    }
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            value = EmptyArray<T>.Array;
        }
        public void VisitDynamicArray<T>(uint tag, string name, uint flag, ref T?[]? value) where T : class, new()
        {
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    if (value == null || value.Length != size)
                    {
                        value = new T[size];
                    }
                    for (uint i = 0; i < size; i++)
                    {
                        PeekHeader(out uint _, out SevenBitDataType fieldType);
                        if (fieldType == SevenBitDataType.StructEnd)
                        {
                            UnPackHeader(out uint _, out SevenBitDataType _);
                            value[i] = null;
                            continue;
                        }
                        VisitDynamicClass(0, string.Empty, flag & UnRequiredFlag, ref value[i]);
                    }
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
            value = EmptyArray<T>.Array;
        }

        public void VisitDictionary<TKey, TValue>(uint tag, string name, uint flag, ref Dictionary<TKey, TValue>? value) where TKey : notnull
        {
            value?.Clear();
            if(SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if(type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    value ??= new Dictionary<TKey, TValue>(checked((int)size));
                    for (uint i = 0; i < size; i++)
                    {
                        UnPackHeader(out uint _, out SevenBitDataType t);
                        if (t == SevenBitDataType.StructBegin)
                        {
                            TKey key = TypeVisitT<TKey>.New();
                            TValue val = TypeVisitT<TValue>.New();
                            TypeVisitT<TKey>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref key);
                            if (TypeVisitT<TValue>.IsCustomStruct)
                            {
                                UnPackHeader(out uint _, out SevenBitDataType valueType);
                                if (valueType != SevenBitDataType.StructBegin)
                                    ThrowIncompatibleType(valueType);
                            }
                            TypeVisitT<TValue>.Visit(this, 1, string.Empty, flag & UnRequiredFlag, ref val);
                            if (TypeVisitT<TValue>.IsCustomStruct)
                                SkipToStructEnd();
                            value.Add(key, val);
                            SkipToStructEnd();
                        }
                        else
                        {
                            ThrowIncompatibleType(t);
                        }
                    }
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }
        public void VisitDynamicDictionary<TKey, TValue>(uint tag, string name, uint flag, ref Dictionary<TKey, TValue>? value) where TKey : notnull where TValue : class, new()
        {
            value?.Clear();
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    value ??= new Dictionary<TKey, TValue>(checked((int)size));
                    for (uint i = 0; i < size; i++)
                    {
                        UnPackHeader(out uint _, out SevenBitDataType t);
                        if (t == SevenBitDataType.StructBegin)
                        {
                            TKey key = TypeVisitT<TKey>.New();
                            TypeVisitT<TKey>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref key);
                            TValue val = default;
                            VisitDynamicClass(1, string.Empty, flag & UnRequiredFlag, ref val);
                            value.Add(key, val);
                            SkipToStructEnd();
                        }
                        else
                        {
                            ThrowIncompatibleType(t);
                        }
                    }
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }

        public void VisitHashSet<T>(uint tag, string name, uint flag, ref HashSet<T>? value)
        {
            value?.Clear();
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    value ??= new HashSet<T>();

                    for (uint i = 0; i < size; i++)
                    {
                        if (TypeVisitT<T>.IsCustomStruct)
                        {
                            UnPackHeader(out uint _, out SevenBitDataType fieldType);
                            if (fieldType != SevenBitDataType.StructBegin)
                                ThrowIncompatibleType(fieldType);
                        }
                        T item = TypeVisitT<T>.New();
                        TypeVisitT<T>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref item);
                        if (TypeVisitT<T>.IsCustomStruct)
                            SkipToStructEnd();
                        value.Add(item);
                    }
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }

        public void VisitList<T>(uint tag, string name, uint flag, ref List<T>? value)
        {
            value?.Clear();
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    int count = checked((int)size);
                    value ??= new List<T>(count);
                    if (value.Capacity < count)
                    {
                        value.Capacity = count;
                    }
                    for (int i = 0; i < count; i++)
                    {
                        if (TypeVisitT<T>.IsCustomStruct)
                        {
                            UnPackHeader(out uint _, out SevenBitDataType fieldType);
                            if (fieldType != SevenBitDataType.StructBegin)
                                ThrowIncompatibleType(fieldType);
                        }
                        T item = TypeVisitT<T>.New();
                        TypeVisitT<T>.Visit(this, 0, string.Empty, flag & UnRequiredFlag, ref item);
                        if (TypeVisitT<T>.IsCustomStruct)
                            SkipToStructEnd();
                        value.Add(item);
                    }
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }
        public void VisitDynamicList<T>(uint tag, string name, uint flag, ref List<T>? value) where T : class, new()
        {
            value?.Clear();
            if (SkipToTag(tag))
            {
                UnPackHeader(out uint _, out SevenBitDataType type);
                if (type == SevenBitDataType.Vector)
                {
                    UnPackNumber(out uint size);
                    using var collectionScope = EnterContainer(size, "vector");
                    int count = checked((int)size);
                    value ??= new List<T>(count);
                    if (value.Capacity < count)
                    {
                        value.Capacity = count;
                    }
                    for (int i = 0; i < count; i++)
                    {
                        T item = default;
                        VisitDynamicClass(0, string.Empty, flag & UnRequiredFlag, ref item);
                        value.Add(item);
                    }
                    return;
                }
                else
                {
                    ThrowIncompatibleType(type);
                }
            }
        }

        public static void ThrowIncompatibleType(SevenBitDataType type)
        {
            throw new DataVisitException(DataVisitErrorCode.IncompatibleDataType,
                string.Format("got wrong type {0}", type));
        }


    }
}
