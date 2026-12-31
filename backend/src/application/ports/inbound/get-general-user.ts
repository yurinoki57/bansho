export type GetGeneralUserResult =
  | {
      readonly kind: "found";
      readonly user: {
        readonly id: string;
        readonly userId: string;
        readonly displayName: string;
        readonly version: number;
      };
    }
  | {
      readonly kind:
        | "invalid-input"
        | "not-authenticated"
        | "expired"
        | "not-found"
        | "unavailable";
    };
/**
 * 編集・削除の対象確認のため、管理セッションと不変UUIDを渡して一般ユーザーの現在値と版を得る窓口。
 * 資格情報は返さず、対象消失と認証不成立・確認不能を区別する。
 */
export interface GetGeneralUser {
  readonly execute: (input: {
    readonly sessionToken: string | undefined;
    readonly id: string;
  }) => Promise<GetGeneralUserResult>;
}
