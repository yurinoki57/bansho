export type CheckOidcAvailabilityResult = {
  readonly kind: "available" | "unavailable";
};
/**
 * 一般認証の入力を受け付ける前に、要求OriginでOIDCを提供できるか確認する窓口。
 * availableは提供設定と実装状態の成立を表し、ユーザーの認証成功を意味しない。
 */
export interface CheckOidcAvailability {
  readonly execute: (input: {
    readonly requestOrigin: string;
  }) => Promise<CheckOidcAvailabilityResult>;
}
