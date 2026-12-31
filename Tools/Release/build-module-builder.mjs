import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { archive } from "./sdk-archive.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rootManifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const version = rootManifest.config.visualbridgeVersions.sdk;
const output = path.join(root, "Products", "ModuleBuilder", `visualbridge-module-builder-${version}.tgz`);
const builderRoot = path.join(root, "Tools", "ModulePackaging");
const files = {
  "package.json": JSON.stringify({
    name: "@visualbridge/module-builder",
    version,
    type: "module",
    license: "UNLICENSED",
    bin: { "visualbridge-module-builder": "scripts/build.mjs" },
    dependencies: { esbuild: "0.28.2" },
  }, null, 2) + "\n",
  "README.md": `# VisualBridge Module Builder

Module Builder 在目标工程的构建期把内置模块源码、目标工程序列化器和 MCP provider 编译成确定性的三份产物。它不在 VS Code、MCP 或 Unity 运行时编译 TypeScript。

## 基本用法

源码根目录需要包含源码包提供的 \`Source/\`、目标工程自己的 \`Source/Project/Serialization/\` 和 \`entries/\`。目标项目扩展通过 Module SDK 的 \`DomainModuleExtension\` 在 \`entries/modules.ts\` 中合入，导出格式通过 \`entries/mcp.ts\` 注入 \`ModuleExportSerializer\`。

\`entries/\` 提供 \`shared.ts\`、\`modules.ts\` 与 \`mcp.ts\`。其中 \`mcp.ts\` 显式导入目标工程的模块序列化器，并把它们注入对应的 MCP provider。

\`build.mjs\` 输出 \`shared.js\`、\`modules.vbmodule.js\`、\`mcp.js\` 和 \`module-build-manifest.json\`。后两份产物 externalize 到同目录的前一份产物，目标工程的 Project File 记录三份 Artifact 入口与 SHA-256。

常用参数有 \`--entry-root\`、\`--source-root\`、\`--output\`、\`--manifest\`、\`--metadata-manifest\`、\`--metadata-cli\`、\`--check\`、\`--clean\`、\`--no-distribute\`、\`--sdk-version\` 和 \`--protocol-version\`。提供 metadata manifest 后，Builder 会先调用外部 Metadata CLI，再生成三份 Bundle；CLI 不随 Builder 自包含。
`,
};

for (const relative of ["scripts/build.mjs", "scripts/metadata.mjs"]) files[relative] = await readFile(path.join(builderRoot, relative), "utf8");
for (const name of ["shared.ts", "modules.ts", "mcp.ts", "serializers.ts"]) files[`entries/${name}`] = await readFile(path.join(builderRoot, "entries", name), "utf8");

const bytes = archive(files);
if (process.argv.includes("--check")) {
  const current = await readFile(output).catch(() => undefined);
  assert.ok(current?.equals(bytes), "Module Builder 归档与当前工具源码不一致，运行 npm run build:module-builder");
  await checkExternal(output);
  console.log("[module-builder] 字节基线、独立安装和外部构建通过");
} else {
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes);
  console.log("[module-builder] " + path.relative(root, output));
}

async function checkExternal(archivePath) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "visualbridge-module-builder-"));
  try {
    await writeFile(path.join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error("请通过 npm run check:module-builder 执行独立安装检查");
    execFileSync(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", archivePath], { cwd, stdio: "inherit" });
    execFileSync(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "ajv@8.20.0", "exceljs@4.4.0"], { cwd, stdio: "inherit" });
    const packageRoot = path.join(cwd, "node_modules", "@visualbridge", "module-builder");
    const sourceRoot = path.join(cwd, "source");
    await materializeSourceFixture(sourceRoot, packageRoot);
    const outputRoot = path.join(cwd, "generated");
    const builder = path.join(packageRoot, "scripts", "build.mjs");
    execFileSync(process.execPath, [builder, "--source-root", sourceRoot, "--entry-root", path.join(sourceRoot, "entries"), "--output", outputRoot, "--no-distribute"], { cwd, stdio: "inherit" });
    for (const file of ["shared.js", "modules.vbmodule.js", "mcp.js", "module-build-manifest.json"]) assert.ok(await readFile(path.join(outputRoot, file)));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function materializeSourceFixture(sourceRoot, packageRoot) {
  for (const relative of ["Source/Contracts", "Source/Kernel", "Source/Domain", "Source/Modules", "SDK/MCP", "entries"]) await mkdir(path.join(sourceRoot, relative), { recursive: true });
  for (const relative of ["Source/Contracts", "Source/Kernel", "Source/Domain", "Source/UI", "Source/Modules", "SDK/MCP"]) {
    await copyTree(path.join(root, relative), path.join(sourceRoot, relative));
  }
  for (const name of ["shared.ts", "modules.ts", "mcp.ts", "serializers.ts"]) await cp(path.join(packageRoot, "entries", name), path.join(sourceRoot, "entries", name));
}

async function copyTree(source, destination) {
  await cp(source, destination, { recursive: true, filter: (entry) => !/[\\/](?:dist|node_modules|test|tests)[\\/]/u.test(entry) && !entry.endsWith(".tsbuildinfo") });
}
