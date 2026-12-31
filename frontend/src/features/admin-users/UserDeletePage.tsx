import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { UserDeleteConfirm } from "./UserDeleteConfirm";
import { useUserDelete } from "./use-user-delete";
import type { ListedUser } from "./types";
export interface UserDeletePageProps {
  readonly id: string;
  readonly onDeleted: (user: ListedUser) => void;
  readonly onCancel: () => void;
  readonly onCurrent: () => void;
  readonly onLogin: (reason?: "expired" | "missing") => void;
}
export function UserDeletePage({
  id,
  onDeleted,
  onCancel,
  onCurrent,
  onLogin,
}: UserDeletePageProps): ReactElement {
  const controller = useUserDelete(id, onDeleted);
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
              ? "認証状態と削除操作の準備を確認しています。"
              : phase === "not-found"
                ? "対象は現在存在しません。削除完了とは扱わず、一覧を確認してください。"
                : "管理内容を表示できません。時間をおいて、もう一度お試しください。"}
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
      <UserDeleteConfirm
        controller={controller}
        onCancel={onCancel}
        onCurrent={onCurrent}
      />
    </AdminShell>
  );
}
