export type AccessResult =
  | {
      readonly kind: "ok";
      readonly user: {
        readonly id: string;
        readonly userId: string;
        readonly displayName: string;
        readonly version: number;
      };
      readonly suspended: boolean;
      readonly registryVersion: string;
      readonly apps: readonly {
        readonly clientId: string;
        readonly displayName: string;
        readonly allowed: boolean;
      }[];
    }
  | {
      readonly kind:
        | "not-authenticated"
        | "expired"
        | "invalid-input"
        | "invalid-request"
        | "not-found"
        | "unavailable"
        | "version-conflict"
        | "result-unknown";
    };
interface Target {
  readonly sessionToken: string | undefined;
  readonly id: string;
}
/** 管理画面で対象と現在の許可を確認し、変更時の競合検出に使う両方の版を取得する。 */
export interface GetAppAccess {
  execute(input: Target): Promise<AccessResult>;
}
/** 管理者が確認した利用者と登録集合に対してのみ許可と停止状態を一括変更する。結果不明では再送しない。 */
export interface PutAppAccess {
  execute(
    input: Target & {
      readonly csrfToken: string | undefined;
      readonly registryVersion: string;
      readonly expectedVersion: number;
      readonly suspended: boolean;
      readonly allowedClientIds: readonly string[];
    },
  ): Promise<AccessResult>;
}
