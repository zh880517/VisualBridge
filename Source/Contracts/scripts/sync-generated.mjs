import { mkdir, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(packageRoot, "../..");
const source = path.join(repositoryRoot, "Products", "Generated", "Protocol", "contracts.d.ts");
const target = path.join(packageRoot, "dist", "generated", "contracts.d.ts");
await mkdir(path.dirname(target), { recursive: true });
await copyFile(source, target);
