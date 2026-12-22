import { buildModule } from "@visualbridge/module-sdk/build";
import path from "node:path";
import assert from "node:assert/strict";

for (const marker of ["A1", "A2", "B2", "Dialogue"]) {
  const result = await buildModule({
    entry: marker === "Dialogue" ? "dialogue.ts" : "probe.ts",
    outfile: marker + ".vbmodule.js",
    webviews: { line: "webview.ts" },
    define: { PROBE_VERSION: JSON.stringify(marker) },
  });
  const inputs = result.inputs.map((file) => path.relative(process.cwd(), file));
  assert.ok(inputs.every((input) => !path.isAbsolute(input) && !input.startsWith("..")), inputs.join("\n"));
  assert.ok(inputs.includes("webview.ts"));
  console.log(marker, result.manifest.sdkVersion, result.hash, inputs.length, "个仓外输入文件");
}
