#nullable enable

using System;
using System.Collections.Generic;

#if !NET5_0_OR_GREATER
namespace System.Runtime.CompilerServices
{
    internal static class IsExternalInit
    {
    }
}
#endif

namespace VisualBridge.Editor.ConfigExport
{
    public enum PathStatus
    {
        Valid,
        Missing,
        OutsideProject,
        Invalid,
    }

    public sealed record Diagnostic(string Code, string Message, string? Path);

    public sealed record ModuleQueryResult(
        IReadOnlyList<ModuleInfo> Modules,
        IReadOnlyList<Diagnostic> Diagnostics);

    public sealed record ModuleInfo(
        string Id,
        int DeclarationOrder,
        string ConfigRootPath,
        PathStatus PathStatus,
        Diagnostic? PathDiagnostic);

    public sealed record ConfigQueryResult(
        IReadOnlyList<ConfigInfo> Configs,
        IReadOnlyList<Diagnostic> Diagnostics);

    public sealed record ConfigInfo(
        string ModuleId,
        string ConfigId,
        string RelativePath);

    public sealed record DependencyQueryResult(
        IReadOnlyList<ConfigInfo> Dependencies,
        IReadOnlyList<Diagnostic> Diagnostics);

    public sealed record ExportRequest(
        IVisualBridgeConfigWriter Writer,
        IVisualBridgeConfigExportCallbacks Callbacks,
        string ModuleId,
        IReadOnlyList<string>? ConfigIds);

    // 保留文档示例中的名称，同时与 ExportRequest 使用同一数据契约。
    public sealed record VisualBridgeExportRequest(
        IVisualBridgeConfigWriter Writer,
        IVisualBridgeConfigExportCallbacks Callbacks,
        string ModuleId,
        IReadOnlyList<string>? ConfigIds);

    public sealed record ExportResult(
        IReadOnlyList<ConfigInfo> Exported,
        IReadOnlyList<Diagnostic> Diagnostics);

    public sealed record VisualBridgeExportContext(
        string ModuleId,
        string ConfigId,
        string RelativePath);

    /// <summary>把模块 ID 映射到配置 writer 的 Editor 侧集成接口。</summary>
    public interface IVisualBridgeConfigModuleIntegration
    {
        IVisualBridgeConfigWriter CreateWriter();
    }

    /// <summary>标记一个模块配置集成类型。模块 ID 由 attribute 提供，避免运行时注册表。</summary>
    [AttributeUsage(AttributeTargets.Class, Inherited = false, AllowMultiple = false)]
    public sealed class VisualBridgeConfigModuleAttribute : Attribute
    {
        public VisualBridgeConfigModuleAttribute(string moduleId)
        {
            ModuleId = moduleId;
        }

        public string ModuleId { get; }
    }

    public enum VisualBridgeFieldState
    {
        Omitted,
        Null,
        Value,
    }

    public enum VisualBridgeTypeMode
    {
        Static,
        Dynamic,
    }

    public enum VisualBridgeContainerKind
    {
        Array,
        List,
        Dictionary,
        HashSet,
    }

    public enum VisualBridgeContainerEntryKind
    {
        Element,
        Key,
        Value,
    }

    public sealed record VisualBridgeValueContext(
        uint Tag,
        string Name,
        uint Flag,
        VisualBridgeFieldState State,
        VisualBridgeContainerEntryKind EntryKind = VisualBridgeContainerEntryKind.Element,
        int? Index = null);

    public sealed record VisualBridgeTypeContext(
        VisualBridgeTypeMode Mode,
        string DeclaredCatalogId,
        string DeclaredTypeName,
        string ActualCatalogId,
        string ActualTypeName);

    public sealed record VisualBridgeContainerContext(
        VisualBridgeContainerKind Kind,
        VisualBridgeValueContext Field);

    public sealed record VisualBridgeEnumValue(
        string TypeName,
        ulong RawValue,
        bool IsSigned);

    public interface IVisualBridgeConfigWriter
    {
        void BeginConfig(VisualBridgeExportContext context);
        void BeginType(VisualBridgeTypeContext context);
        void WriteBool(VisualBridgeValueContext field, bool value);
        void WriteByte(VisualBridgeValueContext field, byte value);
        void WriteSByte(VisualBridgeValueContext field, sbyte value);
        void WriteInt16(VisualBridgeValueContext field, short value);
        void WriteUInt16(VisualBridgeValueContext field, ushort value);
        void WriteInt32(VisualBridgeValueContext field, int value);
        void WriteUInt32(VisualBridgeValueContext field, uint value);
        void WriteInt64(VisualBridgeValueContext field, long value);
        void WriteUInt64(VisualBridgeValueContext field, ulong value);
        void WriteFloat(VisualBridgeValueContext field, float value);
        void WriteDouble(VisualBridgeValueContext field, double value);
        void WriteString(VisualBridgeValueContext field, string value);
        void WriteEnum(VisualBridgeValueContext field, VisualBridgeEnumValue value);
        void WriteNull(VisualBridgeValueContext field);
        void BeginContainer(VisualBridgeContainerContext context);
        void EndContainer();
        void EndType();
        void EndConfig();
        byte[] ToBytes();
    }

    public interface IVisualBridgeConfigExportCallbacks
    {
        void OnExportBegin(ExportRequest request);
        void OnModuleBegin(ModuleInfo module);
        void OnConfigBegin(ConfigInfo config);
        void OnConfigWritten(ConfigInfo config, byte[] bytes);
        void OnConfigSkipped(ConfigInfo config, Diagnostic diagnostic);
        void OnConfigEnd(ConfigInfo config);
        void OnModuleEnd(ModuleInfo module);
        void OnExportEnd(ExportResult result);
    }
}
