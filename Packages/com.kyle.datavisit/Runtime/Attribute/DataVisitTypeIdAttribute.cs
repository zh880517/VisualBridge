using System;

namespace DataVisit
{
    /// <summary>为 DataVisit 动态类型声明不会随 CLR 名称变化的稳定 key。</summary>
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Struct, AllowMultiple = false, Inherited = false)]
    public sealed class DataVisitTypeIdAttribute : Attribute
    {
        public DataVisitTypeIdAttribute(string typeKey)
        {
            if (string.IsNullOrWhiteSpace(typeKey))
                throw new ArgumentException("DataVisit typeKey cannot be empty.", nameof(typeKey));
            TypeKey = typeKey;
        }

        public string TypeKey { get; }
    }
}
