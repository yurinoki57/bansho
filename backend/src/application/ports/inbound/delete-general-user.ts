export interface DeleteGeneralUserInput {
  readonly sessionToken: string | undefined;
  readonly csrfToken: string | undefined;
  readonly id: string;
  readonly expectedVersion: number;
}
export type DeleteGeneralUserResult = {
  readonly kind:
    | "deleted"
    | "invalid-input"
    | "not-authenticated"
    | "expired"
    | "invalid-request"
    | "not-found"
    | "version-conflict"
    | "unavailable"
    | "result-unknown";
};
/**
 * 管理ユーザーが、確認した一般ユーザーの削除を依頼する窓口。
 * idは不変UUID、expectedVersionは確認時の版であり、管理セッションと更新用CSRFを伴って渡す。
 * 対象消失・版の競合・結果不明を削除成功と区別し、結果不明では自動再送しない。
 */
export interface DeleteGeneralUser {
  readonly execute: (
    input: DeleteGeneralUserInput,
  ) => Promise<DeleteGeneralUserResult>;
}
