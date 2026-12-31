import { Button } from "@fluentui/react-components";
import { ResultToast } from "../../shared/SuccessToast";
import { SaveResult } from "./SaveResult";
import { Message } from "../../shared/Message";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { UserListState, ListNotice } from "./types";
export interface UserListProps {
  readonly state:
    | Extract<UserListState, { readonly kind: "ready" }>
    | { readonly kind: "loading" | "failed" };
  readonly onRetry: () => void;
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
export function UserList({
  state,
  onRetry,
  onAdd,
  notice,
  focusAdd,
  focusEdit,
  onAccess,
  focusAccess,
  onEdit,
  onDelete,
  focusDelete,
}: UserListProps): ReactElement {
  const accessButton = useRef<HTMLButtonElement>(null);
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const heading = useRef<HTMLHeadingElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (
      window.location.hash === "#admin-logout-entry" &&
      state.kind !== "loading"
    ) {
      document.getElementById("admin-logout-entry")?.focus();
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
    } else if (state.kind === "failed" && !notice) {
      retryButton.current?.focus();
    } else if (focusAccess && state.kind !== "loading") {
      (accessButton.current ?? heading.current)?.focus();
    } else if (focusDelete && state.kind !== "loading") {
      const button = deleteButtons.current.get(focusDelete);
      (button ?? heading.current)?.focus();
    } else if (focusEdit && state.kind !== "loading") {
      const button = editButtons.current.get(focusEdit);
      (button ?? heading.current)?.focus();
    } else if (focusAdd && state.kind !== "loading") {
      add.current?.focus();
    } else if (notice?.kind === "unknown") {
      feedback.current?.focus();
    } else {
      heading.current?.focus();
    }
  }, [state, focusAccess, focusAdd, focusEdit, focusDelete, notice]);
  const count =
    state.kind === "ready"
      ? `${String(state.users.length)}人`
      : "件数を確認できません";
  return (
    <section aria-labelledby="users-title" aria-busy={state.kind === "loading"}>
      <div className="users-heading">
        <div>
          <h1 id="users-title" ref={heading} tabIndex={-1}>
            一般ユーザー
          </h1>
          <p className="muted">保護対象を利用するアカウントを管理します。</p>
        </div>
        <Button
          aria-label="一般ユーザーを追加"
          ref={(node: HTMLButtonElement | null) => {
            add.current = node;
          }}
          className="primary"
          type="button"
          disabled={
            state.kind === "loading" ||
            (state.kind === "failed" && notice?.kind === "created")
          }
          onClick={onAdd}
        >
          <span aria-hidden="true">＋</span>追加
        </Button>
      </div>
      {notice && notice.kind !== "unknown" && state.kind === "ready" && (
        <SaveResult notice={notice} />
      )}
      {notice?.kind === "unknown" && (
        <Message focusRef={feedback} intent="warning">
          {notice.operation === "delete"
            ? "現在の一覧です。対象が存在するかどうかだけで、直前の削除操作の成功を証明するものではありません。再操作は削除確認を開き直してください。"
            : notice.operation === "edit"
              ? "現在の一覧です。表示が入力内容と一致していても、直前の操作の成功を証明するものではありません。再操作は編集画面を開き直してください。"
              : "現在の一覧です。表示が入力内容と一致していても、直前の追加操作の成功を証明するものではありません。再操作は追加画面を開き直してください。"}
        </Message>
      )}
      <div className="users-panel">
        <div className="users-panel-heading">
          <p role="status">{count}</p>
          <span className="muted" aria-hidden="true">
            ID / 表示名
          </span>
        </div>
        {state.kind === "ready" && state.users.length > 0 ? (
          <table className="users-table">
            <thead>
              <tr>
                <th scope="col">ユーザーID</th>
                <th scope="col">表示名</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {state.users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <span className="users-mobile-label" aria-hidden="true">
                      ユーザーID
                    </span>
                    <span>{user.userId}</span>
                  </td>
                  <td>
                    <span className="users-mobile-label" aria-hidden="true">
                      表示名
                    </span>
                    <span>{user.displayName}</span>
                  </td>
                  <td>
                    <Button
                      type="button"
                      ref={(node: HTMLButtonElement | null) => {
                        if (node) {
                          editButtons.current.set(user.id, node);
                        } else {
                          editButtons.current.delete(user.id);
                        }
                      }}
                      onClick={() => {
                        onEdit(user.id);
                      }}
                    >
                      編集
                    </Button>
                    <Button
                      type="button"
                      ref={(node: HTMLButtonElement | null) => {
                        if (focusAccess === user.id) {
                          accessButton.current = node;
                        }
                      }}
                      onClick={() => {
                        onAccess(user.id);
                      }}
                    >
                      利用権限
                    </Button>
                    <Button
                      type="button"
                      className="danger"
                      ref={(node: HTMLButtonElement | null) => {
                        if (node) {
                          deleteButtons.current.set(user.id, node);
                        } else {
                          deleteButtons.current.delete(user.id);
                        }
                      }}
                      onClick={() => {
                        onDelete(user.id);
                      }}
                    >
                      削除
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div
            className="users-message"
            role={state.kind === "failed" ? undefined : "status"}
          >
            {state.kind === "failed" ? (
              !notice ? null : (
                <Message
                  intent={notice.kind !== "unknown" ? "warning" : "error"}
                >
                  <h2 className="users-error">
                    {notice.kind === "deleted"
                      ? "削除は完了しましたが、一覧を取得できませんでした"
                      : notice.kind === "updated"
                        ? "変更は完了しましたが、一覧を取得できませんでした"
                        : notice.kind === "created"
                          ? "追加は完了しましたが、一覧を取得できませんでした"
                          : notice.kind === "access"
                            ? "利用権限を保存しましたが、一覧を取得できませんでした"
                            : "一覧を取得できませんでした"}
                  </h2>
                  <p>
                    {notice.kind !== "unknown"
                      ? "保存をやり直さず、一覧の取得だけをもう一度お試しください。"
                      : "時間をおいて、もう一度お試しください。"}
                  </p>
                </Message>
              )
            ) : (
              <>
                <h2>
                  {state.kind === "ready"
                    ? "一般ユーザーはまだいません"
                    : "一般ユーザーを読み込んでいます…"}
                </h2>
                <p>
                  {state.kind === "ready"
                    ? "登録された一般ユーザーがありません。"
                    : "しばらくお待ちください。"}
                </p>
              </>
            )}
            {state.kind === "failed" && (
              <Button
                ref={(node: HTMLButtonElement | null) => {
                  retryButton.current = node;
                }}
                type="button"
                onClick={onRetry}
              >
                {notice && notice.kind !== "unknown"
                  ? "一覧を再取得する"
                  : "もう一度試す"}
              </Button>
            )}
            {state.kind === "failed" && !notice && (
              <ResultToast error text="一覧を取得できませんでした" />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
