import type { ListGeneralUsers } from "../../../../application/ports/inbound/list-general-users";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
interface UserDto {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly version: number;
}
export async function getAdminUsers(
  request: Request,
  origin: string,
  list: ListGeneralUsers,
): Promise<Response> {
  if (!validAdminSource(request, origin, false)) {
    return adminAccessFailure("invalid-request");
  }
  const result = await list.execute({
    sessionToken: adminSessionToken(request),
  });
  if (result.kind !== "listed") {
    return adminAccessFailure(result.kind);
  }
  const users: readonly UserDto[] = result.users.map((user) => ({
    id: user.id,
    userId: user.userId,
    displayName: user.displayName,
    version: user.version,
  }));
  return Response.json({ users });
}
