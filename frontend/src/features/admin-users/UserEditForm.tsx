import { Message } from "../../shared/Message";
import { Button, Input } from "@fluentui/react-components";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import { createFieldMessage } from "./create-input";
import type { EditController } from "./use-user-edit";
export interface UserEditFormProps {
  readonly controller: EditController;
  readonly onCancel: () => void;
  readonly onCurrent: () => void;
}
export function UserEditForm({
  controller,
  onCancel,
  onCurrent,
}: UserEditFormProps): ReactElement {
  const { state, change, submit, reload, choose } = controller;
  const heading = useRef<HTMLHeadingElement>(null);
  const error = useRef<HTMLDivElement>(null);
  const userId = useRef<HTMLInputElement>(null);
  const displayName = useRef<HTMLInputElement>(null);
  const message =
    state.phase === "conflict"
      ? "他の操作で変更されています。入力を保持したまま現在値を確認し、内容を比較してから再操作してください。"
      : state.phase === "token-rejected"
        ? "操作の有効期限が切れたか、操作を確認できませんでした。編集画面を開き直して現在値と入力を確認してください。"
        : state.phase === "unknown"
          ? "操作が完了したか確認できません。一覧または対象を確認してから、操作をやり直してください。"
          : state.notice;
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [state.phase]);
  useLayoutEffect(() => {
    if (!state.feedback) {
      return;
    }
    if (state.fields.userId) {
      userId.current?.focus();
    } else if (state.fields.displayName) {
      displayName.current?.focus();
    } else if (message) {
      error.current?.focus();
    }
  }, [state.feedback, state.fields, message]);
  const target = state.target;
  if ((state.phase === "compare" || state.phase === "current") && target) {
    const current = state.phase === "current";
    return (
      <section className="users-panel user-form">
        <h1 ref={heading} tabIndex={-1}>
          {current ? "現在の対象を確認" : "現在の内容を確認"}
        </h1>
        <p>
          {current
            ? "これは現在の内容です。入力と一致していても、直前の保存操作の成功を証明するものではありません。再操作は編集画面を開き直してください。"
            : "他の操作で変更された現在の内容と、保持している入力を比較してください。入力を自動で上書きせず、次に使う値は本人が選びます。"}
        </p>
        <h2>現在の内容</h2>
        <dl>
          <dt>ユーザーID</dt>
          <dd>{target.userId}</dd>
          <dt>表示名</dt>
          <dd>{target.displayName}</dd>
        </dl>
        <h2>保持している未保存の入力</h2>
        <dl>
          <dt>ユーザーID</dt>
          <dd>{state.input.userId}</dd>
          <dt>表示名</dt>
          <dd>{state.input.displayName}</dd>
        </dl>
        <div className="form-actions">
          {current ? (
            <Button
              type="button"
              onClick={() => {
                reload("form");
              }}
            >
              編集画面を開き直す
            </Button>
          ) : (
            <>
              <Button
                type="button"
                onClick={() => {
                  choose(false);
                }}
              >
                現在値を使って編集する
              </Button>
              <Button
                type="button"
                onClick={() => {
                  choose(true);
                }}
              >
                入力を保持して編集を続ける
              </Button>
            </>
          )}
          <Button type="button" onClick={onCurrent}>
            一覧を確認する
          </Button>
        </div>
      </section>
    );
  }
  const locked = state.phase !== "ready";
  return (
    <section className="users-panel user-form" aria-labelledby="edit-title">
      <h1 id="edit-title" ref={heading} tabIndex={-1}>
        一般ユーザーを編集
      </h1>
      <p className="muted">ユーザーIDと表示名を変更します。</p>
      {message && !state.fields.userId && (
        <Message
          intent={state.phase === "unknown" ? "warning" : "error"}
          focusRef={error}
        >
          {message}
        </Message>
      )}
      <form
        noValidate
        aria-busy={state.phase === "submitting"}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {(["userId", "displayName"] as const).map((field) => {
          const id = field === "userId" ? "edit-id" : "edit-name";
          const issue = state.fields[field];
          return (
            <div className="field" key={field}>
              <label htmlFor={id}>
                {field === "userId" ? "ユーザーID" : "表示名"}
              </label>
              <Input
                input={{ ref: field === "userId" ? userId : displayName }}
                id={id}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={state.input[field]}
                disabled={locked}
                aria-invalid={!!issue || undefined}
                aria-describedby={`${id}-help${issue ? ` ${id}-error` : ""}`}
                onChange={(e) => {
                  change(field, e.target.value);
                }}
              />
              <p className="field-help" id={`${id}-help`}>
                {field === "userId"
                  ? "3〜64文字の半角英数字・ハイフン・アンダースコア。保存後は小文字で表示します。"
                  : "前後の空白除去後に1〜100文字（Unicodeコードポイント）。改行・タブは使用できません。"}
              </p>
              {issue && (
                <p className="field-error" id={`${id}-error`}>
                  {field === "userId" &&
                  state.notice?.startsWith("このユーザーID")
                    ? state.notice
                    : createFieldMessage(field, issue)}
                </p>
              )}
            </div>
          );
        })}
        <div className="form-actions">
          <Button type="button" disabled={locked} onClick={onCancel}>
            キャンセル
          </Button>
          <Button type="submit" className="primary" disabled={locked}>
            {state.phase === "submitting" ? "保存中…" : "保存する"}
          </Button>
        </div>
      </form>
      {["conflict", "token-rejected", "unknown"].includes(state.phase) && (
        <div className="form-actions">
          <Button
            type="button"
            onClick={() => {
              reload(state.phase === "unknown" ? "current" : "compare");
            }}
          >
            {state.phase === "unknown"
              ? "現在の対象を確認する"
              : state.phase === "token-rejected"
                ? "編集画面を開き直す"
                : "現在値を確認する"}
          </Button>
        </div>
      )}
    </section>
  );
}
