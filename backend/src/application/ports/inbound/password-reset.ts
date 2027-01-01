/** 本人や送信可否を開示せず受け付ける。配信は応答を待たせず完了させる。 */
export interface RequestReset {
  execute(
    previous: string,
    userId: string,
    source: string,
  ): Promise<{ token: string; delivery: Promise<void> } | undefined>;
}
/** 申請したブラウザーで正しいコードを一度だけ変更用の証明に交換する。 */
export interface VerifyReset {
  execute(
    token: string,
    code: string,
  ): Promise<"wrong" | "expired" | { token: string }>;
}
/** 確認した本人のパスワードを変更し、同時に全端末の一般セッションを失効させる。 */
export interface CompleteReset {
  execute(
    token: string,
    password: string,
  ): Promise<"invalid" | "expired" | "same" | "done" | "unavailable">;
}
