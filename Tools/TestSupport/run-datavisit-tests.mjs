import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const projects = [
  "Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj",
  "Packages/com.kyle.datavisit/Tests/DataVisit.Ledger.csproj",
  "Packages/com.kyle.datavisit/Tests/DataVisit.Envelope.csproj",
  "Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj",
];

for (const project of await collectProjects(path.join(repositoryRoot, "Tools", "RuntimeTypeMetadata", "Tests", "Fixtures"))) {
  await run("dotnet", ["build", project, "--configuration", "Release", "--nologo", "--verbosity", "quiet"], repositoryRoot);
}

for (const project of projects) {
  console.log(`[datavisit] running ${project}`);
  await run("dotnet", ["build", project, "--configuration", "Release", "--nologo", "--verbosity", "quiet"], repositoryRoot);
  const projectName = path.basename(project, ".csproj");
  const output = path.join(repositoryRoot, path.dirname(project), "bin", "Release", "net10.0", `${projectName}.dll`);
  await run("dotnet", [output], repositoryRoot);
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
