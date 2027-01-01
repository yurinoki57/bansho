import { userHelp } from "./user-help";
import { HelpLabel } from "../../shared/HelpLabel";
import { Message } from "../../shared/Message";
import { Button, Input } from "@fluentui/react-components";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import { PasswordInput } from "../../shared/PasswordInput";
import { createFieldMessage } from "./create-input";
import type { CreateController } from "./use-user-create";
export interface UserCreateFormProps {
  readonly controller: CreateController;
  readonly onCancel: () => void;
  readonly onCurrent: () => void;
}
export function UserCreateForm({
  controller,
  onCancel,
  onCurrent,
}: UserCreateFormProps): ReactElement {
  const { state, change, submit, prepare } = controller;
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const userId = useRef<HTMLInputElement>(null);
  const displayName = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const locked = state.phase !== "ready";
  const recovery =
    state.phase === "token-rejected" || state.phase === "unknown";
  const message =
    state.phase === "token-rejected"
      ? "操作の有効期限が切れたか、操作を確認できませんでした。追加画面を開き直して、入力を確認してください。"
      : state.phase === "unknown"
        ? "操作が完了したか確認できません。一覧または対象を確認してから、操作をやり直してください。同じユーザーIDが既に使われている可能性があります。"
        : state.notice;
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (state.feedback === 0) {
      return;
    }
    if (state.fields.userId) {
      userId.current?.focus();
    } else if (state.fields.displayName) {
      displayName.current?.focus();
    } else if (state.fields.password) {
      password.current?.focus();
    } else if (message) {
      notice.current?.focus();
    }
  }, [state.feedback, state.fields, message]);
  const fieldError = (
    field: "userId" | "displayName" | "password",
  ): string | undefined => {
    const error = state.fields[field];
    if (!error) {
      return undefined;
    }
    return field === "userId" && state.notice?.startsWith("このユーザーID")
      ? state.notice
      : createFieldMessage(field, error);
  };
  return (
    <section className="users-panel user-form" aria-labelledby="create-title">
      <h1 id="create-title" ref={heading} tabIndex={-1}>
        一般ユーザーを追加
      </h1>
      <p className="muted">保護対象を利用するアカウントを作成します。</p>
      {message && !state.fields.userId && (
        <Message
          intent={state.phase === "unknown" ? "warning" : "error"}
          focusRef={notice}
        >
          {message}
        </Message>
      )}
      <form
        noValidate
        aria-busy={state.phase === "submitting"}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="field">
          <HelpLabel
            name="create-id"
            label="ユーザーID"
            help={userHelp.userId}
          />
          <Input
            id="create-id"
            input={{ ref: userId }}
            name="userId"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={state.userId}
            disabled={locked}
            aria-invalid={!!state.fields.userId || undefined}
            aria-describedby={
              state.fields.userId ? "create-id-error" : undefined
            }
            onChange={(event) => {
              change("userId", event.target.value);
            }}
          />

          {state.fields.userId && (
            <p id="create-id-error" className="field-error">
              {fieldError("userId")}
            </p>
          )}
        </div>
        <div className="field">
          <HelpLabel
            name="create-name"
            label="表示名"
            help={userHelp.displayName}
          />
          <Input
            id="create-name"
            input={{ ref: displayName }}
            name="displayName"
            autoComplete="off"
            value={state.displayName}
            disabled={locked}
            aria-invalid={!!state.fields.displayName || undefined}
            aria-describedby={
              state.fields.displayName ? "create-name-error" : undefined
            }
            onChange={(event) => {
              change("displayName", event.target.value);
            }}
          />

          {state.fields.displayName && (
            <p id="create-name-error" className="field-error">
              {fieldError("displayName")}
            </p>
          )}
        </div>
        <div className="field">
          <HelpLabel
            name="create-password"
            label="初期パスワード"
            help={userHelp.password}
          />
          <PasswordInput
            key={state.secretRevision}
            inputRef={password}
            id="create-password"
            label="初期パスワード"
            value={state.password}
            disabled={locked}
            invalid={!!state.fields.password}
            autoComplete="new-password"
            describedBy={
              state.fields.password ? "create-password-error" : undefined
            }
            onChange={(value) => {
              change("password", value);
            }}
          />

          {state.fields.password && (
            <p id="create-password-error" className="field-error">
              {fieldError("password")}
            </p>
          )}
        </div>
        <div className="form-actions">
          <Button type="button" disabled={locked} onClick={onCancel}>
            キャンセル
          </Button>
          <Button className="primary" type="submit" disabled={locked}>
            {state.phase === "submitting" ? "追加中…" : "追加する"}
          </Button>
        </div>
      </form>
      {recovery && (
        <div className="form-actions">
          <Button
            type="button"
            onClick={state.phase === "unknown" ? onCurrent : prepare}
          >
            {state.phase === "unknown"
              ? "現在の一覧を確認する"
              : "追加画面を開き直す"}
          </Button>
        </div>
      )}
    </section>
  );
}
