import { derivePassword } from "../adapter/outbound/crypto/scrypt";
import { readPublicOrigin } from "../di/http-settings";
interface MeasurementEnv {
  readonly PUBLIC_ORIGIN?: string;
  readonly MEASUREMENT_FIXTURE?: string;
}
function response(status: number, body: object): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(status === 405 ? { Allow: "GET" } : {}),
    },
  });
}
export default {
  async fetch(request: Request, env: MeasurementEnv): Promise<Response> {
    const expected = readPublicOrigin(env.PUBLIC_ORIGIN);
    if (!expected || env.MEASUREMENT_FIXTURE !== "kdf-v1") {
      return response(503, { completed: false });
    }
    const url = new URL(request.url);
    if (
      url.origin !== expected ||
      request.headers.get("Sec-Fetch-Site") === "cross-site" ||
      (request.headers.has("Origin") &&
        request.headers.get("Origin") !== expected)
    ) {
      return response(403, { completed: false });
    }
    // A JSON viewer can impose its own CSP and prevent the Console driver fetch.
    // This empty preparation document executes no KDF and permits only same-origin connections.
    if (url.pathname === "/" && url.search === "") {
      if (request.method !== "GET") {
        return response(405, { completed: false });
      }
      return new Response(
        '<!doctype html><html><head><meta charset="utf-8"><title>Bansho verification</title></head><body></body></html>',
        {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy":
              "default-src 'none'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          },
        },
      );
    }
    if (url.pathname !== "/__verification/kdf" || url.search !== "") {
      return response(404, { completed: false });
    }
    if (request.method !== "GET") {
      return response(405, { completed: false });
    }
    const started = performance.now();
    const derived = await derivePassword(
      "fictional-cloud-kdf-password",
      Buffer.alloc(16, 1),
    );
    const kdfWallMs = Math.max(0, performance.now() - started);
    if (!derived) {
      return response(503, { completed: false });
    }
    derived.fill(0);
    return response(200, { completed: true, kdfWallMs });
  },
};
