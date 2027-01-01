import { z } from "zod";
import {
  DisplayName,
  GeneralUserId,
  isUserVersion,
} from "../../../../domain/general-user";
import { LoginId } from "../../../../domain/credentials";
import type { EditGeneralUser } from "../../../../application/ports/inbound/edit-general-user";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
import { readAdminJson } from "./read-json";
const schema = z
  .object({
    userId: z.string(),
    displayName: z.string(),
    expectedVersion: z.number(),
  })
  .strict();
export async function patchAdminUser(
  request: Request,
  origin: string,
  id: string,
  edit: EditGeneralUser,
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
  const input = parsed.data;
  const fields: {
    userId?: "required" | "format";
    displayName?: "required" | "format";
  } = {};
  if (!LoginId.create(input.userId)) {
    fields.userId = input.userId.length === 0 ? "required" : "format";
  }
  if (!DisplayName.create(input.displayName)) {
    fields.displayName =
      input.displayName.trim().length === 0 ? "required" : "format";
  }
  if (Object.keys(fields).length > 0) {
    return Response.json(
      { error: { code: "INVALID_INPUT", fields } },
      { status: 400 },
    );
  }
  const result = await edit.execute({
    ...input,
    id,
    sessionToken: adminSessionToken(request),
    csrfToken: request.headers.get("X-CSRF-Token") ?? undefined,
  });
  if (result.kind === "updated") {
    return Response.json({
      user: {
        id: result.user.id,
        userId: result.user.userId,
        displayName: result.user.displayName,
        version: result.user.version,
      },
    });
  }
  switch (result.kind) {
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
    case "user-id-conflict":
      return Response.json(
        { error: { code: "USER_ID_CONFLICT" } },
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
