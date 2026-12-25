# T2 共享类型 Metadata Registry

## 依赖

T1。

## 目标

建立工程共享类型 metadata 的 Schema、解析器、Registry 和 fail-closed 校验。

## 影响范围

- `Protocol/Schema/` 新增共享类型 metadata Schema
- `Core/` 新增 TypeMetadata parser、registry 和 diagnostics
- `ModuleSdk/src/index.ts`
- `Tools/NodeHost/src/`
- `Tools/ProtocolContract/`
- 共享字段和编辑器类型定义

## Metadata 内容

每个 namespace 一个 JSON 文件，至少包含：

- `formatVersion`
- `namespace`
- `sourceHash`
- `types`
- `typeId`
- `csharpType`
- `kind`
- `isValueType`
- `supportsDerivedTypes`
- `allowedDerivedTypeIds`
- `fields`
- 字段 `id`、`name`、`tag`、`type`、`editor`、`defaultValue`

递归类型必须覆盖 array、list、dictionary、set，容器的元素、key 和 value 需要独立类型描述。

## 校验规则

- namespace 唯一
- typeId 全局唯一
- 字段 Tag 同类型内唯一
- Tag 不从字段顺序生成
- reserved Tag 不能重新使用
- 值类型不能支持派生类型
- 引用类型必须明确多态能力
- 多态类型必须声明允许的派生 typeId
- 所有类型引用都必须解析成功
- metadata sourceHash 必须匹配内容

## 局部验证

- 正常解析 namespace 文件
- 重复 namespace 和 typeId 被拒绝
- 重复 Tag 和 reserved Tag 被拒绝
- 值类型多态被拒绝
- 未知派生类型被拒绝
- list、dictionary、set 的递归类型被正确解析
- 编辑器属性和默认值通过严格校验

建议命令：

```text
npm run check --workspace @visualbridge/core
npm run test --workspace @visualbridge/core
npm run check:protocol
```

## 完成标准

NodeHost 能加载共享 TypeRegistry，并向后继模块加载和导出任务提供不可变类型视图。

## 后继任务

T3、T4、T5。
