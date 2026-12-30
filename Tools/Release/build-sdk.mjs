import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { archive } from "./sdk-archive.mjs";
import { checkExternalModule } from "./check-external.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const version = JSON.parse(await readFile(path.join(root, "package.json"))).config.visualbridgeVersions.sdk;
const output = path.join(root, "Products", "SDK", "Module", "visualbridge-module-sdk-" + version + ".tgz");
const entry = ["Kernel/index", "Domain/module", "Domain/document"].map(name => 'export * from "./' + name + '.js";').join("\n") + "\n";
const files = {
  "package.json": JSON.stringify({
    name: "@visualbridge/module-sdk", version, type: "module", license: "UNLICENSED",
    types: "./index.d.ts", exports: { ".": { types: "./index.d.ts", import: "./index.js" } },
  }, null, 2) + "\n",
  "index.js": entry + "export const MODULE_API_VERSION = 2;\n",
  "index.d.ts": entry + "export declare const MODULE_API_VERSION: 2;\n",
  "README.md": `# VisualBridge Module SDK

Module SDK 是目标工程编写模块入口和 \`DomainModuleExtension\` 的 TypeScript 公共接口。它导出 Contracts、Kernel、Domain、\`composeDomainModule\` 和模块 API 版本常量。

模块扩展在构建期合入 Graph、Entity、Structured 或 Table 的单一 owner。扩展应保持基础模块的 \`id\`、\`editor\` 和 \`apiVersion\`，不要导入未导出的内部实现。请配合同一 Release 的 Module Builder、内置模块源码包和目标工程文档使用。
`,
};
// 按实际领域接口输出运行时代码和声明，包内的依赖路径全部本地化。
for (const name of ["Kernel/index", "Kernel/identity", "Kernel/diagnostic", "Kernel/result", "Domain/module", "Domain/document"]) {
  const [folder, stem] = name.split("/");
  for (const extension of [".js", ".d.ts"]) {
    const source = await readFile(path.join(root, "Source", folder, "dist", stem + extension), "utf8");
    const content = source.replaceAll("@visualbridge/kernel", "../Kernel/index.js").replace(/\/\/# sourceMappingURL=.*/g, "");
    if (content.includes("@visualbridge/")) throw new Error("SDK 存在未打包依赖 " + name);
    files[name + extension] = content.trimEnd() + "\n";
  }
}
const bytes = archive(files);
if (process.argv.includes("--check")) {
  if (!(await readFile(output)).equals(bytes)) throw new Error("SDK 归档与当前领域接口不一致，运行 npm run build:sdk");
  await checkExternalModule(output);
  console.log("[sdk] 字节基线、独立安装、类型检查和模块装载通过");
} else {
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes);
  console.log("[sdk] " + path.relative(root, output));
}
