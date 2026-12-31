export interface CreateGeneralUserInput {
  readonly sessionToken: string | undefined;
  readonly csrfToken: string | undefined;
  readonly userId: string;
  readonly displayName: string;
  readonly password: string;
}
export type CreateGeneralUserResult =
  | {
      readonly kind: "created";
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
        | "user-id-conflict"
        | "unavailable"
        | "result-unknown";
    };
/**
 * 管理ユーザーが、ログイン用ID・表示名・初期パスワードを指定して一般ユーザーの追加を依頼する窓口。
 * 管理セッションと更新用CSRFを必要とし、成功時は資格情報を含まない公開項目を返す。
 * result-unknownは作成の成否を確認できない状態であり、未作成とみなして自動再送しない。
 */
export interface CreateGeneralUser {
  readonly execute: (
    input: CreateGeneralUserInput,
  ) => Promise<CreateGeneralUserResult>;
}
