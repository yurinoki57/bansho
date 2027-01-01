import { z } from "zod";
import { GeneralUserId, isUserVersion } from "../../../../domain/general-user";
import type { DeleteGeneralUser } from "../../../../application/ports/inbound/delete-general-user";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
import { readAdminJson } from "./read-json";
const schema = z.object({ expectedVersion: z.number() }).strict();
export async function deleteAdminUser(
  request: Request,
  origin: string,
  id: string,
  remove: DeleteGeneralUser,
): Promise<Response> {
  if (!validAdminSource(request, origin, true)) {
    return adminAccessFailure("invalid-request");
  }
  const body = await readAdminJson(request);
  if (body.kind === "failure") {
    return body.response;
  }
  const parsed = schema.safeParse(body.value);
  if (
    !parsed.success ||
    !GeneralUserId.restore(id) ||
    !isUserVersion(parsed.data.expectedVersion)
  ) {
    return Response.json({ error: { code: "INVALID_INPUT" } }, { status: 400 });
  }
  const result = await remove.execute({
    id,
    expectedVersion: parsed.data.expectedVersion,
    sessionToken: adminSessionToken(request),
    csrfToken: request.headers.get("X-CSRF-Token") ?? undefined,
  });
  switch (result.kind) {
    case "deleted":
      return new Response(null, { status: 204 });
    case "invalid-input":
      return Response.json(
        { error: { code: "INVALID_INPUT" } },
        { status: 400 },
      );
    case "not-found":
      return Response.json(
        { error: { code: "USER_NOT_FOUND" } },
        { status: 404 },
      );
    case "version-conflict":
      return Response.json(
        { error: { code: "VERSION_CONFLICT" } },
        { status: 409 },
      );
    case "result-unknown":
      return Response.json(
        { error: { code: "RESULT_UNKNOWN" } },
        { status: 503 },
      );
    case "not-authenticated":
    case "expired":
    case "invalid-request":
    case "unavailable":
      return adminAccessFailure(result.kind);
  }
}
