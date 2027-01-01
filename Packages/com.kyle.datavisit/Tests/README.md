# DataVisit 测试

DataVisit 的独立测试不依赖 Unity Editor，覆盖编解码 golden bytes、资源限制、确定性容器、ledger 分配、payload 包络和 metadata-only CLI。

```powershell
npm run test:datavisit
```

也可以单独运行：

```powershell
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Ledger.csproj
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Envelope.csproj
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj
```

metadata 测试会验证 DLL metadata-only 扫描、schema 和 ledger drift、CLI codegen 字节稳定性、多 catalog 与 unsupported primitive 诊断，以及生成 C# 的临时 csproj 编译。Unity EditMode 测试另行覆盖 runtime load smoke 和 bootstrap/domain reload 后的 primitive 注册恢复。
