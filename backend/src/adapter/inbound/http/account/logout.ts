import { z } from "zod";
import type { AccountLogout } from "../../../../application/ports/inbound/account-logout";
import { accountBody, failure, matchesProof } from "./boundary";
const schema = z.strictObject({
  operationId: z.uuidv4(),
  csrfToken: z.string(),
});
export async function postAccountLogout(
  request: Request,
  origin: string,
  logout: AccountLogout,
): Promise<Response> {
  const body = await accountBody(request, origin);
  if (body instanceof Response) {
    return body;
  }
  const parsed = schema.safeParse(body.value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const { operationId, csrfToken } = parsed.data;
  if (
    !matchesProof(body.token, "/account/logout/" + operationId, 0, csrfToken)
  ) {
    return failure(403, "INVALID_REQUEST");
  }
  const result = await logout.execute({
    operationId,
    token: body.token,
    proof: csrfToken,
  });
  if (result === "unavailable") {
    return failure(503, "AUTH_UNAVAILABLE");
  }
  return Response.json({ kind: result });
}
