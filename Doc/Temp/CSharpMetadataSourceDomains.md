# C# 模块元数据来源方案：四域生成

## 6. 四域生成规则

### 6.1 Structured

Structured Builder 读取程序集级 `VisualBridgeStructuredCatalogAttribute`、类型级 `VisualBridgeStructuredConfigAttribute` 和字段级 `VisualBridgeFieldAttribute`。

输出需要覆盖：

- Config Type 的 ID、标题、描述和 alias
- 递归 object、List、array、Dictionary 和 enum
- 字段默认值、编辑器、范围、整数标记和只读标记
- 字段引用和引用目标
- Catalog source 追踪
- 类型循环、默认值和字段类型校验

历史 Structured Exporter 已经包含这部分映射和校验，应作为迁移基线。

T07 已将该映射迁移到 `StructuredMetadataProvider`。Provider 使用统一模型中的程序集 Attribute、枚举成员和字段类型形状生成 V1 Catalog，字段默认值和嵌套定义在 metadata-only 环境中递归校验，输出 source 记录 Provider 与 C# 类型来源。Catalog 绑定通过 Provider options 传入的 Structured Document Type 快照执行唯一性检查，写入和漂移检查统一交给 Output Planner。

### 6.2 Entity

Entity Builder 读取程序集级 Catalog 和 Component Group，再读取类型级 Entity Type、Component 和字段定义。

输出需要覆盖：

- Component Group
- Entity Type
- Component Type
- 允许的 Component Group
- 类型和字段的完整定义
- 类型和字段的 source 追踪
- Catalog 内 ID、alias 和引用冲突

当前 Entity Compiler 只校验类型存在、类型属性唯一和 `catalogId`。这不足以作为 C# 来源方案的最终校验。

T08 已将这部分语义迁移到 `EntityMetadataProvider`。Provider 从程序集快照读取 Catalog 和 Component Group，从统一类型模型读取 Entity Type、Component Type 与 Field。组别、类型和字段按稳定 ID 排序，允许组引用规范 ID 或 alias，并为 Component Type 保留 C# 类型 source。字段递归、类型形状、默认值、编辑器、引用、循环和字段身份复用 Structured Provider 的共享构建入口。`EntityCatalogValidator` 在写盘前校验 Entity Catalog 的结构、递归字段、组引用和各类别 ID/alias 冲突。Provider options 支持 `catalogs[]` 与单 Catalog 形式，并在显式提供 Entity/Component Type 绑定时拒绝未知或多重 Document Type 绑定。输出统一交给 Output Planner 处理 canonical JSON、sourceHash、Generate/Check、drift 和失败保留旧产物。

### 6.3 Graph

Graph Builder 使用两遍扫描。

第一遍收集：

- Graph Catalog
- Graph Data Type
- Graph Type
- Node Type

第二遍解析：

- 静态 Port
- Dynamic Port Group
- 节点属性字段
- Graph Node Constraint
- Graph Initial Node
- 子图目标类型
- 端口数据类型推导和显式覆盖

Graph Catalog V4 的 `dataTypes`、`graphTypes` 和 `nodeTypes` 必须由同一份 C# 扫描模型生成。端口和字段不能分别使用两套 CLR 类型映射。

T09 已将 Graph 语义迁移到 `GraphMetadataProvider`。Provider 使用两遍扫描收集程序集级 Catalog/Data Type 和类型级 Graph/Node Type，再通过共享字段 Builder 解析属性、端口和动态端口组。数据端口和动态端口模板统一从 `CSharpTypeReferenceModel` 推导 CLR DataTypeId，显式 `DataTypeId` 覆盖推导结果。输出前由 `GraphCatalogValidator` 做 Data Type、Graph Type、Node Type、约束、初始节点和子图目标的结构与引用校验，数组按稳定 ID 排序并由 Output Planner 负责 canonical JSON、sourceHash、Generate/Check 和失败保留旧产物。

### 6.4 Table

Table Builder 读取 Table Catalog、Table Type、Field 和 Table Column。

输出需要覆盖：

- Table Type
- Sheet ID、Sheet 名称和名称 alias
- Column 的字段定义和 name key
- scalar、JSON、delimited cell encoding
- Dictionary column
- key column
- row display name pattern
- partition、deduplication column 和 duplicate policy

Table 的列语义应复用 Structured 的字段模型，再叠加 Table Column 的编码和分区规则。

T10 已将该映射迁移到 `TableMetadataProvider`。Provider 从程序集快照读取 Table Catalog 和 Table Type，从类型字段读取共享 Field 与 Table Column，生成单一 Sheet 的列定义、name key、标量/JSON/delimited 编码和 Dictionary entry 形状。Sheet 默认值、key column、row display name、分区名称模板、去重列和 duplicate policy 均在 metadata-only 阶段解析，`TableCatalogValidator` 在输出计划前校验列身份、编码兼容性、字典结构和跨字段引用。输出继续由 Output Planner 负责 canonical JSON、sourceHash、Generate/Check、drift 和失败保留旧产物。Table Provider 不读取或解析 CSV/XLSX 数据文件。
