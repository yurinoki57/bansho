/** 認証情報を含むJSONを標準parserで読み、エスケープ表記を含む重複キーも拒否する。 */
export function parseStrictJson(text: string, maxBytes: number): unknown {
  if (Buffer.byteLength(text, "utf8") > maxBytes || /\p{Cs}/u.test(text)) {
    throw new Error("Invalid JSON input");
  }
  const value: unknown = JSON.parse(text);
  // 文法・値の復号はJSON.parseが担当する。走査は各objectのキー重複だけを見る。
  const objects: Set<string>[] = [];
  const tokens = /"(?:\\.|[^"\\])*"|[{}]/gu;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token === "{") {
      objects.push(new Set());
    } else if (token === "}") {
      objects.pop();
    } else if (
      text
        .slice(match.index + token.length)
        .trimStart()
        .startsWith(":")
    ) {
      const key: unknown = JSON.parse(token);
      const keys = objects.at(-1);
      if (typeof key !== "string" || !keys || keys.has(key)) {
        throw new Error("Invalid JSON input");
      }
      keys.add(key);
    }
  }
  return value;
}
