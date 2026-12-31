import { z } from "zod";
import type { ChangePassword } from "../../../../application/ports/inbound/change-password";
import { accountBody, failure, matchesProof } from "./boundary";
const input = z.strictObject({
  version: z.number().int().positive(),
  csrfToken: z.string(),
  currentPassword: z.string(),
  newPassword: z.string(),
});
export async function postPassword(
  request: Request,
  origin: string,
  change: ChangePassword,
): Promise<Response> {
  const body = await accountBody(request, origin);
  if (body instanceof Response) {
    return body;
  }
  const parsed = input.safeParse(body.value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const { version, csrfToken, currentPassword, newPassword } = parsed.data;
  if (
    !matchesProof(body.token, "/account/security/password", version, csrfToken)
  ) {
    return failure(403, "INVALID_REQUEST");
  }
  const result = await change.execute({
    sessionToken: body.token,
    version,
    currentPassword,
    newPassword,
  });
  switch (result) {
    case "changed":
      return Response.json({ kind: "changed" });
    case "incorrect":
      return failure(401, "INCORRECT_PASSWORD");
    case "expired":
      return failure(401, "EXPIRED");
    case "invalid":
      return failure(400, "INVALID_INPUT");
    case "limited":
      return failure(429, "LOGIN_LIMITED");
    case "conflict":
      return failure(409, "CONFLICT");
    case "unavailable":
      return failure(503, "AUTH_UNAVAILABLE");
  }
}
