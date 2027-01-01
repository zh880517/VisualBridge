import { spawn } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const projects = [
  "Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj",
  "Packages/com.kyle.datavisit/Tests/DataVisit.Ledger.csproj",
  "Packages/com.kyle.datavisit/Tests/DataVisit.Envelope.csproj",
  "Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj",
];

try {
  for (const project of await collectProjects(path.join(repositoryRoot, "Tools", "RuntimeTypeMetadata", "Tests", "Fixtures"))) {
    await run("dotnet", ["build", project, "--configuration", "Release", "--nologo", "--verbosity", "quiet"], repositoryRoot);
  }

  for (const project of projects) {
    console.log(`[datavisit] running ${project}`);
    await run("dotnet", ["build", project, "--configuration", "Release", "--nologo", "--verbosity", "quiet"], repositoryRoot);
    await run("dotnet", ["run", "--project", project, "--configuration", "Release", "--no-build", "--no-restore"], repositoryRoot);
  }
} finally {
  await cleanupBuildOutputs();
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${signal ?? code}`)));
  });
}

async function collectProjects(directory) {
  const projects = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) projects.push(...await collectProjects(absolute));
    else if (entry.name.endsWith(".csproj")) projects.push(absolute);
  }
  return projects.sort((left, right) => left.localeCompare(right));
}

async function cleanupBuildOutputs() {
  const roots = [
    path.join(repositoryRoot, "Packages", "com.kyle.datavisit", "Tests"),
    path.join(repositoryRoot, "Tools", "Metadata"),
    path.join(repositoryRoot, "Tools", "RuntimeTypeMetadata"),
  ];
  for (const root of roots) {
    await removeBuildDirectories(root);
  }
}

async function removeBuildDirectories(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const child = path.join(directory, entry.name);
    if (entry.name === "bin" || entry.name === "obj") {
      await rm(child, { recursive: true, force: true });
      await rm(`${child}.meta`, { force: true });
      continue;
    }
    await removeBuildDirectories(child);
  }
}
