import type { GeneralLogoutState } from "../../../domain/general-logout";
export type LogoutObservation =
  | {
      readonly kind: "observed";
      readonly operation: GeneralLogoutState;
      readonly now: number;
      readonly targetExists: boolean;
    }
  | { readonly kind: "missing" }
  | { readonly kind: "unavailable" };
export interface CreateLogoutInput {
  readonly id: string;
  readonly source:
    | { readonly kind: "session"; readonly hash: string }
    | {
        readonly kind: "access";
        readonly hash: string;
        readonly clientId: string;
        readonly audience: string;
      };
  readonly rpProofHash: string | null;
  readonly stateHash: string | null;
  readonly clientId: string | null;
  readonly registrationHash: string | null;
  readonly redirectUri: string | null;
}
/**
 * 一般ログアウトの対象を準備時に固定し、親の終了と結果保持を同じ保存確定にする契約。
 * 操作証明と現在対象を確定時にも再検証し、親削除後にも結果を観測できる。
 * unavailableには応答消失を含むため、呼出側は新しい操作で再送せず同じIDの結果を照会する。
 */
export interface GeneralLogoutUnitOfWork {
  readonly create: (input: CreateLogoutInput) => Promise<LogoutObservation>;
  readonly find: (id: string) => Promise<LogoutObservation>;
  readonly findState: (stateHash: string) => Promise<LogoutObservation>;
  readonly bindBrowser: (input: {
    readonly id: string;
    readonly targetHash: string | undefined;
    readonly browserHash: string;
    readonly csrfHash: string;
  }) => Promise<
    LogoutObservation | { readonly kind: "target-changed" | "expired-request" }
  >;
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
  readonly complete: (input: {
    readonly id: string;
    readonly rpProofHash: string;
    readonly clientId: string;
  }) => Promise<LogoutObservation>;
}
