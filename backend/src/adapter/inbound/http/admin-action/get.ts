import type { PrepareAdminAction } from "../../../../application/ports/inbound/prepare-admin-action";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "./boundary";
export async function getAdminActionToken(
  request: Request,
  origin: string,
  prepare: PrepareAdminAction,
): Promise<Response> {
  if (!validAdminSource(request, origin, false)) {
    return adminAccessFailure("invalid-request");
  }
  const result = await prepare.execute({
    sessionToken: adminSessionToken(request),
  });
  if (result.kind !== "prepared") {
    return adminAccessFailure(result.kind);
  }
  return Response.json({
    csrfToken: result.csrfToken,
    expiresAt: result.expiresAt,
  });
}
