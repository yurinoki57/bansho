import type { GeneralUser } from "../../../domain/general-user";
export interface ConfirmGeneralUserCreateInput {
  readonly operationId: string;
  readonly sessionHash: string;
  readonly actionHash: string;
  readonly user: GeneralUser;
}
export type ConfirmGeneralUserCreateResult =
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
        | "not-authenticated"
        | "expired"
        | "invalid-request"
        | "user-id-conflict"
        | "unavailable"
        | "result-unknown";
    };
/**
 * 一般ユーザーの追加を、管理権限と更新用CSRFの最新状態を再検証して保存するための契約。
 * ユーザー作成・成功時のトークン消費・管理セッション利用更新を同じ確定範囲とし、IDの重複では作成しない。
 * result-unknownは保存要求後の成否を確認できない状態で、未作成や安全な再送を保証しない。
 */
export interface GeneralUserCreateUnitOfWork {
  readonly confirm: (
    input: ConfirmGeneralUserCreateInput,
  ) => Promise<ConfirmGeneralUserCreateResult>;
}
