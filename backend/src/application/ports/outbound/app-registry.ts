import type { Catalog } from "../../../domain/app-registry";
/** 登録の整合性を確認し、版・認証・一回性を再検証して権限と一括保存する。確定できない場合はunknownを返す。 */
export interface RegistryStore {
  read(): Promise<Catalog | undefined>;
  save(input: {
    catalog: Catalog;
    operationId: string;
    attempt: string;
    sessionHash: string;
    actionHash: string;
    created: string | null;
    removed: string | null;
    changed: string;
  }): Promise<
    | "saved"
    | "conflict"
    | "expired"
    | "not-authenticated"
    | "invalid-request"
    | "unavailable"
    | "unknown"
  >;
}
