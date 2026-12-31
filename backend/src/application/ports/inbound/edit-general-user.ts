export interface EditGeneralUserInput {
  readonly sessionToken: string | undefined;
  readonly csrfToken: string | undefined;
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly expectedVersion: number;
}
export type EditGeneralUserResult =
  | {
      readonly kind: "updated";
      readonly user: {
        readonly id: string;
        readonly userId: string;
        readonly displayName: string;
        readonly version: number;
      };
    }
  | {
      readonly kind:
        | "invalid-input"
        | "not-authenticated"
        | "expired"
        | "invalid-request"
        | "not-found"
        | "user-id-conflict"
        | "version-conflict"
        | "unavailable"
        | "result-unknown";
    };
/**
 * 管理ユーザーが、一般ユーザーのログイン用ID・表示名の変更を依頼する窓口。
 * 不変UUIDと確認時の版、管理セッションと更新用CSRFを必要とし、資格情報の変更は含めない。
 * 版・ログイン用IDの競合と結果不明を区別し、結果不明では自動再送しない。
 */
export interface EditGeneralUser {
  readonly execute: (
    input: EditGeneralUserInput,
  ) => Promise<EditGeneralUserResult>;
}
