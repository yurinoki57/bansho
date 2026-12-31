/** 許可は登録されたアプリごとに一つだけ。停止中も解除後に使う許可の集合は独立に編集できる。 */
export function validGrants(
  ids: readonly string[],
  registered: readonly string[],
): boolean {
  return (
    new Set(ids).size === ids.length &&
    ids.every((id) => registered.includes(id))
  );
}
