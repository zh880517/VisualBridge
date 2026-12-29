import type { VisualBridgeAuthoringContracts as Wire, VisualBridgeStructured as Model, VisualBridgeStructuredCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import { aliasIndex, authoringType, defaults, requireDefinition, setField, strictParameters, validateProperties } from "@visualbridge/form-module-v2";

export function structuredAuthoring(id: string, catalogs: readonly Catalog.Root[]) {
  const types = aliasIndex(catalogs.flatMap((catalog) => catalog.configTypes));
  const fields = () => requireDefinition(types, id).properties;
  return authoringType<Model.Root, Wire.StructuredOperation>(id, "structured", {
    create(input) {
      const { documentId } = strictParameters<{ documentId: string }>(input, { documentId: "id" });
      return { formatVersion: 1, documentId, properties: defaults(fields()) };
    },
    validate: (document) => validateProperties(fields(), document.properties, "properties"),
    mutate: (document, { fieldId, value }) => ({
      ...document, properties: setField(fields(), document.properties, fieldId, value),
    }),
  });
}
