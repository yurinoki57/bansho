import { z } from "zod";
import type { PrepareAdminLogout } from "../../../../application/ports/inbound/prepare-admin-logout";
import { getAdminLogout } from "./get";
import { htmlEntry } from "../html-entry";
const prepared = z
  .object({
    operationId: z.uuid(),
    csrfToken: z.string(),
    userId: z.string(),
    expiresAt: z.number(),
  })
  .strict();
/** 管理専用の準備境界を了承済み確認画面へ接続する。操作証明はHttpOnly Cookieのまま保持し、表示へ渡さない。 */
export async function getAdminLogoutPage(
  request: Request,
  origin: string,
  prepare: PrepareAdminLogout,
): Promise<Response> {
  const response = await getAdminLogout(request, origin, prepare);
  if (response.status !== 200) {
    const page = htmlEntry(
      {
        page: "admin-logout-error",
        reason:
          response.status === 401
            ? "absent"
            : response.status === 503
              ? "unavailable"
              : "invalid",
      },
      response.status,
    );
    const allow = response.headers.get("Allow");
    if (allow) {
      page.headers.set("Allow", allow);
    }
    return page;
  }
  const result = prepared.safeParse(await response.json());
  if (!result.success) {
    return htmlEntry(
      { page: "admin-logout-error", reason: "unavailable" },
      503,
    );
  }
  const page = htmlEntry({
    page: "admin-logout",
    operationId: result.data.operationId,
    csrfToken: result.data.csrfToken,
    userId: result.data.userId,
  });
  const cookie = response.headers.get("Set-Cookie");
  if (cookie) {
    page.headers.append("Set-Cookie", cookie);
  }
  return page;
}
