import type { VisualBridgeAuthoringContracts as Wire, VisualBridgeEntity as Model, VisualBridgeEntityCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import {
  aliasIndex, authoringType, AuthoringError, checkedIndex, defaults, requireDefinition, requireItem,
  setField, strictParameters, validateProperties, type SemanticIssue,
} from "@visualbridge/form-module-v2";

export function entityAuthoring(id: string, catalogs: readonly Catalog.Root[]) {
  const entities = aliasIndex(catalogs.flatMap((catalog) => catalog.entityTypes));
  const components = aliasIndex(catalogs.flatMap((catalog) => catalog.componentTypes));
  const groups = aliasIndex(catalogs.flatMap((catalog) => catalog.componentGroups));
  return authoringType<Model.Root, Wire.EntityOperation>(id, "entity", {
    create(input) {
      const { documentId, entityTypeId, title } = strictParameters<{ documentId: string; entityTypeId: string; title?: string }>(
        input, { documentId: "id", entityTypeId: "id", title: "title" });
      const type = requireDefinition(entities, entityTypeId);
      return { formatVersion: 1, documentId, entityTypeId: type.id, title: title ?? "New Entity", properties: defaults(type.properties), components: [] };
    },
    validate(document) {
      const type = entities.get(document.entityTypeId);
      if (!type) return [{ path: "entityTypeId", code: "entity.unknownType", message: "未知实体类型 " + document.entityTypeId }];
      const issues: SemanticIssue[] = validateProperties(type.properties, document.properties, "properties");
      const seen = new Set<string>();
      const allowed = new Set(type.allowedComponentGroupIds.map((group) => groups.get(group)?.id));
      for (const item of document.components) {
        const path = "components." + item.id;
        if (seen.has(item.id)) issues.push({ path, code: "entity.duplicateId", message: "重复组件标识 " + item.id });
        seen.add(item.id);
        const definition = components.get(item.componentTypeId);
        if (!definition) {
          issues.push({ path, code: "entity.unknownComponent", message: "未知组件类型 " + item.componentTypeId });
          continue;
        }
        const group = groups.get(definition.groupId);
        if (!group || !allowed.has(group.id)) issues.push({ path, code: "entity.groupNotAllowed", message: "实体不允许组件组 " + definition.groupId });
        issues.push(...validateProperties(definition.properties, item.properties, path + ".properties"));
      }
      return issues;
    },
    mutate(document, command) {
      if (command.type === "entity.setTitle") return { ...document, title: command.title };
      if (command.type === "entity.setProperty") {
        const fields = requireDefinition(entities, document.entityTypeId).properties;
        return { ...document, properties: setField(fields, document.properties, command.propertyId, command.value) };
      }
      const items = [...document.components];
      if (command.type === "entity.addComponent") {
        const type = requireDefinition(components, command.componentTypeId);
        const index = checkedIndex(command.index ?? items.length, items.length);
        items.splice(index, 0, { id: command.componentId, componentTypeId: type.id, enabled: true, properties: defaults(type.properties) });
      } else {
        const current = requireItem(items, command.componentId);
        const index = items.indexOf(current);
        switch (command.type) {
          case "entity.renameComponent":
            items[index] = { ...current, id: command.newComponentId };
            break;
          case "entity.removeComponent":
            items.splice(index, 1);
            break;
          case "entity.duplicateComponent":
            items.splice(checkedIndex(command.index ?? index + 1, items.length), 0, { ...current, id: command.newComponentId });
            break;
          case "entity.moveComponent":
            items.splice(index, 1);
            items.splice(checkedIndex(command.index, items.length), 0, current);
            break;
          case "entity.setComponentEnabled":
            items[index] = { ...current, enabled: command.enabled };
            break;
          case "entity.setComponentProperty": {
            const definition = requireDefinition(components, current.componentTypeId);
            items[index] = { ...current, properties: setField(definition.properties, current.properties, command.propertyId, command.value) };
            break;
          }
        }
      }
      if (new Set(items.map((item) => item.id)).size !== items.length) throw new AuthoringError("entity.duplicateId", "组件标识冲突");
      return { ...document, components: items };
    },
  });
}
