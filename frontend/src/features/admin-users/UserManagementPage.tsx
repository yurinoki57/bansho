import { useState } from "react";
import type { ReactElement } from "react";
import { UserListPage } from "./UserListPage";
import { UserDeletePage } from "./UserDeletePage";
import { UserEditPage } from "./UserEditPage";
import { UserCreatePage } from "./UserCreatePage";
import type { ListNotice } from "./types";
export interface UserManagementPageProps {
  readonly onLogin: (reason?: "expired" | "missing") => void;
}
import { AppAccessPage } from "./AppAccessPage";
type View =
  | { readonly kind: "access"; readonly id: string }
  | {
      readonly kind: "list";
      readonly notice?: ListNotice;
      readonly focusAdd: boolean;
      readonly focusAccess?: string;
      readonly focusEdit?: string;
      readonly focusDelete?: string;
    }
  | { readonly kind: "create" }
  | { readonly kind: "edit"; readonly id: string }
  | { readonly kind: "delete"; readonly id: string };
export function UserManagementPage({
  onLogin,
}: UserManagementPageProps): ReactElement {
  const [view, setView] = useState<View>({ kind: "list", focusAdd: false });
  if (view.kind === "access") {
    return (
      <AppAccessPage
        key={view.id}
        id={view.id}
        onLogin={onLogin}
        onCancel={() => {
          setView({ kind: "list", focusAdd: false, focusAccess: view.id });
        }}
        onSaved={() => {
          setView({
            kind: "list",
            focusAdd: false,
            notice: { kind: "access" },
          });
        }}
      />
    );
  }
  if (view.kind === "delete") {
    return (
      <UserDeletePage
        key={view.id}
        id={view.id}
        onLogin={onLogin}
        onCancel={() => {
          setView({ kind: "list", focusAdd: false, focusDelete: view.id });
        }}
        onCurrent={() => {
          setView({
            kind: "list",
            focusAdd: false,
            notice: { kind: "unknown", operation: "delete" },
          });
        }}
        onDeleted={(user) => {
          setView({
            kind: "list",
            focusAdd: false,
            notice: { kind: "deleted", user },
          });
        }}
      />
    );
  }
  if (view.kind === "edit") {
    return (
      <UserEditPage
        key={view.id}
        id={view.id}
        onLogin={onLogin}
        onCancel={() => {
          setView({ kind: "list", focusAdd: false, focusEdit: view.id });
        }}
        onCurrent={() => {
          setView({
            kind: "list",
            focusAdd: false,
            notice: { kind: "unknown", operation: "edit" },
          });
        }}
        onUpdated={(user) => {
          setView({
            kind: "list",
            focusAdd: false,
            notice: { kind: "updated", user },
          });
        }}
      />
    );
  }
  if (view.kind === "create") {
    return (
      <UserCreatePage
        onLogin={onLogin}
        onCancel={() => {
          setView({ kind: "list", focusAdd: true });
        }}
        onCurrent={() => {
          setView({
            kind: "list",
            notice: { kind: "unknown" },
            focusAdd: false,
          });
        }}
        onCreated={(user) => {
          setView({
            kind: "list",
            notice: { kind: "created", user },
            focusAdd: false,
          });
        }}
      />
    );
  }
  return (
    <UserListPage
      onLogin={onLogin}
      onAdd={() => {
        setView({ kind: "create" });
      }}
      notice={view.notice}
      focusAdd={view.focusAdd}
      focusEdit={view.focusEdit}
      focusAccess={view.focusAccess}
      onAccess={(id) => {
        setView({ kind: "access", id });
      }}
      focusDelete={view.focusDelete}
      onDelete={(id) => {
        setView({ kind: "delete", id });
      }}
      onEdit={(id) => {
        setView({ kind: "edit", id });
      }}
    />
  );
}
