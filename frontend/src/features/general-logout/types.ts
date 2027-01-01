export type LogoutPhase =
  | "confirm"
  | "pending"
  | "complete"
  | "op-ended"
  | "absent"
  | "invalid"
  | "expired"
  | "changed"
  | "unknown"
  | "unavailable"
  | "partial"
  | "remaining";
export interface GeneralLogoutOperation {
  readonly operationId: string;
  readonly csrfToken: string;
  readonly state: string;
  readonly userId: string;
  readonly displayName: string;
  readonly resourceOrigin: string;
  readonly rpBound: boolean;
}
export type GeneralLogoutInitial =
  | {
      readonly kind: "op";
      readonly operation: GeneralLogoutOperation;
      readonly alreadyEnded: boolean;
    }
  | {
      readonly kind: "rp";
      readonly phase: LogoutPhase;
      readonly state: string;
      readonly csrfToken: string;
      readonly issuer: string;
      readonly resourceOrigin: string;
    }
  | { readonly kind: "error"; readonly phase: LogoutPhase };
export type GeneralLogoutResult = {
  readonly kind: LogoutPhase | "prepared" | "cancelled" | "ended" | "signout";
  readonly next?: string | null;
};
