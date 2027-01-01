import { z } from "zod";
import { DisplayName } from "../../../../domain/general-user";
import { LoginId, InputPassword } from "../../../../domain/credentials";
import type { CreateGeneralUser } from "../../../../application/ports/inbound/create-general-user";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
import { readAdminJson } from "./read-json";
const schema = z
  .object({ userId: z.string(), displayName: z.string(), password: z.string() })
  .strict();
export async function postAdminUser(
  request: Request,
  origin: string,
  create: CreateGeneralUser,
): Promise<Response> {
  if (!validAdminSource(request, origin, true)) {
    return adminAccessFailure("invalid-request");
  }
  const body = await readAdminJson(request);
  if (body.kind === "failure") {
    return body.response;
  }
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    return Response.json({ error: { code: "INVALID_INPUT" } }, { status: 400 });
  }
  const input = parsed.data;
  const fields: {
    userId?: "required" | "format";
    displayName?: "required" | "format";
    password?: "required" | "format";
  } = {};
  if (!LoginId.create(input.userId)) {
    fields.userId = input.userId.length === 0 ? "required" : "format";
  }
  if (!DisplayName.create(input.displayName)) {
    fields.displayName =
      input.displayName.trim().length === 0 ? "required" : "format";
  }
  if (!InputPassword.create(input.password)) {
    fields.password = input.password.length === 0 ? "required" : "format";
  }
  if (Object.keys(fields).length > 0) {
    return Response.json(
      { error: { code: "INVALID_INPUT", fields } },
      { status: 400 },
    );
  }
  const result = await create.execute({
    ...input,
    sessionToken: adminSessionToken(request),
    csrfToken: request.headers.get("X-CSRF-Token") ?? undefined,
  });
  if (result.kind === "created") {
    return Response.json(
      {
        user: {
          id: result.user.id,
          userId: result.user.userId,
          displayName: result.user.displayName,
          version: result.user.version,
        },
      },
      { status: 201 },
    );
  }
  switch (result.kind) {
    case "invalid-input":
      return Response.json(
        { error: { code: "INVALID_INPUT" } },
        { status: 400 },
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
