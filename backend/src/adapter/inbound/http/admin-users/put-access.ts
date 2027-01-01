import { z } from "zod";
import type { PutAppAccess } from "../../../../application/ports/inbound/app-access";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
import { accessResponse } from "./access-response";
import { readAdminJson } from "./read-json";
const schema = z
  .object({
    expectedVersion: z.number().int().positive(),
    registryVersion: z.string().regex(/^[a-f0-9]{64}$/u),
    suspended: z.boolean(),
    allowedClientIds: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u))
      .max(8),
  })
  .strict();
export async function putAccess(
  request: Request,
  origin: string,
  id: string,
  put: PutAppAccess,
): Promise<Response> {
  if (!validAdminSource(request, origin, true)) {
    return adminAccessFailure("invalid-request");
  }
  const body = await readAdminJson(request, true);
  if (body.kind === "failure") {
    return body.response;
  }
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    return accessResponse({ kind: "invalid-input" });
  }
  return accessResponse(
    await put.execute({
      ...parsed.data,
      id,
      sessionToken: adminSessionToken(request),
      csrfToken: request.headers.get("X-CSRF-Token") ?? undefined,
    }),
  );
}
