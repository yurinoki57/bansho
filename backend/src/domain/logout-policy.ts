/** 区分ごとに独立したログアウト操作の実行期限と、終了後の結果を照会できる保持期間。 */
export const LOGOUT_POLICY = Object.freeze({
  execution: 600_000,
  retention: 86_400_000,
});
