# T7 Table 导出器

## 依赖

T5、T2、T4。

## 目标

将 Table 作为独立语义模块，通过 CSV/XLSX 逻辑模型完成运行时导出。

## 影响范围

- `VBSource/Modules/Table/`
- `Modules/Table/src/tableDocumentFacet.ts`
- `Modules/Table/src/csvCodec.ts`
- `Modules/Table/src/xlsxCodec.ts`
- `VBExtern/Meta/modules/game.table.vbmodule.types.json`
- `VBExtern/Modules/game.table.vbmodule.js`
- `Config/Compiled/Table/`
- Table fixture 和 golden 输出

## 实现内容

- 使用 Table module metadata 描述 TableType、Sheet、Column 和 cellEncoding
- 使用现有 CSV/XLSX Codec 建立逻辑 TableDocument
- `--file` 选择分区时处理完整 CSV family
- XLSX 以完整工作簿作为导出单元
- 按共享类型 Registry 解码类型化单元格
- 保持 partition、row key、dedup policy 和顺序语义
- 使用 Table 模块 export 配置的 outputRoot 和 extension
- 由 Table Export Facet 生成自定义 artifact

禁止把 Table 当作普通 JSON 配置扫描，也不能只导出当前物理分区。

## 局部验证

- CSV scalar、json、delimited 编码
- XLSX 工作簿
- CSV family
- 分区匹配和稳定顺序
- `error`、`keepFirst`、`keepLast`
- 空值、null、默认值和空集合
- 重复 key
- 输出根目录和扩展名正确
- 大表流式输出
- 重复运行 hash 一致
- 事务失败不留下半成品

建议命令：

```text
npm run check --prefix Modules
npm run test --prefix Modules
npm run check --workspace @visualbridge/node-host
npm run test --workspace @visualbridge/node-host
```

## 完成标准

Table 可以通过 CLI 导出，且导出结果只依赖 Table 模块语义、外置 metadata、模块 export 配置和源文件快照。

## 后继任务

T9 和 T10。T7 可以与 T6 并行。
