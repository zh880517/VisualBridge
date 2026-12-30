"use strict";

// 测试与工具共用的 Project File current 构造器：避免每个用例各写一遍 artifacts、modules 与
// tableLayout 的位置细节。源码侧解析与序列化仍以 @visualbridge/domain 为准。

const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");

const PROJECT_FILE_NAME = "VisualBridge.vbproject";
const DEFAULT_ARTIFACT_HASH = `sha256:${"0".repeat(64)}`;

/**
 * 生成 Project File 定义对象。缺省值只保证结构合法（modules 为空数组），调用方按需覆盖；
 * `extra` 用于负向用例附加未知顶层键。
 */
function createTestProject(options = {}) {
  const {
    projectId = "test.project",
    externRoot = "../VBExtern",
    artifacts = {
      shared: { entry: "Generated/shared.js", hash: DEFAULT_ARTIFACT_HASH },
      modules: { entry: "Generated/modules.vbmodule.js", hash: DEFAULT_ARTIFACT_HASH },
      mcp: { entry: "Generated/mcp.js", hash: DEFAULT_ARTIFACT_HASH },
    },
    documentRoots = ["."],
    modules = [],
    typeMetadata = [],
    documentTypes = [],
    providers,
    extra,
  } = options;
  return {
    projectId,
    externRoot,
    artifacts,
    typeMetadata,
    documentRoots,
    modules: modules.map((module) => module && typeof module === "object" && !Array.isArray(module)
      ? {
        typeMetadata: [],
        export: {
          formatId: `${typeof module.id === "string" ? module.id : "module"}.runtime.bytes`,
          outputRoot: `Compiled/${typeof module.id === "string" ? module.id.replaceAll(".", "/") : "Runtime"}`,
          extension: ".bytes",
        },
        ...module,
      }
      : module),
    documentTypes,
    ...(providers === undefined ? {} : { providers }),
    ...(extra === undefined ? {} : extra),
  };
}

/**
 * 在 `directory` 下写入 `VisualBridge.vbproject`，返回定义、文本与实际路径。
 */
async function writeTestProject(directory, options = {}) {
  const project = createTestProject(options);
  // 与仓库惯例一致的序列化：两空格缩进 + 末尾换行。
  const text = `${JSON.stringify(project, undefined, 2)}\n`;
  const filePath = path.join(directory, PROJECT_FILE_NAME);
  await mkdir(directory, { recursive: true });
  await writeFile(filePath, text, "utf8");
  return { project, text, path: filePath };
}

module.exports = { createTestProject, writeTestProject };
