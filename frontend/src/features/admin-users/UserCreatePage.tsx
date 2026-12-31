import type { ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { UserCreateForm } from "./UserCreateForm";
import { useUserCreate } from "./use-user-create";
import type { ListedUser } from "./types";
export interface UserCreatePageProps {
  readonly onCreated: (user: ListedUser) => void;
  readonly onCancel: () => void;
  readonly onCurrent: () => void;
  readonly onLogin: (reason?: "expired" | "missing") => void;
}
export function UserCreatePage({
  onCreated,
  onCancel,
  onCurrent,
  onLogin,
}: UserCreatePageProps): ReactElement {
  const controller = useUserCreate(onCreated);
  const { phase } = controller.state;
  if (
    phase === "preparing" ||
    phase === "missing" ||
    phase === "expired" ||
    phase === "unavailable"
  ) {
    return (
      <AdminShell authenticated={false}>
        <AdminAccessPanel
          kind={phase}
          onRetry={controller.prepare}
          onLogin={onLogin}
        />
      </AdminShell>
    );
  }
  return (
    <AdminShell authenticated>
      <UserCreateForm
        controller={controller}
        onCancel={onCancel}
        onCurrent={onCurrent}
      />
    </AdminShell>
  );
}
