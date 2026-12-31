# T02 程序集发现与 MetadataLoadContext Loader

状态：已完成

## 目标

把编译后的 C# DLL 解析为 metadata-only 程序集闭包，提供稳定的程序集快照。

## 依赖

T01。

## 建议文件

- `Tools/RuntimeTypeMetadata/Program.cs`
- `Tools/RuntimeTypeMetadata/MetadataAssemblyLoader.cs`
- `Tools/RuntimeTypeMetadata/AssemblyDiscovery.cs`
- `Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj`

## 技术细节

- 引入 `System.Reflection.MetadataLoadContext` NuGet 包。
- 使用 `PathAssemblyResolver` 和独立 `MetadataLoadContext`。
- 支持重复 `--assembly`、`--search-path` 和 `--manifest`。
- Unity fallback 扫描 `Library/ScriptAssemblies`，只把包含 VisualBridge Attribute 引用的程序集作为根候选。
- 从根程序集的 Assembly Reference 递归解析依赖闭包。
- 同名程序集多文件时 fail-closed，不依赖目录枚举顺序。
- 记录规范相对路径、AssemblyName、MVID、文件 SHA-256 和引用列表。
- 不执行目标程序集，不使用 Unity `TypeCache`。
- 兼容现有 `--assembly <path> --output <dir>` 调用形式。

所有类型比较必须在同一个 MetadataLoadContext 中完成，不能把 context 内的 `Type` 与 CLI 默认 context 的 `typeof(string)` 直接比较。

## 验证

- 使用测试 DLL 验证多程序集闭包。
- 缺失依赖、重复简单名、错误架构和不存在根程序集分别产生结构化诊断。
- Unity ScriptAssemblies fixture 能发现自定义 asmdef 程序集。
- Loader 不触发业务静态构造函数。
- `git diff --check`

## 非目标

Loader 不解析 Attribute 语义、不生成 Provider 语义 JSON，也不执行 Provider。兼容生成器保留既有的 .vbtypes 输出入口。

实现落点：

- AssemblyDiscovery 先合并显式 --assembly、Manifest 的 assemblies[].path、--search-path 和 Unity Library/ScriptAssemblies，再以程序集简单名、版本和公钥信息解析依赖闭包。
- MetadataAssemblyLoader 使用 PathAssemblyResolver 和独立 MetadataLoadContext，只把闭包程序集装载到该上下文，并生成 CSharpAssemblySnapshot。
- CLI 保留单程序集调用形式，同时支持重复 --assembly、重复 --search-path、--manifest 和 --unity-project。失败输出 { "diagnostics": [...] } 结构化 JSON 到 stderr。
- 诊断代码包括 assembly.root-not-found、assembly.dependency-missing、assembly.dependency-version-mismatch、assembly.duplicate-simple-name、assembly.invalid-architecture 和 Manifest/Unity 输入错误。
- Unity fallback 只把 metadata 中引用 VisualBridgeFieldAttribute 或 VisualBridgeReferenceAttribute 的 DLL 作为根候选。搜索目录中的无效 DLL 不会被当作根程序集。
- 快照路径使用正斜杠的规范相对路径，包含 AssemblyName、MVID、sha256: 文件摘要和排序后的 Assembly Reference 列表。
- T02 自测入口：dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
