/** OAuthのform/queryを厳密にUTF-8復号する。未知項目も総量・項目数の制限へ含める。 */
export function parseOidcForm(
  text: string,
): readonly (readonly [string, string])[] | undefined {
  if (new TextEncoder().encode(text).byteLength > 8192) {
    return undefined;
  }
  const parts = text === "" ? [] : text.split("&");
  if (parts.length > 32) {
    return undefined;
  }
  try {
    return parts.map((part) => {
      const split = part.indexOf("="),
        key = split < 0 ? part : part.slice(0, split),
        value = split < 0 ? "" : part.slice(split + 1);
      return [
        decodeURIComponent(key.replace(/\+/gu, " ")),
        decodeURIComponent(value.replace(/\+/gu, " ")),
      ] as const;
    });
  } catch {
    return undefined;
  }
}
export async function readOidcForm(
  request: Request,
  onTooLarge?: () => void,
): Promise<readonly (readonly [string, string])[] | undefined> {
  if (request.method === "GET") {
    return parseOidcForm(new URL(request.url).search.slice(1));
  }
  if (
    request.method !== "POST" ||
    !/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/iu.test(
      request.headers.get("Content-Type") ?? "",
    )
  ) {
    return undefined;
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return [];
  }
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) {
        return undefined;
      }
      size += bytes.byteLength;
      if (size > 8192) {
        onTooLarge?.();
        await reader.cancel();
        return undefined;
      }
      text += decoder.decode(bytes, { stream: true });
    }
    text += decoder.decode();
    return parseOidcForm(text);
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}
