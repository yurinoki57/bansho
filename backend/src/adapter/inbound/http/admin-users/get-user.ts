import type { GetGeneralUser } from "../../../../application/ports/inbound/get-general-user";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
export async function getAdminUser(
  request: Request,
  origin: string,
  id: string,
  get: GetGeneralUser,
): Promise<Response> {
  if (!validAdminSource(request, origin, false)) {
    return adminAccessFailure("invalid-request");
  }
  const result = await get.execute({
    sessionToken: adminSessionToken(request),
    id,
  });
  if (result.kind === "found") {
    return Response.json({
      user: {
        id: result.user.id,
        userId: result.user.userId,
        displayName: result.user.displayName,
        version: result.user.version,
      },
    });
  }
  if (result.kind === "not-found") {
    return Response.json(
      { error: { code: "USER_NOT_FOUND" } },
      { status: 404 },
    );
  }
  if (result.kind === "invalid-input") {
    return Response.json({ error: { code: "INVALID_INPUT" } }, { status: 400 });
  }
  return adminAccessFailure(result.kind);
}
