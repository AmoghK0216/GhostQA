/** Narrow diagnostic repository contract; project persistence is introduced separately. */
export interface StorageContract {
  readonly sqliteVersion: string;
  verifyContract(): { readonly binding: true; readonly rollback: true; readonly foreignKeys: true; readonly readWrite: true };
  close(): void;
}
