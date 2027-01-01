import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const projects = [
  "Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj",
  "Packages/com.kyle.datavisit/Tests/DataVisit.Ledger.csproj",
  "Packages/com.kyle.datavisit/Tests/DataVisit.Envelope.csproj",
  "Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj",
];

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
