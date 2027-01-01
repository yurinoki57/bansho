import { z } from "zod";
import type { UpdateProfile } from "../../../../application/ports/inbound/update-profile";
import { accountBody, failure, matchesProof } from "./boundary";
const schema = z.strictObject({
  version: z.number().int().positive(),
  csrfToken: z.string(),
  displayName: z.string(),
});
export async function postProfile(
  request: Request,
  origin: string,
  update: UpdateProfile,
): Promise<Response> {
  const body = await accountBody(request, origin);
  if (body instanceof Response) {
    return body;
  }
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const { version, csrfToken, displayName } = parsed.data;
  if (!matchesProof(body.token, "/account/profile", version, csrfToken)) {
    return failure(403, "INVALID_REQUEST");
  }
  const result = await update.execute({
    sessionToken: body.token,
    version,
    displayName,
  });
  switch (result.kind) {
    case "saved":
      return Response.json({ displayName: result.displayName });
    case "expired":
      return failure(401, "EXPIRED");
    case "invalid":
      return failure(400, "INVALID_INPUT");
    case "conflict":
      return failure(409, "CONFLICT");
    case "unavailable":
      return failure(503, "AUTH_UNAVAILABLE");
  }
}
