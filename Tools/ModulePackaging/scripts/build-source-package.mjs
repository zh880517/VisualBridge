import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { archive } from "../../Release/sdk-archive.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..", "..");
const rootManifest = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
const version = rootManifest.config.visualbridgeVersions.sdk;
const output = path.join(repositoryRoot, "Products", "ModuleSources", `visualbridge-module-sources-${version}.tgz`);
const files = {
  "package.json": JSON.stringify({
    name: "@visualbridge/module-sources",
    version,
    type: "module",
    license: "UNLICENSED",
    dependencies: { ajv: "8.20.0", exceljs: "4.4.0" },
  }, null, 2) + "\n",
  "README.md": `# VisualBridge 内置模块源码

这个源码包供目标工程在构建期生成自己的 VisualBridge 三份运行产物。包内包含 Contracts、Kernel、Domain、Graph、Entity、Structured、Table、Shared Runtime/Form 和 Builder 入口所需的源码与 Schema。

## 使用方式

1. 将本包解压到目标工程的工具目录，使 \`Source/\` 位于源码根目录下。
2. 在源码根目录准备 \`entries/shared.ts\`、\`entries/modules.ts\` 和 \`entries/mcp.ts\`。\`modules.ts\` 使用 Module SDK 的 \`DomainModuleExtension\` 和四个 \`create*Module\` 工厂合入项目语义，\`mcp.ts\` 显式导入目标项目自己提供的 \`Source/Project/Serialization/\` 序列化器并注册 MCP provider。\`Source/Project/Serialization/\` 不属于本源码包，需由目标项目创建。
3. 使用同一 Release 中的 \`@visualbridge/module-builder\` 构建 \`shared.js\`、\`modules.vbmodule.js\` 和 \`mcp.js\`。
4. 让 \`Config/VisualBridge.vbproject\` 的 \`externRoot\` 指向生成目录，并记录三份 Artifact 的 SHA-256。

源码包不包含 VS Code API、Unity API、MCP Transport 或目标项目私有路径。不要在 VS Code、MCP 或 Unity 运行时读取源码并编译，运行时只使用构建出的三份产物。详细说明请阅读同一 Release 的目标工程文档资产，Unity 工程也可从 Package 的 \`Documentation~/ExtensionGuide.md\` 阅读。
`,
};

for (const root of [
  ["Source/Contracts/src", "Source/Contracts/Schema"],
  ["Source/Kernel/src"],
  ["Source/Domain/src"],
  ["SDK/MCP/src", "SDK/MCP/package.json"],
  ["Source/UI/src", "Source/UI/package.json"],
  ["Source/Modules/Shared/Form/src", "Source/Modules/Shared/Form/package.json"],
  ["Source/Modules/Shared/Runtime/src", "Source/Modules/Shared/Runtime/package.json"],
  ["Source/Modules/Graph/src", "Source/Modules/Graph/schema", "Source/Modules/Graph/package.json"],
  ["Source/Modules/Entity/src", "Source/Modules/Entity/schema", "Source/Modules/Entity/package.json"],
  ["Source/Modules/Structured/src", "Source/Modules/Structured/schema", "Source/Modules/Structured/package.json"],
  ["Source/Modules/Table/src", "Source/Modules/Table/schema", "Source/Modules/Table/package.json"],
  ["Tools/ModulePackaging/entries"],
]) {
  for (const relative of root) await collect(relative);
}

const bytes = archive(files);
if (process.argv.includes("--check")) {
  const actual = await readFile(output).catch(() => undefined);
  if (actual === undefined || !actual.equals(bytes)) throw new Error("内置模块源码包与当前源码不一致，运行 npm run build:module-sources");
  console.log(`[module-sources] 字节基线通过: ${path.relative(repositoryRoot, output)}`);
} else {
  await mkdir(path.dirname(output), { recursive: true });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(output, bytes);
  console.log(`[module-sources] ${path.relative(repositoryRoot, output)}`);
}

async function collect(relative) {
  const absolute = path.join(repositoryRoot, relative);
  const entry = await stat(absolute);
  if (entry.isFile()) {
    files[relative.replaceAll(path.sep, "/")] = await readFile(absolute, "utf8");
    return;
  }
  for (const name of await readdir(absolute)) {
    if (["dist", "node_modules", "test", "tests"].includes(name) || name.endsWith(".tsbuildinfo")) continue;
    await collect(path.join(relative, name));
  }
}
