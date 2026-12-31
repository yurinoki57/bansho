import type { SessionState } from "../../../domain/auth-state";
import type { AdminActionTokenState } from "../../../domain/admin-action-token";
export type ObserveAdminActionResult =
  | {
      readonly kind: "observed";
      readonly session: SessionState;
      readonly accountExists: boolean;
      readonly now: number;
      readonly action: AdminActionTokenState | undefined;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "unavailable" };
/**
 * 管理更新を保護するため、セッションに結び付くCSRFトークンの発行と事前確認を保存先へ依頼する契約。
 * issueは有効な管理セッションへの発行と利用更新を確定して観測を返す。
 * observeは読取り専用であり、更新成功・トークン消費・利用期限更新を意味しない。
 */
export interface AdminActionRepository {
  readonly issue: (
    sessionHash: string,
    tokenHash: string,
  ) => Promise<ObserveAdminActionResult>;
  // 更新前の確認は読取り専用。成功の確定やトークン消費を意味しない。
  readonly observe: (
    sessionHash: string,
    tokenHash?: string,
  ) => Promise<ObserveAdminActionResult>;
}
