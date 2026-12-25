# VisualBridge Node CLI

Node CLI 通过 Unity CLI 调用 Unity Editor 中的 `visualbridge.config_export` 命令。导出字节先在临时目录校验事件协议和 SHA-256，再使用 NodeHost 的 Project Transaction 原子写入目标目录。

## 构建

```powershell
npm run build --workspace @visualbridge/cli
```

## 导出整个模块

```powershell
node Tools/VisualBridgeCli/dist/cli.js export `
  --project D:\Game `
  --module visualbridge.structured `
  --out D:\Game\Build\Config
```

## 导出指定文件

```powershell
node Tools/VisualBridgeCli/dist/cli.js export `
  --project D:\Game `
  --module visualbridge.structured `
  --file VisualBridgeAuthoring/Config/Game.gamesettings `
  --out D:\Game\Build\Config
```

`--file` 和 `--id` 不能同时使用。省略两者表示导出模块中的全部配置。`--extension .bytes` 可以为输出文件替换扩展名，省略时保留源文件相对路径和扩展名。
