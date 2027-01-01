import { z } from "zod";
import type { VerifyEmail } from "../../../../application/ports/inbound/email";
import { accountBody, matchesProof, failure } from "./boundary";
const input = z.strictObject({
  version: z.number().int().positive(),
  csrfToken: z.string(),
  requestId: z.uuidv4(),
  code: z.string().regex(/^[0-9]{8}$/u),
});
export async function postVerifyEmail(
  request: Request,
  origin: string,
  verify: VerifyEmail | undefined,
): Promise<Response> {
  const body = await accountBody(request, origin);
  if (body instanceof Response) {
    return body;
  }
  const parsed = input.safeParse(body.value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const { version, csrfToken, requestId, code } = parsed.data;
  if (!matchesProof(body.token, "/account/email", version, csrfToken)) {
    return failure(403, "INVALID_REQUEST");
  }
  if (!verify) {
    return failure(503, "EMAIL_DISABLED");
  }
  const result = await verify.execute({
    sessionToken: body.token,
    version,
    requestId,
    code,
  });
  switch (result) {
    case "verified":
      return Response.json({ kind: "verified" });
    case "expired":
      return failure(401, "EXPIRED");
    case "wrong":
      return failure(400, "WRONG_CODE");
    case "invalid":
      return failure(410, "INVALID_CODE");
    case "unavailable":
      return failure(503, "AUTH_UNAVAILABLE");
  }
}
