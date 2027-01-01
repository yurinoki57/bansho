export interface AccessSnapshot {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly version: number;
  readonly suspended: boolean;
  readonly allowed: readonly string[];
}
/** 不変IDで対象と許可を同じ時点から読み、対象消失と参照不能を区別する。 */
export interface AppAccessQueries {
  find(
    id: string,
  ): Promise<
    | { readonly kind: "found"; readonly value: AccessSnapshot }
    | { readonly kind: "not-found" | "unavailable" }
  >;
}
/** 保存時にも管理認証と版を照合し、許可差分・停止時の全親失効・操作トークン消費を一括確定する。 */
export interface AppAccessUnitOfWork {
  confirm(input: {
    readonly id: string;
    readonly expectedVersion: number;
    readonly registryRevision?: number;
    readonly suspended: boolean;
    readonly grants: readonly {
      readonly clientId: string;
      readonly grantId: string;
    }[];
    readonly sessionHash: string;
    readonly actionHash: string;
    readonly operationId: string;
  }): Promise<
    | { readonly kind: "saved"; readonly value: AccessSnapshot }
    | {
        readonly kind:
          | "not-found"
          | "invalid-request"
          | "not-authenticated"
          | "expired"
          | "unavailable"
          | "version-conflict"
          | "result-unknown";
      }
  >;
}
