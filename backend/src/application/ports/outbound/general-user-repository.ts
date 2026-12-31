import type { GeneralUser, GeneralUserId } from "../../../domain/general-user";
export type FindGeneralUserResult =
  | { readonly kind: "found"; readonly user: GeneralUser }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };
/**
 * 編集・削除のDomain判断に必要な一般ユーザーを、不変IDで復元するための契約。
 * 資格情報を含むモデルを返すため、公開項目だけを取得するQueriesとは役割を分ける。
 * 対象不在と復元・取得の確認不能を区別し、変更の保存や確定は別の操作契約へ委ねる。
 */
export interface GeneralUserRepository {
  readonly find: (id: GeneralUserId) => Promise<FindGeneralUserResult>;
}
