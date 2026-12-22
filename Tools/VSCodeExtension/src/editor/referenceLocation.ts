import { isUtf8 } from "node:buffer";
import type { ReferenceLocation } from "@visualbridge/core";

export function isProjectRelativePath(path: unknown): path is string {
  return typeof path === "string"
    && !/[\\:\u0000-\u001f\u007f]/u.test(path)
    && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

export function isReferenceLocation(value: unknown): value is ReferenceLocation {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const location = value as Partial<ReferenceLocation>;
  return typeof location.projectId === "string" && location.projectId.length > 0
    && typeof location.documentTypeId === "string" && location.documentTypeId.length > 0
    && isProjectRelativePath(location.path)
    && Object.values(location).every((field) => field === undefined || typeof field === "string");
}

// 除文档身份外的定位字段由目标模块完整解释，包含不认识或缺字段的请求。
export function hasElementTarget(location: ReferenceLocation): boolean {
  return Object.entries(location).some(([key, value]) => value !== undefined
    && key !== "projectId" && key !== "documentTypeId" && key !== "path" && key !== "documentId");
}

export function isTextPreview(bytes: Uint8Array): boolean {
  return isUtf8(bytes) && !bytes.some((byte) =>
    byte < 32 && byte !== 9 && byte !== 10 && byte !== 13);
}
