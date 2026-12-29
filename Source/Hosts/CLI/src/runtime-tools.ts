import path from "node:path";
import type { JsonObject } from "@visualbridge/contracts-v2";
import type { McpToolResponse } from "@visualbridge/mcp-host-v2";
import {
  checkRuntimeDrift, discoverProjects, discoverRuntimes, RuntimeConnection, RuntimeFailure, sourceMappings,
} from "@visualbridge/adapters-v2";

export interface RuntimeToolsOptions {
  readonly discoveryDirectory?: string;
  readonly projectRoots?: readonly string[];
  readonly workspaceRoot?: string;
}

async function workspaceRoots(options: RuntimeToolsOptions) {
  if (options.projectRoots) return options.projectRoots;
  const root = options.workspaceRoot ?? process.env.VISUALBRIDGE_WORKSPACE ?? process.cwd();
  return (await discoverProjects(root)).map(marker => path.dirname(path.join(root, marker)));
}

const success = (data: JsonObject): McpToolResponse => ({ contractVersion: 2, status: "ok", data });

export async function executeRuntime(input: JsonObject, options: RuntimeToolsOptions = {}): Promise<McpToolResponse> {
  try {
    const { action, instanceId, documentTypeIds } = input;
    if (documentTypeIds !== undefined && (action !== "getSnapshot" || !Array.isArray(documentTypeIds) || !documentTypeIds.length
      || new Set(documentTypeIds).size !== documentTypeIds.length || documentTypeIds.some(value => typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value))))
      throw new RuntimeFailure("invalidRequest", "仅 getSnapshot 接受非空且无重复的 documentTypeIds");
    const instances = await discoverRuntimes(options.discoveryDirectory);
    if (action === "listInstances") {
      return success({ instances: instances.map(({ token: _token, ...instance }) => instance) });
    }
    if (typeof instanceId !== "string" || !/^(editor|player)-[0-9]+$/.test(instanceId)
      || (action !== "getSnapshot" && action !== "getDocumentSources")) throw new RuntimeFailure("invalidRequest");
    const matches = instances.filter(candidate => candidate.instanceId === instanceId);
    if (matches.length !== 1) throw new RuntimeFailure("runtime.instanceNotFound", instanceId);
    // 租约绑定连接。一个工具调用的读、释放始终在同一 socket 上完成。
    const client = new RuntimeConnection(matches[0]!);
    try {
      await client.ready;
      if (action === "getSnapshot") {
        const response = await client.request(action, documentTypeIds ? { documentTypeIds } : {});
        return success({ documents: response.documents as JsonObject[] });
      }
      await client.request("acquireLease");
      const sources = await client.request(action).then(reply => sourceMappings(reply.sources))
        .finally(() => client.request("releaseLease"));
      return success({ sources: await checkRuntimeDrift(sources, await workspaceRoots(options)) });
    } finally {
      client.close();
    }
  } catch (error) {
    return { contractVersion: 2, status: "error", error: {
      code: error instanceof RuntimeFailure ? error.code : "runtime.internalError",
      message: error instanceof Error ? error.message : String(error),
    } };
  }
}
