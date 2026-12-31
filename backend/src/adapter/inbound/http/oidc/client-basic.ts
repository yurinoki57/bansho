/** RFC6749のBasicはusername/passwordをform符号化してからBase64化する。曖昧な併記を拒否する。 */
export function readOidcBasic(
  value: string | null,
): { readonly clientId: string; readonly secret: string } | undefined {
  if (value === null || value.length > 4096) {
    return undefined;
  }
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/iu.exec(value);
  if (!match?.[1]) {
    return undefined;
  }
  try {
    const bytes = Buffer.from(match[1], "base64");
    if (bytes.toString("base64") !== match[1]) {
      return undefined;
    }
    const text = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes),
      colon = text.indexOf(":");
    if (colon < 0) {
      return undefined;
    }
    const decode = (v: string): string =>
      decodeURIComponent(v.replace(/\+/gu, " "));
    const clientId = decode(text.slice(0, colon)),
      secret = decode(text.slice(colon + 1));
    return clientId.length > 0 && secret.length > 0
      ? { clientId, secret }
      : undefined;
  } catch {
    return undefined;
  }
}
