import { randomBytes } from "node:crypto";
import { z } from "zod";
import type {
  RequestReset,
  VerifyReset,
  CompleteReset,
} from "../../../../application/ports/inbound/password-reset";
import { htmlEntry } from "../html-entry";
import { actionProof, matchesProof, failure } from "../account/boundary";
import { readCookie } from "../cookies";
import { readJson } from "../read-json";
const path = "/password-reset",
  name = "__Host-bansho_reset";
const csrfToken = z.string();
const start = z.strictObject({ csrfToken, userId: z.string() });
const verify = z.strictObject({
  csrfToken,
  code: z.string().regex(/^\d{8}$/u),
});
const complete = z.strictObject({ csrfToken, password: z.string() });
function issue(response: Response, token: string): Response {
  response.headers.set(
    "Set-Cookie",
    name +
      "=" +
      token +
      "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" +
      (token ? "900" : "0"),
  );
  return response;
}
function advance(kind: "pending" | "verified", token: string): Response {
  return issue(
    Response.json({ kind, csrfToken: actionProof(token, path, 0) }),
    token,
  );
}
export async function handleReset(
  req: Request,
  origin: string,
  ports:
    | { request: RequestReset; verify: VerifyReset; complete: CompleteReset }
    | undefined,
  defer: (delivery: Promise<void>) => void,
): Promise<Response> {
  const url = new URL(req.url),
    cookie = readCookie(req.headers.get("Cookie"), name);
  if (url.origin !== origin || url.search) {
    return failure(403, "INVALID_REQUEST");
  }
  if (url.pathname === path) {
    if (req.method !== "GET") {
      return failure(405, "METHOD_NOT_ALLOWED");
    }
    const token =
      cookie && /^[A-Za-z0-9_-]{43}$/u.test(cookie)
        ? cookie
        : randomBytes(32).toString("base64url");
    return issue(
      htmlEntry({
        page: "password-reset",
        csrfToken: actionProof(token, path, 0),
      }),
      token,
    );
  }
  if (req.method !== "POST") {
    return failure(405, "METHOD_NOT_ALLOWED");
  }
  const site = req.headers.get("Sec-Fetch-Site");
  if (
    !cookie ||
    req.headers.get("Origin") !== origin ||
    (site !== null && site !== "same-origin")
  ) {
    return failure(403, "INVALID_REQUEST");
  }
  const body = await readJson(req, true);
  if (body.kind === "failure") {
    return body.response;
  }
  const proof = z.object({ csrfToken }).safeParse(body.value);
  if (!proof.success || !matchesProof(cookie, path, 0, proof.data.csrfToken)) {
    return failure(403, "INVALID_REQUEST");
  }
  if (!ports) {
    return failure(503, "AUTH_UNAVAILABLE");
  }
  if (url.pathname === path + "/request") {
    const parsed = start.safeParse(body.value);
    if (parsed.success) {
      const result = await ports.request.execute(
        cookie,
        parsed.data.userId,
        req.headers.get("CF-Connecting-IP") ?? "unknown",
      );
      if (result) {
        defer(result.delivery);
        return advance("pending", result.token);
      }
    }
  }
  if (url.pathname === path + "/verify") {
    const parsed = verify.safeParse(body.value);
    if (parsed.success) {
      const result = await ports.verify.execute(cookie, parsed.data.code);
      return typeof result === "string"
        ? Response.json({ kind: result })
        : advance("verified", result.token);
    }
  }
  if (url.pathname === path + "/complete") {
    const parsed = complete.safeParse(body.value);
    if (parsed.success) {
      const kind = await ports.complete.execute(cookie, parsed.data.password);
      if (kind === "unavailable") {
        return failure(503, "AUTH_UNAVAILABLE");
      }
      const response = Response.json({ kind });
      return kind === "done" ? issue(response, "") : response;
    }
  }
  return failure(400, "INVALID_INPUT");
}
