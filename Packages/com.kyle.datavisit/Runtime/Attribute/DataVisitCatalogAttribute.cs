using System;

namespace DataVisit
{
    /// <summary>声明 metadata-only 扫描使用的 DataVisit catalog 身份。</summary>
    [AttributeUsage(AttributeTargets.Class, AllowMultiple = false, Inherited = false)]
    public sealed class DataVisitCatalogAttribute : Attribute
    {
        public DataVisitCatalogAttribute(string catalogKey, byte catalogId)
        {
            if (string.IsNullOrWhiteSpace(catalogKey))
                throw new ArgumentException("DataVisit catalogKey cannot be empty.", nameof(catalogKey));
            if (catalogId == 0)
                throw new ArgumentOutOfRangeException(nameof(catalogId), "DataVisit catalogId must be between 1 and 255.");
            CatalogKey = catalogKey;
            CatalogId = catalogId;
        }

        public string CatalogKey { get; }
        public byte CatalogId { get; }
    }
}
