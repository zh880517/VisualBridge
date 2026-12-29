import type { ContentHash, DocumentTypeId, SourcePath } from "@visualbridge/kernel-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";

export type CatalogStatus = "current" | "stale" | "invalid";

export interface CatalogSource {
  readonly providerId: string;
  readonly typeName: string;
  readonly sourcePath: SourcePath;
  readonly sourceHash: ContentHash;
  readonly currentHash: ContentHash;
}

export interface CatalogDocumentType {
  readonly id: DocumentTypeId;
  readonly title: string;
  readonly entries: readonly Readonly<Record<string, unknown>>[];
}

export interface CatalogRecord {
  readonly id: string;
  readonly documentTypeId: DocumentTypeId;
  readonly source: CatalogSource;
  readonly status: CatalogStatus;
  readonly documentType: CatalogDocumentType;
}

export interface CatalogRegistrationFailure {
  readonly kind: "catalogRegistrationRejected";
  readonly code: "duplicateCatalog" | "sourceHashMismatch";
  readonly message: string;
}

export class CatalogRegistry {
  private readonly records = new Map<string, CatalogRecord>();
  private frozen = false;

  public register(record: CatalogRecord): Result<void, CatalogRegistrationFailure> {
    if (this.frozen) throw new Error("CatalogRegistry is already frozen");
    if (this.records.has(record.id)) return err({ kind: "catalogRegistrationRejected", code: "duplicateCatalog", message: `Catalog '${record.id}' is already registered` });
    if (record.source.sourceHash !== record.source.currentHash) return err({ kind: "catalogRegistrationRejected", code: "sourceHashMismatch", message: `Catalog '${record.id}' source hash is stale` });
    this.records.set(record.id, Object.freeze(record));
    return ok(undefined);
  }

  public freeze(): void { this.frozen = true; }

  public get(id: string): CatalogRecord {
    const record = this.records.get(id);
    if (record === undefined) throw new Error(`Catalog '${id}' is not registered`);
    return record;
  }

  public list(): readonly CatalogRecord[] { return [...this.records.values()]; }
}

export const catalogStatus = (sourceHash: ContentHash, currentHash: ContentHash): CatalogStatus => sourceHash === currentHash ? "current" : "stale";
