# V2 Unity 契约适配

关键词 `VisualBridge.Runtime`、`VisualBridge.Editor`、`VisualBridgeProtocolContracts`、`Editor Bridge`、`Runtime Bridge`、`Integration Profile`、`Catalog Compiler`

入口是 `Packages/com.kyle.visualbridge/Runtime` 和 `Packages/com.kyle.visualbridge/Editor`。包只消费 `Products/Generated` 生成的 C# wire/data bags 与 Unity adapter API，不引用 TypeScript、Node Host、VS Code 或测试目录。

Runtime 层只包含 noEngineReferences 的 metadata、协议数据袋、编译产物读取和 Graph 执行采集门面。Editor 层包含 Profile、外置 Catalog 校验、四域 Compiler、Editor Bridge 客户端和 Runtime Bridge Play 模式宿主。

产物是 UPM package archive、Editor Bridge discovery record、Runtime Bridge artifact 和四域编译输出。测试留在 `UnityProject/Assets/VisualBridgePackageTests`，不进入 UPM 包。

验证顺序是 `dotnet build .\\UnityProject\\Assembly-CSharp.csproj`、`dotnet build .\\UnityProject\\VisualBridge.Editor.csproj`、Unity batchmode Compile/Check、EditMode、`npm run test:bridge-e2e` 和 `npm run test:runtime-e2e`。本机缺少指定 Unity Editor 时必须记录受限验证范围。

