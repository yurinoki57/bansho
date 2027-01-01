import type { GeneralUserId } from "../../../domain/general-user";
export interface ConfirmGeneralUserDeleteInput {
  readonly operationId: string;
  readonly sessionHash: string;
  readonly actionHash: string;
  readonly id: GeneralUserId;
  readonly expectedVersion: number;
}
export type ConfirmGeneralUserDeleteResult = {
  readonly kind:
    | "deleted"
    | "not-authenticated"
    | "expired"
    | "invalid-request"
    | "not-found"
    | "version-conflict"
    | "unavailable"
    | "result-unknown";
};
/**
 * 確認した一般ユーザーだけを削除するため、管理更新の保護・不変ID・版を再検証する保存契約。
 * 削除・成功時のCSRF消費・管理セッション利用更新を同じ確定範囲とし、対象消失や版の競合を区別する。
 * 保存要求後の結果不明は削除成功や未削除を意味せず、自動再送の根拠にしない。
 */
export interface GeneralUserDeleteUnitOfWork {
  readonly confirm: (
    input: ConfirmGeneralUserDeleteInput,
  ) => Promise<ConfirmGeneralUserDeleteResult>;
}
