import { parseStrictJson } from "../../shared/strict-json";
export type ReadJsonResult =
  | { readonly kind: "parsed"; readonly value: unknown }
  | { readonly kind: "failure"; readonly response: Response };
export async function readJson(
  request: Request,
  strict = false,
  limit = 4096,
): Promise<ReadJsonResult> {
  const failure = (status: number, code: string): ReadJsonResult => ({
    kind: "failure",
    response: Response.json({ error: { code } }, { status }),
  });
  const type = request.headers.get("Content-Type");
  if (!type || !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(type)) {
    return failure(415, "UNSUPPORTED_MEDIA_TYPE");
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return failure(400, "INVALID_INPUT");
  }
  let size = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) {
        return failure(400, "INVALID_INPUT");
      }
      size += bytes.byteLength;
      if (size > limit) {
        await reader.cancel();
        return failure(413, "BODY_TOO_LARGE");
      }
      text += decoder.decode(bytes, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return failure(400, "INVALID_INPUT");
  } finally {
    reader.releaseLock();
  }
  try {
    const value: unknown = strict
      ? parseStrictJson(text, limit)
      : JSON.parse(text);
    return { kind: "parsed", value };
  } catch {
    return failure(400, "INVALID_INPUT");
  }
}
