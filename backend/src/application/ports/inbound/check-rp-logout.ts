export type CheckRpLogoutResult =
  | {
      readonly kind: "observed";
      readonly status: "prepared" | "ended" | "complete" | "cancelled";
      readonly targetMatches: boolean;
      readonly expiresAt: number;
    }
  | {
      readonly kind:
        | "invalid-client"
        | "invalid-request"
        | "expired-request"
        | "unavailable";
    };
/** RP接続が状態を推測せずに、同じ操作のOP終了と現在RPの対応を確認する窓口。client認証と操作証明の両方を要求し、任意のユーザー・セッション照会や終了権限へ流用しない。 */
export interface CheckRpLogout {
  readonly execute: (input: {
    readonly requestOrigin: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly operationId: string;
    readonly browserProof: string;
    readonly state: string;
    readonly accessToken: string | undefined;
  }) => Promise<CheckRpLogoutResult>;
}
