import { sessionOptions } from "../../shared/session-options";
import { z } from "zod";
import type {
  ManageApps,
  Change,
} from "../../../application/ports/inbound/manage-apps";
import type { Entry } from "../../../domain/app-registry";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "./admin-action/boundary";
import { readJson } from "./read-json";
const base = z.strictObject({
  operationId: z.uuid(),
  expectedVersion: z.int().nonnegative(),
});
const fields = base.extend({
  displayName: z.string(),
  redirectUris: z.array(z.string()),
  postLogoutRedirectUris: z.array(z.string()),
});
const create = fields.extend({
  resourceOrigin: z.string(),
  ...sessionOptions.shape,
});
const patch = fields.extend({
  browserContinuation: sessionOptions.shape.browserContinuation.nullable(),
  sessionPolicy: sessionOptions.shape.sessionPolicy.nullable(),
  defaultMaxAge: sessionOptions.shape.defaultMaxAge.nullable(),
});
function expose({ client, version }: Entry): object {
  const {
    clientId,
    displayName,
    resourceOrigin,
    resourceAudience,
    postLogoutRedirectUris,
  } = client;
  return {
    clientId,
    displayName,
    resourceOrigin,
    resourceAudience,
    version,
    browserContinuation: client.browserContinuation,
    sessionPolicy: client.sessionPolicy,
    defaultMaxAge: client.defaultMaxAge,
    redirectUris: client.redirectUris ?? [client.redirectUri],
    postLogoutRedirectUris: postLogoutRedirectUris ?? [],
  };
}
export async function adminApps(
  request: Request,
  origin: string,
  id: string,
  manage: ManageApps,
): Promise<Response> {
  const { method } = request;
  const fail = (status: number, code: string): Response =>
    Response.json({ error: { code } }, { status });
  if (!validAdminSource(request, origin, method !== "GET")) {
    return adminAccessFailure("invalid-request");
  }
  let change: Change | undefined;
  if (method !== "GET") {
    const body = await readJson(request, true, 20000);
    if (body.kind === "failure") {
      return body.response;
    }
    if (method === "POST" && !id) {
      const v = create.safeParse(body.value);
      if (v.success) {
        change = { method, ...v.data };
      }
    }
    if (method === "PATCH" && id) {
      const v = patch.safeParse(body.value);
      if (v.success) {
        change = { method, clientId: id, ...v.data };
      }
    }
    if (method === "DELETE" && id) {
      const v = base.safeParse(body.value);
      if (v.success) {
        change = { method, clientId: id, ...v.data };
      }
    }
    if (!change) {
      return fail(400, "INVALID_INPUT");
    }
  }
  const r = await manage.execute({
    sessionToken: adminSessionToken(request),
    csrfToken: request.headers.get("X-CSRF-Token") ?? undefined,
    ...(change ? { change } : {}),
  });
  switch (r.kind) {
    case "list":
      return Response.json({
        revision: r.revision,
        apps: r.entries.map(expose),
      });
    case "created":
      return Response.json(
        { app: expose(r.entry), clientSecret: r.secret },
        { status: 201 },
      );
    case "updated":
      return Response.json({ app: expose(r.entry) });
    case "deleted":
      return new Response(null, { status: 204 });
    case "invalid-input":
      return fail(400, "INVALID_INPUT");
    case "not-found":
      return fail(404, "APP_NOT_FOUND");
    case "conflict":
      return fail(409, "VERSION_CONFLICT");
    case "registry-unavailable":
      return fail(503, "REGISTRY_UNAVAILABLE");
    case "unknown":
      return fail(503, "RESULT_UNKNOWN");
    case "not-authenticated":
    case "expired":
    case "unavailable":
    case "invalid-request":
      return adminAccessFailure(r.kind);
  }
}
