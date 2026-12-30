# Unity CLI 测试工具

这些脚本通过 Unity CLI 控制已打开的 Unity Editor，不直接启动 `Unity.exe`，也不传递 `-batchmode`。

```powershell
npm run test:unity:cli
npm run generate:unity:cli
npm run check:unity:cli
```

- `run-unity-cli.mjs` 负责打开 Editor、等待 Pipeline ready、执行命令和关闭本次启动的 Editor。
- `run-unity-tests.mjs` 在同一个 Editor 会话中运行 EditMode 和四域 Compiler Check，避免连续门禁之间重复启动 Editor。
- `run-editmode-tests.mjs` 调用 `unity command test run --mode editor`。现有 NUnit 语义套件仍保留在开发宿主中，由 CLI 负责发现和运行。
- `run-compilers.mjs` 在系统临时目录生成 C# 文件，通过 `unity command script run` 调用四域 Compiler。临时文件不进入 `UnityProject/Assets`。

可用 `VISUALBRIDGE_UNITY_CLI` 指定 Unity CLI 路径，`VISUALBRIDGE_UNITY_TEST_FILTER` 过滤 EditMode 测试，`VISUALBRIDGE_UNITY_TEST_TIMEOUT` 设置测试超时。
