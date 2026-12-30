using System;

namespace VisualBridge.Runtime
{
    /// <summary>声明字段值指向的可索引目标。目标 JSON 必须是对象。</summary>
    [AttributeUsage(AttributeTargets.Field, Inherited = false, AllowMultiple = false)]
    public sealed class VisualBridgeReferenceAttribute : Attribute
    {
        /// <summary>声明 Table、Entity、Graph 或项目扩展提供的引用。</summary>
        public VisualBridgeReferenceAttribute(string kind, string targetJson)
        {
            Kind = kind;
            TargetJson = targetJson;
        }

        /// <summary>声明 Unity 资源引用。资源路径相对于 RootDirectory 保存。</summary>
        public VisualBridgeReferenceAttribute(Type resourceType, string rootDirectory, VisualBridgeReferencePathFormat pathFormat = VisualBridgeReferencePathFormat.FileName)
        {
            ResourceType = resourceType;
            RootDirectory = rootDirectory;
            PathFormat = pathFormat;
            Kind = "unity.asset";
        }

        public string Kind { get; }

        public string TargetJson { get; }

        public Type ResourceType { get; }

        public string RootDirectory { get; }

        public VisualBridgeReferencePathFormat PathFormat { get; }

        public bool AllowMissing { get; set; }
    }

    public enum VisualBridgeReferencePathFormat
    {
        FileName = 0,
        RelativePath = 1,
    }
}
