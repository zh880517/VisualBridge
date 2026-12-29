# V2 生成契约入口

此目录只放由契约生成阶段产生的 Unity wire/data bag。Unity Runtime 只能引用这些数据契约，不能引用 TypeScript、Node Host 或 Schema 解析器。

canonical 源是 `Source/Contracts/Schema`，canonical 产物是 `Products/Generated/Protocol`。运行 `npm run generate:protocol` 会执行 `Tools/ProtocolContract/scripts/generate.mjs`，同时更新迁移期 Unity 包兼容输出。运行 `npm run check:protocol` 会逐字节检查 Schema、TypeScript、C# 和 Unity 包输出是否一致。

`VisualBridgeV2WireContracts.g.cs` 在 V2 完整迁移阶段由生成器同步。手工修改该文件会在生成检查时被拒绝。新增 wire 字段必须先修改 Schema 和 contract manifest，再重新生成并通过跨语言契约测试。
