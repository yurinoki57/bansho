import { z } from "zod";
import type { SendEmail } from "../../../../application/ports/inbound/email";
import { accountBody, matchesProof, failure } from "./boundary";
const input = z.strictObject({
  version: z.number().int().positive(),
  csrfToken: z.string(),
  address: z.string(),
  currentPassword: z.string(),
});
export async function postSendEmail(
  request: Request,
  origin: string,
  send: SendEmail | undefined,
): Promise<Response> {
  const body = await accountBody(request, origin);
  if (body instanceof Response) {
    return body;
  }
  const parsed = input.safeParse(body.value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const { version, csrfToken, address, currentPassword } = parsed.data;
  if (!matchesProof(body.token, "/account/email", version, csrfToken)) {
    return failure(403, "INVALID_REQUEST");
  }
  if (!send) {
    return failure(503, "EMAIL_DISABLED");
  }
  const result = await send.execute({
    sessionToken: body.token,
    version,
    address,
    currentPassword,
  });
  switch (result) {
    case "pending":
      return Response.json({ kind: "pending" });
    case "expired":
      return failure(401, "EXPIRED");
    case "incorrect":
      return failure(401, "INCORRECT_PASSWORD");
    case "limited":
      return failure(429, "LOGIN_LIMITED");
    case "invalid":
      return failure(400, "INVALID_INPUT");
    case "conflict":
      return failure(409, "CONFLICT");
    case "rejected":
      return failure(502, "EMAIL_REJECTED");
    case "unavailable":
      return failure(503, "AUTH_UNAVAILABLE");
  }
}
