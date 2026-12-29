import type { ContentHash, DocumentId, DocumentTypeId, SourcePath } from "@visualbridge/kernel-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";

export interface DocumentDecodeIssue {
  readonly path: string;
  readonly message: string;
}

export interface DocumentCodec<TDocument> {
  readonly decode: (input: { readonly sourcePath: SourcePath; readonly text: string }) => Result<TDocument, readonly DocumentDecodeIssue[]>;
  readonly encode: (document: TDocument) => string;
}

export interface OperationRejection {
  readonly kind: "operationRejected";
  readonly code: string;
  readonly message: string;
}

export interface DocumentOperationPolicy<TDocument, TOperation> {
  readonly apply: (input: { readonly document: TDocument; readonly operation: TOperation }) => Result<TDocument, OperationRejection>;
}

export interface DocumentType<TDocument, TOperation> {
  readonly id: DocumentTypeId;
  readonly editor: string;
  readonly codec: DocumentCodec<TDocument>;
  readonly operations: DocumentOperationPolicy<TDocument, TOperation>;
}

export interface DocumentSnapshot<TDocument> {
  readonly documentId: DocumentId;
  readonly documentTypeId: DocumentTypeId;
  readonly sourcePath: SourcePath;
  readonly baseHash: ContentHash;
  readonly document: TDocument;
}

export class DocumentSession<TDocument, TOperation> {
  private constructor(
    private readonly type: DocumentType<TDocument, TOperation>,
    private readonly snapshotValue: DocumentSnapshot<TDocument>,
  ) {}

  public static open<TDocument, TOperation>(input: {
    readonly type: DocumentType<TDocument, TOperation>;
    readonly documentId: DocumentId;
    readonly sourcePath: SourcePath;
    readonly baseHash: ContentHash;
    readonly document: TDocument;
  }): DocumentSession<TDocument, TOperation> {
    return new DocumentSession(input.type, Object.freeze({
      documentId: input.documentId,
      documentTypeId: input.type.id,
      sourcePath: input.sourcePath,
      baseHash: input.baseHash,
      document: input.document,
    }));
  }

  public get snapshot(): DocumentSnapshot<TDocument> {
    return this.snapshotValue;
  }

  public apply(operation: TOperation): Result<DocumentSession<TDocument, TOperation>, OperationRejection> {
    const result = this.type.operations.apply({ document: this.snapshotValue.document, operation });
    return result.ok
      ? ok(DocumentSession.open({ ...this.snapshotValue, type: this.type, document: result.value }))
      : err(result.error);
  }

  public encode(): string {
    return this.type.codec.encode(this.snapshotValue.document);
  }
}

export class DocumentTypeRegistry {
  private readonly entries = new Map<DocumentTypeId, DocumentType<unknown, unknown>>();
  private frozen = false;

  public register<TDocument, TOperation>(type: DocumentType<TDocument, TOperation>): void {
    if (this.frozen) throw new Error("DocumentTypeRegistry is already frozen");
    if (this.entries.has(type.id)) throw new Error(`Document type '${type.id}' is already registered`);
    this.entries.set(type.id, type as DocumentType<unknown, unknown>);
  }

  public freeze(): void {
    this.frozen = true;
  }

  public get(documentTypeId: DocumentTypeId): DocumentType<unknown, unknown> {
    const type = this.entries.get(documentTypeId);
    if (type === undefined) throw new Error(`Document type '${documentTypeId}' is not registered`);
    return type;
  }

  public list(): readonly DocumentType<unknown, unknown>[] {
    return [...this.entries.values()];
  }
}
