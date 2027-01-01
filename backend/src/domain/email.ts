/** 確認メールの短い有効期間と、本人・宛先ごとの送信枠。保存時にも同じ境界で判定する。 */
export const EMAIL_POLICY = {
  ttl: 600000,
  attempts: 5,
  interval: 60000,
  window: 3600000,
  sends: 5,
} as const;
/** 単一のASCIIメールボックスだけを扱い、配送用のローカル部の大小文字は保持する。 */
export function emailAddress(value: string): string | undefined {
  const [local, domain] = value.split("@");
  if (
    !local ||
    !domain ||
    value.length > 254 ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.includes("..") ||
    !/^[-A-Za-z0-9_+.%']*[A-Za-z0-9_+%'-]@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/u.test(
      value,
    )
  ) {
    return undefined;
  }
  return local + "@" + domain.toLowerCase();
}
