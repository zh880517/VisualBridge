import { MODULE_API_VERSION, type ModuleRegistration } from "@visualbridge/module-sdk";
import { lineEditor } from "./line";

declare const PROBE_VERSION: string;

export const manifest = {
  id: "isolation.probe",
  version: PROBE_VERSION === "B2" ? "2.0.0" : "1.0.0",
  apiVersion: MODULE_API_VERSION,
  editors: ["probe", "second"],
};

export function activate(): ModuleRegistration {
  return {
    editors: [
      {
        ...lineEditor("probe", PROBE_VERSION),
        debug: {
          categories: ["probe"],
          onRecord: (record) => ({ marker: PROBE_VERSION, seq: record.seq }),
        },
      },
      lineEditor("second", PROBE_VERSION + "-second"),
    ],
  };
}
