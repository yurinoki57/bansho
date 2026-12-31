import type { GetOidcJwks } from "../../../../application/ports/inbound/get-oidc-jwks";
export async function getOidcJwks(
  request: Request,
  read: GetOidcJwks,
): Promise<Response> {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const result = await read.execute({
    requestOrigin: new URL(request.url).origin,
  });
  if (result.kind !== "available") {
    return Response.json(
      { error: { code: "AUTH_UNAVAILABLE" } },
      { status: 503, headers },
    );
  }
  if (request.method !== "GET") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { ...headers, Allow: "GET" },
    });
  }
  return Response.json(
    {
      keys: result.keys.map((key) => ({
        kty: key.kty,
        n: key.n,
        e: key.e,
        kid: key.kid,
        alg: key.alg,
        use: key.use,
      })),
    },
    { headers },
  );
}
