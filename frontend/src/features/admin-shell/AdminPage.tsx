import { appsSelected } from "../../shared/admin-location";
import type { ReactElement } from "react";
import { useAdminSession } from "./use-admin-session";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { AppsPage } from "../admin-apps/AppsPage";
import { UserManagementPage } from "../admin-users/UserManagementPage";
export interface AdminPageProps {
  readonly setHidden: (hidden: boolean) => void;
  readonly navigate: (
    path: "/admin/login" | "/admin/login?reason=expired",
  ) => void;
  readonly retry: () => void;
}
export function AdminPage({
  setHidden,
  navigate,
  retry,
}: AdminPageProps): ReactElement {
  const display = useAdminSession(setHidden, navigate);
  if (display.kind !== "active") {
    return (
      <AdminShell authenticated={false}>
        <AdminAccessPanel
          kind={display.kind}
          onRetry={retry}
          onLogin={() => {
            navigate("/admin/login");
          }}
        />
      </AdminShell>
    );
  }
  const onLogin = (reason?: "expired" | "missing"): void => {
    navigate(
      reason === "expired" ? "/admin/login?reason=expired" : "/admin/login",
    );
  };
  if (appsSelected()) {
    return <AppsPage key={display.revision} onLogin={onLogin} />;
  }
  return <UserManagementPage key={display.revision} onLogin={onLogin} />;
}
