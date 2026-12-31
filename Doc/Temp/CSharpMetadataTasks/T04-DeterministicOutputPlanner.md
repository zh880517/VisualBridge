# T04 确定性输出与 Drift

状态：已完成

## 目标

提供所有 metadata 和 Catalog Provider 共用的 canonical JSON、Hash、原子写入和 Check 能力。

## 依赖

T03。

## 技术细节

- 对象键按序排列，数组按领域指定 comparator 排序。
- 使用 UTF-8 无 BOM、LF 和固定缩进。
- `sourceHash` 不包含自身和绝对路径。
- 输出 Hash 与 semantic sourceHash 分开计算。
- Generate 只替换变化文件。
- Check 不写文件、不建状态目录。
- 使用临时文件、flush 和原子替换。
- 规划完成后发现目标文件变化时拒绝覆盖。
- 通过 metadata manifest 识别 stale 输出。

实现落点：

- `Tools/Metadata/Output/VisualBridge.Metadata.Output.csproj` 提供与 Provider 无关的输出核心。
- `MetadataOutputPlanner` 负责 Plan、Generate、Check 和 Apply。`CanonicalJson` 负责对象键、数组 comparator、UTF-8 无 BOM、LF 和固定缩进。
- 规划快照包含规范化 manifest、Provider/format/schema、程序集身份和 Hash、payload 语义内容。绝对路径不进入 sourceHash。
- `.visualbridge.metadata.manifest.json` 记录每个输出的 sourceHash、outputHash、sourceIds 和 staleOutputs。
- Generate 先在目标目录写入并 flush 临时文件，校验规划快照后以同目录原子 Move 替换，异常时恢复旧文件。Check 只读取现有文件。

## 验证

- 相同输入连续生成字节完全一致。
- 修改字段、Provider 版本、Schema 或程序集 Hash 能产生预期 drift。
- 生成中断不会破坏上一组输出。
- stale 文件能被报告和清理策略测试覆盖。

T04 自测入口：

```text
dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
```

## 非目标

不决定领域字段语义，不加载程序集。
