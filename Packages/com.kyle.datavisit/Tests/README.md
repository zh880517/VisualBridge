# DataVisit 测试

`DataVisit.Golden.csproj` 是不依赖 Unity Editor 的 DV-02 验证入口。它直接编译 `Runtime/`，固定 SevenBit、RawBit 和 Reset 的最小模型、golden bytes、round-trip 以及截断、超长和未知动态类型错误码。

```powershell
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj
```
