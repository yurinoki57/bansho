export interface ProfileChange {
  readonly sessionToken: string;
  readonly version: number;
  readonly displayName: string;
}
export type ProfileResult =
  | { readonly kind: "saved"; readonly displayName: string }
  | { readonly kind: "invalid" | "expired" | "conflict" | "unavailable" };
/** 変更できる属性は表示名だけ。対象ユーザーを入力から指定させない。 */
export interface UpdateProfile {
  readonly execute: (input: ProfileChange) => Promise<ProfileResult>;
}
