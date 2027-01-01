import type { GeneralUser } from "../../../domain/general-user";
export interface ConfirmGeneralUserEditInput {
  readonly operationId: string;
  readonly sessionHash: string;
  readonly actionHash: string;
  readonly expectedVersion: number;
  readonly user: GeneralUser;
}
export type ConfirmGeneralUserEditResult =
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
 * 一般ユーザーの属性変更を、管理更新の保護と確認時の版を再検証して確定するための契約。
 * 不変IDと資格情報を維持し、変更・成功時のCSRF消費・管理セッション利用更新を原子的に行う。
 * 版やログイン用IDの競合を区別し、保存要求後の結果不明を未更新として自動再送しない。
 */
export interface GeneralUserEditUnitOfWork {
  readonly confirm: (
    input: ConfirmGeneralUserEditInput,
  ) => Promise<ConfirmGeneralUserEditResult>;
}
