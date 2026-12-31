import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { UserEditForm } from "./UserEditForm";
import { useUserEdit } from "./use-user-edit";
import type { ListedUser } from "./types";
export interface UserEditPageProps {
  readonly id: string;
  readonly onUpdated: (user: ListedUser) => void;
  readonly onCancel: () => void;
  readonly onCurrent: () => void;
  readonly onLogin: (reason?: "expired" | "missing") => void;
}
export function UserEditPage({
  id,
  onUpdated,
  onCancel,
  onCurrent,
  onLogin,
}: UserEditPageProps): ReactElement {
  const controller = useUserEdit(id, onUpdated);
  const { phase } = controller.state;
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [phase]);
  if (phase === "missing" || phase === "expired" || phase === "unavailable") {
    return (
      <AdminShell authenticated={false}>
        <AdminAccessPanel
          kind={phase}
          onRetry={controller.retry}
          onLogin={onLogin}
        />
      </AdminShell>
    );
  }
  if (phase === "loading" || phase === "load-error" || phase === "not-found") {
    return (
      <AdminShell authenticated={false}>
        <section className="users-panel users-message">
          <h1 ref={heading} tabIndex={-1}>
            {phase === "loading"
              ? "対象の現在値を取得しています…"
              : phase === "not-found"
                ? "対象の一般ユーザーは見つかりません"
                : "対象の現在値を取得できませんでした"}
          </h1>
          <p>
            {phase === "loading"
              ? "認証状態と編集操作の準備を確認しています。"
              : phase === "not-found"
                ? "対象は現在存在しません。保存完了とは扱わず、一覧を確認してください。"
                : "時間をおいて、現在値の取得をもう一度お試しください。"}
          </p>
          {phase !== "loading" && (
            <button
              type="button"
              onClick={phase === "not-found" ? onCurrent : controller.retry}
            >
              {phase === "not-found" ? "一覧を確認する" : "もう一度確認する"}
            </button>
          )}
        </section>
      </AdminShell>
    );
  }
  return (
    <AdminShell authenticated>
      <UserEditForm
        controller={controller}
        onCancel={onCancel}
        onCurrent={onCurrent}
      />
    </AdminShell>
  );
}
