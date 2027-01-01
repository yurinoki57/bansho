export type UserLoginInitial =
  | {
      readonly kind: "account";
      readonly requestId: string;
      readonly csrfToken: string;
      readonly expiredSession: boolean;
    }
  | {
      readonly kind: "ready";
      readonly displayName: string;
      readonly resourceOrigin: string;
      readonly requestId: string;
      readonly csrfToken: string;
      readonly authorizationRequestId: string;
      readonly expiredSession: boolean;
    }
  | {
      readonly kind: "expired";
      readonly displayName: string;
      readonly resourceOrigin: string;
    }
  | { readonly kind: "invalid" | "unavailable" };
export type LoginPhase =
  "ready" | "submitting" | "expired" | "invalid" | "unknown";
export interface LoginFields {
  readonly userId?: "required" | "format" | undefined;
  readonly password?: "required" | "format" | undefined;
}
