import type { ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { useUserList } from "./use-user-list";
import type { ListNotice } from "./types";
import { UserList } from "./UserList";
export interface UserListPageProps {
  readonly onLogin: (reason?: "expired" | "missing") => void;
  readonly onAdd: () => void;
  readonly notice?: ListNotice | undefined;
  readonly focusAdd: boolean;
  readonly focusEdit?: string | undefined;
  readonly onAccess: (id: string) => void;
  readonly focusAccess?: string | undefined;
  readonly onEdit: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly focusDelete?: string | undefined;
}
export function UserListPage({
  onLogin,
  onAdd,
  notice,
  focusAdd,
  focusEdit,
  onAccess,
  focusAccess,
  onEdit,
  onDelete,
  focusDelete,
}: UserListPageProps): ReactElement {
  const { state, retry } = useUserList();
  if (
    state.kind === "ready" ||
    state.kind === "loading" ||
    state.kind === "failed"
  ) {
    return (
      <AdminShell authenticated>
        <UserList
          state={state}
          onRetry={retry}
          onAdd={onAdd}
          notice={notice}
          focusAdd={focusAdd}
          focusEdit={focusEdit}
          focusDelete={focusDelete}
          onDelete={onDelete}
          onAccess={onAccess}
          focusAccess={focusAccess}
          onEdit={onEdit}
        />
      </AdminShell>
    );
  }
  return (
    <AdminShell authenticated={false}>
      <AdminAccessPanel kind={state.kind} onRetry={retry} onLogin={onLogin} />
    </AdminShell>
  );
}
