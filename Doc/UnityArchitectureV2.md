# Unity V2 集成架构

关键词 `VisualBridge.Runtime.V2`、`VisualBridge.Editor.V2`、`RuntimeBridgeEndpoint`、`UnityIntegrationProfileReader`、`UnityCompilationCoordinator`、`VisualBridgeContractSet`、`EditorBridgeSession`

入口 `Packages/com.kyle.visualbridge/Runtime/V2` 与 `Packages/com.kyle.visualbridge/Editor/V2`

依赖 `VisualBridge.Runtime.V2` 只依赖生成的 wire/data bag 与 Newtonsoft JSON。`VisualBridge.Editor.V2` 依赖 Runtime V2，并负责 Unity 项目文件、编译协调和 Editor Bridge 端口。两个程序集都不依赖 TypeScript、VS Code Host 或 Application 实现。

产物 `Packages/com.kyle.visualbridge/Runtime/V2/Generated/VisualBridgeV2WireContracts.g.cs` 是迁移期的包内生成契约入口。正式生成流程的 canonical C# 产物位于 `Products/Generated/Protocol`，包内文件由 `npm run generate:protocol` 同步，`npm run check:protocol` 检查漂移。详细规则见包内 `Runtime/V2/Generated/README.md`。Unity 包发布时只包含 Runtime 和 Editor 程序集，不包含测试。

## 边界

`RuntimeBridgeEndpoint` 只处理协议版本、契约哈希、会话和传输端口。套接字、线程和 Unity 生命周期由外层 adapter 提供。

`UnityIntegrationProfileReader` 只在 Editor 边界读取 profile JSON，解码成 `UnityIntegrationProfile`。编译器和业务模块接收严格的 `UnityCompilationPlan`，不重新解释 JSON。

`UnityCompilationCoordinator` 以声明顺序调用 `IUnityModuleCompiler`。Graph、Entity、Structured、Table 编译器各自实现该接口，避免组合根重复实现编译流程。

`EditorBridgeSession` 只表达连接状态与 open/reveal 意图。具体管道、Discovery 和 Unity Editor 生命周期由宿主适配器实现。

## 验证

- `dotnet build UnityProject/VisualBridge.Runtime.csproj`
- `dotnet build UnityProject/VisualBridge.Editor.csproj`
- Unity batchmode `Compile/Check`
- Unity EditMode `VisualBridge.Editor.Tests`
- `npm run test:bridge-e2e`
- `npm run test:runtime-e2e`

当前迁移阶段可以先用独立的 netstandard 兼容编译验证 `Runtime/V2` 和 `Editor/V2` 的无引擎代码。真实 Unity 验证仍需 Unity Editor 刷新程序集后执行上述命令。
