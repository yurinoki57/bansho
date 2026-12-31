import { Message } from "../../shared/Message";
import { Button } from "@fluentui/react-components";
import { Dialog, DialogSurface } from "@fluentui/react-components";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { DeleteController } from "./use-user-delete";
export interface UserDeleteConfirmProps {
  readonly controller: DeleteController;
  readonly onCancel: () => void;
  readonly onCurrent: () => void;
}
export function UserDeleteConfirm({
  controller,
  onCancel,
  onCurrent,
}: UserDeleteConfirmProps): ReactElement {
  const { state, reload, submit } = controller;
  const heading = useRef<HTMLHeadingElement>(null);
  const error = useRef<HTMLDivElement>(null);
  const message =
    state.phase === "conflict"
      ? "他の操作で変更されています。現在の対象を取得して確認し直すまで削除しません。"
      : state.phase === "token-rejected"
        ? "操作の有効期限が切れたか、操作を確認できませんでした。削除確認を開き直して現在の対象を確認してください。"
        : state.phase === "unknown"
          ? "操作が完了したか確認できません。一覧または対象を確認してから、操作をやり直してください。"
          : undefined;
  useLayoutEffect(() => {
    if (state.phase === "current") {
      heading.current?.focus();
    }
  }, [state.phase]);
  useLayoutEffect(() => {
    if (message) {
      error.current?.focus();
    }
  }, [state.feedback, message]);
  const target = state.target;
  if (state.phase === "current") {
    return (
      <section className="users-panel user-form">
        <h1 ref={heading} tabIndex={-1}>
          現在の対象を確認
        </h1>
        <p>
          これは現在の内容です。対象が存在するかどうかだけで、直前の削除操作の成功を証明するものではありません。再操作は削除確認を開き直してください。
        </p>
        <dl className="user-details">
          <dt>ユーザーID</dt>
          <dd>{target?.userId}</dd>
          <dt>表示名</dt>
          <dd>{target?.displayName}</dd>
        </dl>
        <div className="form-actions">
          <Button
            type="button"
            onClick={() => {
              reload("confirm");
            }}
          >
            削除確認を開き直す
          </Button>
          <Button type="button" onClick={onCurrent}>
            一覧を確認する
          </Button>
        </div>
      </section>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(_, data) => {
        if (!data.open && state.phase === "ready") {
          onCancel();
        }
      }}
    >
      <DialogSurface
        mountNode={document.querySelector<HTMLElement>(".bansho")}
        className="delete-confirm"
        aria-labelledby="delete-title"
        aria-describedby="delete-impact"
      >
        <section
          className="user-form"
          aria-labelledby="delete-title"
          aria-busy={state.phase === "submitting"}
        >
          <h1 id="delete-title" ref={heading} tabIndex={-1}>
            一般ユーザーを削除
          </h1>
          <p>次の一般ユーザーを削除しますか？</p>
          <dl className="user-details">
            <dt>ユーザーID</dt>
            <dd>{target?.userId}</dd>
            <dt>表示名</dt>
            <dd>{target?.displayName}</dd>
          </dl>
          <p id="delete-impact" className="user-delete-notice">
            削除すると、このユーザーはログイン中でも以後のアクセスができなくなります。この操作は取り消せません。
          </p>
          {message && (
            <Message
              intent={state.phase === "unknown" ? "warning" : "error"}
              focusRef={error}
            >
              {message}
            </Message>
          )}
          <div className="form-actions">
            <Button
              type="button"
              disabled={state.phase !== "ready"}
              onClick={onCancel}
            >
              キャンセル
            </Button>
            <Button
              type="button"
              className="danger"
              disabled={state.phase !== "ready"}
              onClick={() => {
                void submit();
              }}
            >
              {state.phase === "submitting" ? "削除中…" : "削除する"}
            </Button>
          </div>
          {message && (
            <div className="form-actions">
              <Button
                type="button"
                onClick={() => {
                  reload(state.phase === "unknown" ? "current" : "confirm");
                }}
              >
                {state.phase === "unknown"
                  ? "現在の対象を確認する"
                  : state.phase === "token-rejected"
                    ? "削除確認を開き直す"
                    : "現在値を確認する"}
              </Button>
              <Button type="button" onClick={onCurrent}>
                一覧を確認する
              </Button>
            </div>
          )}
        </section>
      </DialogSurface>
    </Dialog>
  );
}
