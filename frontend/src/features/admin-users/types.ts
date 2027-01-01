export interface ListedUser {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly version: number;
}
export type UserListState =
  | { readonly kind: "ready"; readonly users: readonly ListedUser[] }
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "checking" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "missing" }
  | { readonly kind: "expired" };

export type ListNotice =
  | { readonly kind: "access" }
  | { readonly kind: "created"; readonly user: ListedUser }
  | { readonly kind: "updated"; readonly user: ListedUser }
  | { readonly kind: "deleted"; readonly user: ListedUser }
  | { readonly kind: "unknown"; readonly operation?: "edit" | "delete" };
