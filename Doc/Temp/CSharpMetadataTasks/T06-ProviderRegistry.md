# T06 Provider Registry 和版本兼容

状态：已完成

## 目标

实现内置 Provider、外部 `metadata-provider.json`、Descriptor 一致性校验和版本兼容规则。

## 依赖

T01、T04。

## 技术细节

- 内置注册 shared type、Structured、Entity、Graph、Table。
- 外部注册清单字段包括 providerId、moduleId、entryAssembly、entryType、assemblySha256、metadataApiVersion、providerVersion、attributeTypeNames 和 formats。
- Provider 程序集必须位于受信任工具根目录。
- 清单和 Provider Descriptor 逐字段比较。
- 相同 providerId、moduleId + formatId 或输出路径重复时失败。
- metadata API 主版本必须相同，Provider 次版本不能高于 CLI。
- formatId 不变但 formatVersion 不匹配时保留旧产物并失败。
- 先加载注册描述，再验证 Hash 和入口类型，最后才执行 Provider。

## 验证

- 注册清单 Schema 正例和未知字段负例。
- Hash 错误、入口类型错误、版本不兼容和重复注册测试。
- Provider Descriptor 与清单字段不一致测试。
- Provider 不在工具根目录、路径越界时失败。

T06 实现落点为 `Tools/Metadata/Registry/MetadataProviderRegistry.cs`。Registry 提供五个内置 Descriptor，严格拒绝 `metadata-provider.json` 未知字段，规范化受信任根目录内的入口程序集，比较 `sha256:` 摘要，校验入口类型和无参构造函数，并逐字段比较实例 Descriptor。注册成功前不会调用 Provider 的 `Build`。

项目输出绑定通过 `MetadataProviderOutputBinding` 校验 module、format、schema、旧格式版本和规范化输出路径。Registry 按 `providerId` 排序，并拒绝 Provider、`moduleId + formatId` 和输出路径重复。`metadataApiVersion` 使用主版本相同、次版本不高于 CLI 的规则。格式版本不兼容只返回错误，不写入或覆盖已有输出。

T06 自测入口：

```text
dotnet build Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release --no-restore
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release --no-build --no-restore
```

## 非目标

不实现具体领域 Provider，不编排 CLI 命令。
