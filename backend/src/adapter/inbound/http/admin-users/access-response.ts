import type { AccessResult } from "../../../../application/ports/inbound/app-access";
import { adminAccessFailure } from "../admin-action/boundary";
export function accessResponse(r: AccessResult): Response {
  const fail = (status: number, code: string): Response =>
    Response.json({ error: { code } }, { status });
  switch (r.kind) {
    case "ok": {
      const { id, userId, displayName, version } = r.user;
      return Response.json({
        user: { id, userId, displayName, version },
        registryVersion: r.registryVersion,
        suspended: r.suspended,
        apps: r.apps.map(({ clientId, displayName: name, allowed }) => ({
          clientId,
          displayName: name,
          allowed,
        })),
      });
    }
    case "invalid-input":
      return fail(400, "INVALID_INPUT");
    case "not-found":
      return fail(404, "USER_NOT_FOUND");
    case "version-conflict":
      return fail(409, "VERSION_CONFLICT");
    case "result-unknown":
      return fail(503, "RESULT_UNKNOWN");
    case "expired":
    case "invalid-request":
    case "not-authenticated":
    case "unavailable":
      return adminAccessFailure(r.kind);
  }
}
