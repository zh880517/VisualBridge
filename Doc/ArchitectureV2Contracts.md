# V2 契约与生成闭环

关键词 `@visualbridge/contracts-v2`、`Source/Contracts/Schema`、`visualbridge-editor-bridge`、`visualbridge-runtime-bridge`、`contracts.d.ts`、`VisualBridgeProtocolContracts.g.cs`

入口是 `Source/Contracts/src/index.ts` 与 `Tools/ProtocolContract/scripts/generate.mjs`。

依赖只允许从 Schema 源流向生成器、生成物和边界适配器。Domain、Application、Host 与 Unity 不得读取 Schema 文件并自行解释字段。

产物分为 TypeScript declarations、C# wire/data bags、Schema index 和校验元数据。生成物进入 `Products/Generated`，包发布前再由发布脚本选择性打包到宿主与 UPM 包。

验证使用 `npm run generate:protocol`、`npm run check:protocol`、`npm run check:v2` 和 `npm run test:v2`。Schema 字节、生成结果和跨语言字段必须保持确定性。

## 所有权

`Source/Contracts/Schema` 是唯一 Schema 源目录。`Messages` 维护消息语义，`Runtime` 维护版本、错误和 wire 解码，`Generated` 只作为构建期间的临时接收区。任何生成文件都不能反向成为手工源文件。

跨语言契约只导出数据袋和枚举。C# 代码不得依赖 TypeScript 包，TypeScript 代码不得把 C# 类型当作运行时来源。

## 边界规则

传输入口完成 JSON 形状、版本、必填字段和哈希格式校验。映射器把校验后的数据转换成 Kernel branded value。领域对象只接受已构造的值对象，底层不重复检查宿主输入。

