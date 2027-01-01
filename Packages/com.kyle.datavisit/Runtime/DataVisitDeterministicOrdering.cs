namespace DataVisit
{
    /// <summary>集合编码按元素的协议字节逐字节排序，避免依赖宿主枚举顺序或 comparer。</summary>
    internal static class DataVisitDeterministicOrdering
    {
        public static int Compare(byte[] left, byte[] right)
        {
            var length = left.Length < right.Length ? left.Length : right.Length;
            for (var index = 0; index < length; index++)
            {
                var comparison = left[index].CompareTo(right[index]);
                if (comparison != 0)
                    return comparison;
            }
            return left.Length.CompareTo(right.Length);
        }
    }
}
