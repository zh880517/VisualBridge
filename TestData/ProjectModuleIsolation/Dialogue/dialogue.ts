import { MODULE_API_VERSION, type ModuleRegistration } from "@visualbridge/module-sdk";
import { lineEditor } from "./line";

export const manifest = {
  id: "isolation.dialogue",
  version: "1.0.0",
  apiVersion: MODULE_API_VERSION,
  editors: ["dialogue"],
};

export function activate(): ModuleRegistration {
  return { editors: [lineEditor("dialogue", "Dialogue")] };
}
