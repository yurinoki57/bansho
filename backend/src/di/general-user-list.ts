import type { ListGeneralUsers } from "../application/ports/inbound/list-general-users";
import { ListGeneralUsersUseCase } from "../application/use_cases/general-users/list-general-users";
import { D1GeneralUserQueries } from "../adapter/outbound/d1/general-user-queries";
import { createAdminSessionService } from "./admin-session";
export function createGeneralUserList(db: D1Database): ListGeneralUsers {
  return new ListGeneralUsersUseCase(
    createAdminSessionService(db),
    new D1GeneralUserQueries(db),
  );
}
