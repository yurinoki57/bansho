import type { Entry } from "../../../domain/app-registry";
interface Fields {
  browserContinuation?: boolean | null | undefined;
  sessionPolicy?: Entry["client"]["sessionPolicy"] | null;
  defaultMaxAge?: number | null | undefined;
  displayName: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
}
export type Change = { operationId: string; expectedVersion: number } & (
  | ({ method: "POST"; resourceOrigin: string } & Fields)
  | ({ method: "PATCH"; clientId: string } & Fields)
  | { method: "DELETE"; clientId: string }
);
/** 管理セッションで一覧を読み、変更成功時だけ確定値と初回Secretを返す。 */
export interface ManageApps {
  execute(input: {
    sessionToken: string | undefined;
    csrfToken: string | undefined;
    change?: Change;
  }): Promise<
    | { kind: "list"; revision: number; entries: readonly Entry[] }
    | { kind: "created"; entry: Entry; secret: string }
    | { kind: "updated"; entry: Entry }
    | {
        kind:
          | "deleted"
          | "invalid-input"
          | "not-found"
          | "conflict"
          | "not-authenticated"
          | "expired"
          | "registry-unavailable"
          | "unavailable"
          | "invalid-request"
          | "unknown";
      }
  >;
}
