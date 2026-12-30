# 让 AI Agent 在当前项目安装 VisualBridge

把这份文件单独发给能访问目标工程、执行命令的 Agent，附上下面这句话即可。需要特定版本、模块或 MCP 时，在末尾注明。

> 请按本文在当前项目安装 VisualBridge，自动识别项目类型，执行安装和只读验收。保留已有配置与业务数据，最后列出实际改动、验证结果和未完成项。

## 1. 确定安装范围

以下步骤由 Agent 执行。先读目标项目的协作规范，检查工作区改动和已有安装。以用户指定的路径为准，默认使用当前项目。排除 `.git`、`Library`、`node_modules` 和构建缓存后，若仍有多个候选项目且无法确定目标，先请用户选定路径。

| 检测结果或用户要求 | 执行动作 |
| --- | --- |
| 默认安装 | 安装当前用户的 VS Code 扩展，检查或初始化 Authoring 工程 |
| 同一目录下有 `Assets/`、`Packages/manifest.json` 和 `ProjectSettings/ProjectVersion.txt` | 以该目录为 Unity 工程根，兼容时加装 Unity 包 |
| 已有 `VisualBridge.vbproject` | 沿用原路径、项目 ID、模块、Catalog 和构建流程，只补齐缺失项 |
| 用户指定仅装某个组件 | 只执行该组件及必要依赖的步骤，例如只装 VSIX 时不创建项目文件 |
| 用户要求内置模块或 MCP | 分别执行第 5、6 节。Agent 执行安装本身无需 MCP |

记录原有版本和待改文件，保留用户的未提交修改。相同版本且验证通过就跳过。遇到版本冲突、需覆盖已有配置或改变工作区信任时，保留现状并说明影响，继续其余独立步骤。不要自动升级 Unity、全局 Node.js 或替用户授予信任。

## 2. 取得同一版本的安装材料

优先使用项目锁定的版本或用户提供的可信离线目录。未指定版本时读取[稳定版清单](https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json)，一次安装只使用这一份清单。指定 tag 时用 `https://github.com/zh880517/VisualBridge/releases/download/<tag>/visualbridge-release.json`，把 `<tag>` 换成实际值。私有仓库使用已有的授权凭据，禁止把令牌写进 URL、项目文件或报告。

清单 `visualbridge-release.json` 的 `formatVersion` 应为 `1`。记录 `version` 和 `tag`，按 `assets[].kind` 选取所需文件。在线使用该项的 `url`，离线从清单所在目录读取 `fileName`。只接受普通文件名，下载到目标项目外的独立临时目录。**每个文件先核对 SHA-256，再解压、安装或执行。** 缺项、匹配不唯一或哈希不符时停止使用该资产，不混用其他版本。

```powershell
# $asset 是选定的清单项，$file 是已下载或离线文件的完整路径
$actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
if ("sha256:$actual" -cne $asset.sha256) { throw "校验失败 $file" }
```

**没有可用的 Release 时**，若可访问[源码仓库](https://github.com/zh880517/VisualBridge)，在目标工程外新建独立工具目录，检出项目指定的完整提交或发布标签。没有用户提供的版本时不要猜测提交，也不要把 `main` 当作稳定版本。本地构建产生的清单使用本地文件，记录实际提交，不使用清单推算出的在线下载地址。

```powershell
# <tag-or-commit> 必须替换成用户指定并核实过的实际值
git clone --no-checkout https://github.com/zh880517/VisualBridge.git VisualBridgeTools
Set-Location -LiteralPath ./VisualBridgeTools
git checkout --detach <tag-or-commit>
node --version
npm --version
```

确认 Node.js `26.13.1`、npm `11.20.0` 后，在该工具仓库根依次执行 `npm ci`、`npm run build:release`，从 `Products/Release/<version>/` 读取清单与同目录资产。每条命令成功后再继续。仅构建 MCP 时第二条用 `npm run build`。没有仓库权限和可用安装材料时，报告缺少的清单或具体文件。

## 3. 安装宿主

### VS Code

使用本地 VS Code `^1.105.1`。仅安装扩展无需另装 Node.js。使用 `code` 或指定的 `CODE_CLI`，在同一用户配置中先查版本。检查 `kind=vsix` 包内 `extension/package.json` 的 `publisher.name` 组合为 `kyl.visualbridge`，版本与清单一致。

```powershell
$cli = if ($env:CODE_CLI) { $env:CODE_CLI } else { 'code' }
& $cli --version
& $cli --list-extensions --show-versions
# $vsix 是已校验的 VSIX 绝对路径。仅在需要安装时执行
& $cli --install-extension $vsix
if ($LASTEXITCODE -ne 0) { throw 'VSIX 安装失败' }
& $cli --list-extensions --show-versions | Select-String '^kyl\.visualbridge@'
```

核对输出的版本。只有明确要求替换或重装时才追加 `--force`。找不到 CLI 时可使用 **Extensions: Install from VSIX...**，无法操作界面则报告待安装。VSIX 不放入目标项目。

### Unity

读取 `ProjectSettings/ProjectVersion.txt`。本版包最低要求 Unity `6000.7`，验证版本为 `6000.7.1f1`。匹配实际包的 `package.json` 及清单 `unityVersion`，旧版工程跳过 Unity 部分并报告原因。检查现有嵌入包和 `Packages/manifest.json` 的 `dependencies`，避免重复安装。新装时二选一。

- **使用发布包**。在临时目录安全解压 `kind=unityPackage`，拒绝越界路径和链接。核对 `com.kyle.visualbridge/package.json` 中的包名，再把整个包目录复制到尚不存在的 `Packages/com.kyle.visualbridge/`。确认没有多套一层目录。
- **项目使用 Git UPM 依赖**。先确认对应提交或标签包含 `Packages/com.kyle.visualbridge/package.json`。只合并 `dependencies` 下的 `com.kyle.visualbridge` 项，值为 `https://github.com/zh880517/VisualBridge.git?path=Packages/com.kyle.visualbridge#<revision>`。把 `<revision>` 换成已核实的完整提交或发布标签，保留其他依赖。

由目标版本的 Unity 解析依赖和更新锁文件。确认 Package Manager 能识别该包、Console 没有新增编译错误、**Project Settings / VisualBridge** 可用。不要手改 `.asset`、`.csproj` 或 `packages-lock.json`。没有可用 Editor 时只报告文件已落地，标记解析和编译待验证。

## 4. 让扩展识别项目

先检查已有入口。仅在新项目缺少入口时创建 `Config/VisualBridge.vbproject` 和 `VisualBridge/Generated/`。以下是可发现的空工程。把 `game.project` 换成目标项目唯一的稳定 ID，可从项目已有标识派生。使用 UTF-8、正斜杠和文件末尾换行。


```json visualbridge-schema=visualbridge-project.schema.json visualbridge-parser=project
{
  "projectId": "game.project",
  "externRoot": "../VisualBridge/Generated",
  "artifacts": {
    "shared": { "entry": "shared.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "modules": { "entry": "modules.vbmodule.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "mcp": { "entry": "mcp.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" }
  },
  "documentRoots": ["Config"],
  "modules": [],
  "documentTypes": []
}
```

默认布局中，`externRoot` 从 `Config/` 解析，`modules[].entry` 从 `VisualBridge/Generated/` 解析。文档根、匹配规则和 Catalog 路径按项目根填写，例如 `Config/Catalog/`。不要复制样例工程的业务数据、类型名或 ID。

用 VS Code 打开包含 `Config/` 和 `VisualBridge/` 的本地项目根。确认模块来源可信后，重载窗口，运行 **VisualBridge: Refresh Projects** 和 **VisualBridge: Open Project Settings**，核对实际路径与项目 ID。空工程没有可编辑文档是正常结果。仅能运行 CLI 时，分别报告扩展安装结果和界面待验证项。

## 5. 按需构建模块并接入业务数据

### 直接使用发布 Bundle

项目没有自己的 TypeScript 模块扩展时，优先下载清单中 `kind=module` 的 Bundle，不要为了四个内置领域复制整套源码。把每个文件复制到 `VisualBridge/Generated/`，并在 Project File 中声明相同的 `id`、文件名和清单中的 `sha256`。只下载 `documentTypes[].editor` 实际需要的领域，标准映射如下。

| Bundle 文件 | Project module ID | editor |
| --- | --- | --- |
| `modules.vbmodule.js` | `visualbridge.graph` | `graph` |
| `modules.vbmodule.js` | `visualbridge.entity` | `entity` |
| `modules.vbmodule.js` | `visualbridge.structured` | `structured` |
| `modules.vbmodule.js` | `visualbridge.table` | `table` |

复制前核对目标路径位于 `externRoot` 内，文件名与 `entry` 完全一致，且 Bundle 的 manifest ID 与 Project module ID 相同。已有项目扩展时不要覆盖最终 Bundle，改用下面的确定性 Builder 流程在空输出目录构建，再由项目流程审查替换。

已有工程优先执行项目自带的锁文件恢复和构建命令。新工程需要标准模块时，使用第 2 节的 Node.js 和 npm。在 `VisualBridge/Tools/` 保存校验通过的 `module-source`、`module-builder`、`module-sdk` 三个 tgz。首次在独立的 `VisualBridge/Modules/` 下创建内容为 `{"name":"visualbridge-project-modules","private":true}` 的 `package.json`，在该目录执行以下命令。将三个文件名换成清单里的实际文件名。已有相同依赖和锁文件时用 `npm ci` 代替首次安装。

```powershell
npm install --save-dev ../Tools/visualbridge-module-sources-2.0.0.tgz ../Tools/visualbridge-module-builder-2.0.0.tgz ../Tools/visualbridge-module-sdk-2.0.0.tgz
$builder = './node_modules/@visualbridge/module-builder/scripts/build.mjs'
$source = './node_modules/@visualbridge/module-sources'
node $builder --source-root $source --output ../Generated --no-distribute
node $builder --source-root $source --output ../Generated --no-distribute --check
```

以上命令仅用于全新的输出目录。Builder 会清除未列入本次构建的其他 `.vbmodule.js`。已有产物时先在独立空目录构建并检查，只合并确认需更新的文件。保留独立锁文件，不提交 `node_modules`。

检查 `module-build-manifest.json` 中四个模块的输出和哈希。仅将所需模块追加到 `modules`，例如 Graph 使用下列声明。其余标准模块将 `graph` 换为 `entity`、`structured` 或 `table`，各自选择独立的 `outputRoot`。如需固定 `hash`，使用**本次构建**对应的 `sha256` 字段。


```json visualbridge-schema=visualbridge-project.schema.json#/$defs/module
{
  "id": "visualbridge.graph",
  "typeMetadata": [],
  "export": { "formatId": "visualbridge.graph.runtime.bytes", "outputRoot": "Compiled/Graph", "extension": ".bytes" }
}
```

有真实业务定义时，按项目提供的 Catalog 和文件规则补齐 `documentTypes[]` 的 `id`、`editor`、`include`、`exclude` 和 `catalogs`。刷新项目，打开一个已有文档并运行 **Validate All Documents**。缺少 Catalog 或类型映射时列出缺项，保留空工程。Unity 不生成 Catalog。

仅在使用 Unity 离线编译且输入齐备时，核对 `ProjectSettings/VisualBridgeIntegration.json` 的 `authoringProject`、`catalogExports` 和 `compileOutputRoot`。在 **Tools / VisualBridge** 对已接入的领域先执行 **Generate** 再执行 **Check**，输出位于 `Library/VisualBridge/Compiled`。Table 的 Unity 编译仅支持 CSV 系列。

## 6. 按需连接 AI 宿主的 MCP

`mcp-sdk` 是开发依赖。运行 stdio 服务需要匹配版本的完整 CLI 工具目录，可复用第 2 节构建的源码仓库，保留依赖和构建产物。确认工程声明的模块可信后，按当前 AI 宿主的配置格式合并以下启动参数，保留其他服务。路径均替换为实际绝对路径，工作目录指向目标项目，避免指向工具仓库。

```text
{
  "mcpServers": {
    "visualbridge": {
      "command": "node",
      "args": ["D:/Tools/VisualBridgeTools/Source/Hosts/MCP/dist/main.js", "mcp"],
      "env": {
        "VISUALBRIDGE_WORKSPACE": "D:/Game",
        "VISUALBRIDGE_PROJECT_FILE": "Config/VisualBridge.vbproject"
      }
    }
  }
}
```

`VISUALBRIDGE_PROJECT_FILE` 使用相对工作区的路径。若宿主找不到要求的 Node.js，把 `command` 换成该版本可执行文件的完整路径。重启此服务，通过 MCP 客户端确认 `tools/list` 包含 `visualbridge_project`，再用以下参数调用它。核对 `status` 为 `ok` 且 `data.projectId` 与目标一致。不要通过写业务文件测试连通性。

```json visualbridge-schema=visualbridge-mcp-tools.schema.json#/$defs/visualbridge_project.input
{ "action": "read", "projectFile": "Config/VisualBridge.vbproject" }
```

## 7. 交付结果

分别报告 **VSIX、Unity 包、项目发现、模块与业务数据、MCP** 的状态，用“已验证、已安装待验证、已跳过、受阻”区分。附上版本或提交、修改文件、实际执行的检查及结果、剩余阻塞和解决办法。安装失败时仅撤回本次创建且未被他人修改的内容，按原记录恢复修改项。不要重置整个仓库、删除用户数据或卸载原有扩展。
