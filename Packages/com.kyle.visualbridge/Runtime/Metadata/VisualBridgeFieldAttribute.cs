using System;

namespace VisualBridge.Runtime
{
    [AttributeUsage(AttributeTargets.Field, Inherited = false)]
    public sealed class VisualBridgeFieldAttribute : Attribute
    {
        public VisualBridgeFieldAttribute(string id, string title)
        {
            Id = id;
            Title = title;
        }

        public string Id { get; }

        public string Title { get; }

        public string[] Aliases { get; set; } = Array.Empty<string>();

        public string Description { get; set; }

        public int Order { get; set; }

        /// <summary>运行时序列化使用的稳定字段 Tag，必须显式声明。</summary>
        public int Tag { get; set; } = -1;

        /// <summary>字段引用类型是否允许派生类型。</summary>
        public bool AllowDerivedTypes { get; set; }

        /// <summary>集合元素引用类型是否允许派生类型。</summary>
        public bool AllowDerivedElementTypes { get; set; }

        public string DataTypeId { get; set; }

        public string DefaultJson { get; set; }

        public VisualBridgeEditorKind Editor { get; set; } = VisualBridgeEditorKind.Auto;

        public bool ReadOnly { get; set; }

        public bool Integer { get; set; }

        public double Min { get; set; } = double.NaN;

        public double Max { get; set; } = double.NaN;

        public double Step { get; set; } = double.NaN;

        public string ReferenceKind { get; set; }

        public string ReferenceTargetJson { get; set; }

        public bool AllowMissingReference { get; set; }
    }
}
