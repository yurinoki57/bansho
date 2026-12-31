import type { IndividualLogout } from "../../../../application/ports/inbound/individual-logout";
import { readOidcForm } from "../../../shared/oidc-form";
import { readOidcBasic } from "./client-basic";
export async function individualLogout(
  request: Request,
  action: IndividualLogout,
  kind: "end" | "status",
  scope: "session" | "individual" = "individual",
): Promise<Response> {
  const url = new URL(request.url);
  const invalid = (status = 400): Response =>
    Response.json(
      { error: "invalid_request" },
      { status, headers: status === 405 ? { Allow: "POST" } : {} },
    );
  if (request.method !== "POST") {
    return invalid(405);
  }
  if (
    url.search ||
    url.pathname !== `/oidc/${scope}-logout${kind === "end" ? "" : "/status"}`
  ) {
    return invalid();
  }
  if (
    !/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/iu.test(
      request.headers.get("Content-Type") ?? "",
    )
  ) {
    return invalid(415);
  }
  const limit = { exceeded: false };
  const entries = await readOidcForm(request, () => {
    limit.exceeded = true;
  });
  if (!entries) {
    return invalid(limit.exceeded ? 413 : 400);
  }
  const fields = new Map(entries);
  const proof = fields.get("proof"),
    operationId = fields.get("operation_id"),
    token = fields.get("token");
  if (
    !proof ||
    !operationId ||
    fields.size !== entries.length ||
    fields.size !== (kind === "end" ? 3 : 2) ||
    (kind === "end" && !token)
  ) {
    return invalid();
  }
  const client = readOidcBasic(request.headers.get("Authorization"));
  const unauthorized = (): Response =>
    Response.json(
      { error: "invalid_client" },
      { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Bansho"' } },
    );
  if (!client) {
    return unauthorized();
  }
  const common = {
    requestOrigin: url.origin,
    clientId: client.clientId,
    clientSecret: client.secret,
    operationId,
    proof,
  };
  const result = await action.execute(
    kind === "end"
      ? { ...common, kind, token: token ?? "" }
      : { ...common, kind },
  );
  if (result === "invalid_client") {
    return unauthorized();
  }
  if (result === "ended") {
    return Response.json({ status: "ended" });
  }
  const statuses = {
    invalid_request: 400,
    conflict: 409,
    unknown: 404,
    temporarily_unavailable: 503,
  };
  return Response.json({ error: result }, { status: statuses[result] });
}
