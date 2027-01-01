import type { GetAppAccess } from "../../../../application/ports/inbound/app-access";
import {
  adminAccessFailure,
  adminSessionToken,
  validAdminSource,
} from "../admin-action/boundary";
import { accessResponse } from "./access-response";
export async function getAccess(
  request: Request,
  origin: string,
  id: string,
  get: GetAppAccess,
): Promise<Response> {
  if (!validAdminSource(request, origin, false)) {
    return adminAccessFailure("invalid-request");
  }
  return accessResponse(
    await get.execute({ sessionToken: adminSessionToken(request), id }),
  );
}
