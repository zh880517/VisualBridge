import { MODULE_RUNTIME_API_VERSION } from "@visualbridge/module-runtime";

export * from "@visualbridge/module-runtime";

export const manifest = {
  kind: "shared-runtime" as const,
  protocolVersion: 2,
  runtimeApiVersion: MODULE_RUNTIME_API_VERSION,
  buildId: "local",
};
