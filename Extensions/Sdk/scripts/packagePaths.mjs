import path from "node:path";

// 声明、运行时及随包源码都只允许指向 tgz 内部的 Core 与 Protocol。
export function rewritePackagePaths(original, emittedFile, distRoot) {
  return original
    .replace(/(["'])@visualbridge\/core\1/gu, () => `"${specifierFrom(emittedFile, path.join(distRoot, "core", "index"))}"`)
    .replace(
      /(["'])(?:\.\.\/)+Src\/Protocol\/Generated\/contracts\1/gu,
      () => `"${specifierFrom(emittedFile, path.join(distRoot, "protocol", "contracts"))}"`,
    );
}

function specifierFrom(fromFile, toFile) {
  const relative = path.relative(path.dirname(fromFile), toFile).split(path.sep).join("/");
  return relative.startsWith(".") ? relative : `./${relative}`;
}
