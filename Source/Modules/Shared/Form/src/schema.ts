import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import type { VisualBridgeEntityCatalog, VisualBridgeGraphCatalog, VisualBridgeStructuredCatalog, VisualBridgeTableCatalog } from "@visualbridge/contracts-v2/generated";
import primitives from "@visualbridge/contracts-v2/Schema/visualbridge-primitives.schema.json" with { type: "json" };
import catalogSource from "@visualbridge/contracts-v2/Schema/visualbridge-catalog-source.schema.json" with { type: "json" };
import authoringContracts from "@visualbridge/contracts-v2/Schema/visualbridge-authoring-contracts.schema.json" with { type: "json" };
import entitySchema from "../../../Entity/schema/visualbridge-entity.schema.json" with { type: "json" };
import graphSchema from "../../../Graph/schema/visualbridge-graph.schema.json" with { type: "json" };
import structuredSchema from "../../../Structured/schema/visualbridge-structured.schema.json" with { type: "json" };
import entityCatalog from "../../../Entity/schema/visualbridge-entity-catalog.schema.json" with { type: "json" };
import graphCatalog from "../../../Graph/schema/visualbridge-graph-catalog.schema.json" with { type: "json" };
import structuredCatalog from "../../../Structured/schema/visualbridge-structured-catalog.schema.json" with { type: "json" };
import tableCatalog from "../../../Table/schema/visualbridge-table-catalog.schema.json" with { type: "json" };
const schemas = [primitives, catalogSource, authoringContracts, entitySchema, graphSchema, structuredSchema, entityCatalog, graphCatalog, structuredCatalog, tableCatalog] as Record<string, unknown>[];
const compiler = new Ajv2020({ strict: false, strictNumbers: true, ownProperties: true, schemas });
const validators = new Map<string, ValidateFunction>();

export interface SemanticIssue { readonly path: string; readonly code: string; readonly message: string }
export class AuthoringError extends Error {
  public constructor(public readonly code: string, message: string) { super(message); }
}

export function schemaIssues(schema: string, value: unknown): SemanticIssue[] {
  let validator = validators.get(schema);
  if (!validator) {
    const [name, fragment] = schema.split("#");
    const uri = "https://visualbridge.dev/schema/visualbridge-" + name + ".schema.json" + (fragment ? "#" + fragment : "");
    validator = compiler.getSchema(uri);
    if (!validator) throw new Error("Schema 未登记 " + schema);
    validators.set(schema, validator);
  }
  if (validator(value)) return [];
  return (validator.errors ?? []).map((issue) => ({
    path: issue.instancePath || "$", code: "schema." + issue.keyword, message: issue.message ?? issue.keyword,
  }));
}

export function requireSchema<T>(schema: string, value: unknown): T {
  const failure = schemaIssues(schema, value)[0];
  if (failure) throw new AuthoringError(failure.code, schema + " " + failure.path + " " + failure.message);
  return value as T;
}

export type Catalogs = {
  graph: VisualBridgeGraphCatalog.Root;
  entity: VisualBridgeEntityCatalog.Root;
  structured: VisualBridgeStructuredCatalog.Root;
  table: VisualBridgeTableCatalog.Root;
};
export function parseCatalog<E extends keyof Catalogs>(editor: E, text: string): Catalogs[E] {
  return requireSchema<Catalogs[E]>(editor + "-catalog", JSON.parse(text));
}
