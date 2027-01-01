import type { AdminLogoutState } from "../../../domain/admin-logout";
export type AdminLogoutObservation =
  | {
      readonly kind: "observed";
      readonly operation: AdminLogoutState;
      readonly now: number;
      readonly targetExists: boolean;
      readonly userId: string | null;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "unavailable" };
/**
 * 管理セッションだけの条件付き削除と結果保持を同じ確定にする保存契約。
 * 準備時の管理対象と実行時のCookie・専用証明を照合し、管理action tokenは親の削除とともに破棄する。
 * 応答消失をunavailableとして返し、同じ操作IDによる結果観測を可能にする。一般状態は扱わない。
 */
export interface AdminLogoutUnitOfWork {
  readonly prepare: (input: {
    readonly id: string;
    readonly targetHash: string;
    readonly browserHash: string;
    readonly csrfHash: string;
  }) => Promise<AdminLogoutObservation>;
  readonly find: (id: string) => Promise<AdminLogoutObservation>;
  readonly end: (input: {
    readonly id: string;
    readonly browserHash: string;
    readonly csrfHash: string;
    readonly currentHash: string | undefined;
    readonly decisionId: string;
  }) => Promise<{
    readonly kind:
      | "ended"
      | "invalid-request"
      | "expired-request"
      | "target-changed"
      | "unavailable";
  }>;
  readonly cancel: (input: {
    readonly id: string;
    readonly browserHash: string;
    readonly csrfHash: string;
  }) => Promise<{
    readonly kind: "cancelled" | "invalid-request" | "unavailable";
  }>;
}
