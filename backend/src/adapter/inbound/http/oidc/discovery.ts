import type { GetOidcDiscovery } from "../../../../application/ports/inbound/get-oidc-discovery";
export async function getOidcDiscovery(
  request: Request,
  read: GetOidcDiscovery,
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
  const value = result.document;
  return Response.json(
    {
      issuer: value.issuer,
      ...(value.end_session_endpoint === undefined
        ? {}
        : { end_session_endpoint: value.end_session_endpoint }),
      authorization_endpoint: value.authorization_endpoint,
      token_endpoint: value.token_endpoint,
      jwks_uri: value.jwks_uri,
      userinfo_endpoint: value.userinfo_endpoint,
      introspection_endpoint: value.introspection_endpoint,
      response_types_supported: [...value.response_types_supported],
      grant_types_supported: [...value.grant_types_supported],
      response_modes_supported: [...value.response_modes_supported],
      subject_types_supported: [...value.subject_types_supported],
      id_token_signing_alg_values_supported: [
        ...value.id_token_signing_alg_values_supported,
      ],
      token_endpoint_auth_methods_supported: [
        ...value.token_endpoint_auth_methods_supported,
      ],
      introspection_endpoint_auth_methods_supported: [
        ...value.introspection_endpoint_auth_methods_supported,
      ],
      code_challenge_methods_supported: [
        ...value.code_challenge_methods_supported,
      ],
      scopes_supported: [...value.scopes_supported],
      claims_supported: [...value.claims_supported],
      authorization_response_iss_parameter_supported:
        value.authorization_response_iss_parameter_supported,
      claims_parameter_supported: value.claims_parameter_supported,
      request_parameter_supported: value.request_parameter_supported,
      request_uri_parameter_supported: value.request_uri_parameter_supported,
    },
    { headers },
  );
}
