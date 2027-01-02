#nullable disable warnings
// TypeVisitT 同时承载值类型和引用类型，泛型 ref 委托无法表达两者不同的可空性。

using System.Collections.Generic;
using System;
using DataVisit;

public struct TypeVisitInfo
{
    public delegate void Delegate(IVisitier visitier, uint tag, string name, uint flag, ref object value);
    public delegate object Creator();
    public Delegate Visit;
    public Creator New;
}

public class TypeVisit
{
    public delegate void Delegate(IVisitier visitier, uint tag, string name, uint flag, ref object value);
    protected static readonly Dictionary<int, TypeVisitInfo> idToVisits = new Dictionary<int, TypeVisitInfo>();
    protected static readonly Dictionary<System.Type, int> typeToIds = new Dictionary<System.Type, int>();
    protected static readonly object RegistrationGate = new object();

    public static RegistrationTransaction BeginRegistration() => new RegistrationTransaction(RegistrationGate);

    public static void ValidateRegistration(Type type, int id)
    {
        if (type is null)
            throw new ArgumentNullException(nameof(type));
        lock (RegistrationGate)
        {
            if (typeToIds.ContainsKey(type))
                throw new DataVisitException(DataVisitErrorCode.RegistryConflict, $"Type {type} already registered in DynamicTypeVisit.");
            if (idToVisits.ContainsKey(id))
                throw new DataVisitException(DataVisitErrorCode.RegistryConflict, $"TypeId {id} already registered in DynamicTypeVisit.");
        }
    }

    public static int GetTypeId(object v)
    {
        if (v == null)
            return -1;
        var type = v.GetType();
        lock (RegistrationGate)
            if (typeToIds.TryGetValue(type, out int id))
                return id;
        throw new System.Exception($"Type {type} not register in DynamicTypeVisit");
    }

    public static int GetTypeId<T>()
    {
        return TypeVisitT<T>.GetTypeId();
    }

    public static TypeVisitInfo GetVisit(int typeId)
    {
        lock (RegistrationGate)
            if (idToVisits.TryGetValue(typeId, out TypeVisitInfo visit))
                return visit;
        throw new DataVisitException(DataVisitErrorCode.UnknownTypeId,
            $"TypeId {typeId} not register in DynamicTypeVisit");
    }

    public sealed class RegistrationTransaction : IDisposable
    {
        private readonly object gate;
        private readonly Dictionary<int, TypeVisitInfo> idSnapshot;
        private readonly Dictionary<System.Type, int> typeSnapshot;
        private bool committed;

        internal RegistrationTransaction(object gate)
        {
            this.gate = gate;
            System.Threading.Monitor.Enter(gate);
            idSnapshot = new Dictionary<int, TypeVisitInfo>(idToVisits);
            typeSnapshot = new Dictionary<System.Type, int>(typeToIds);
        }

        public void Commit() => committed = true;

        public void Dispose()
        {
            if (!committed)
            {
                idToVisits.Clear();
                foreach (var item in idSnapshot)
                    idToVisits.Add(item.Key, item.Value);
                typeToIds.Clear();
                foreach (var item in typeSnapshot)
                    typeToIds.Add(item.Key, item.Value);
            }
            System.Threading.Monitor.Exit(gate);
        }
    }
}

//主要提供给容器序列化和反序列化使用
public class TypeVisitT<T> : TypeVisit
{
    public delegate void VisitDelegate(IVisitier visitier, uint tag, string name,uint flag, ref T value);
    public delegate T CreatorDelegate();
    public static VisitDelegate? VisitFunc;
    public static CreatorDelegate? New = () => default!;
    public static bool IsCustomStruct = false;//是否是自定义结构体，容器和泛型在处理时会有区别
    public static int TypeID { get; protected set; } = -1;

    public static void Visit(IVisitier visitier, uint tag, string name,uint flag, ref T value)
    {
        if (VisitFunc == null)
            DataVisit.InnerTypeVisit.Register();
        var visit = VisitFunc;
        if (visit != null)
        {
            visit.Invoke(visitier, tag, name, flag, ref value);
            return;
        }
        throw new System.Exception($"None visit define for type {typeof(T)}");
    }

    public static void RegisterStruct(VisitDelegate visit)
    {
        lock (RegistrationGate)
        {
            VisitFunc = visit;
            IsCustomStruct = true;
        }
    }

    public static void RegisterStruct(int id, VisitDelegate visit)
    {
        System.Type type = typeof(T);
        lock (RegistrationGate)
        {
            ValidateRegistration(type, id);
            TypeID = id;
            VisitFunc = visit;
            IsCustomStruct = true;
            typeToIds[type] = id;

            static void func(IVisitier visitier, uint tag, string name, uint flag, ref object value)
            {
                var v = (T)value;
                VisitFunc!(visitier, tag, name, flag, ref v);
                value = v;
            }

            TypeVisitInfo info = new TypeVisitInfo
            {
                Visit = func,
                New = () => default!
            };
            idToVisits[id] = info;
        }
    }

    public static int GetTypeId()
    {
        if (TypeID < 0)
            throw new DataVisitException(DataVisitErrorCode.UnknownTypeId,
                $"Type {typeof(T)} has no registered TypeID");
        return TypeID;
    }

}

public class TypeVisitClassT<T> : TypeVisitT<T> where T : class, new()
{

    public static void Register(int id, VisitDelegate visit)
    {
        System.Type type = typeof(T);
        lock (RegistrationGate)
        {
            ValidateRegistration(type, id);
            New = () => new T();
            VisitFunc = visit;
            TypeID = id;
            typeToIds[type] = id;
            static void func(IVisitier visitier, uint tag, string name, uint flag, ref object value)
            {
                var v = (T)value;
                VisitFunc!(visitier, tag, name, flag, ref v);
                value = v;
            }

            TypeVisitInfo info = new TypeVisitInfo
            {
                Visit = func,
                New = () => new T()
            };
            idToVisits[id] = info;
        }
    }
}
