import { Message } from "../../shared/Message";
import { Button, Input, Field } from "@fluentui/react-components";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import type { LoginController } from "./use-admin-login";
import { PasswordInput } from "../../shared/PasswordInput";
import { Brand } from "../../shared/Brand";
interface PasswordFieldProps {
  readonly value: string;
  readonly disabled: boolean;
  readonly required: boolean;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
}
function PasswordField({
  value,
  disabled,
  required,
  inputRef,
  onChange,
}: PasswordFieldProps): ReactElement {
  return (
    <div className="field">
      <label htmlFor="password">パスワード</label>
      <PasswordInput
        inputRef={inputRef}
        id="password"
        label="パスワード"
        value={value}
        disabled={disabled}
        invalid={required}
        describedBy={required ? "password-error" : undefined}
        onChange={onChange}
      />
      {required && (
        <p id="password-error" className="hint">
          パスワードを入力してください。
        </p>
      )}
    </div>
  );
}
export interface LoginFormProps {
  readonly controller: LoginController;
}
export function LoginForm({ controller }: LoginFormProps): ReactElement {
  const { state, changeUserId, changePassword, submit } = controller;
  const userId = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.notice !== undefined) {
      notice.current?.focus();
    } else if (state.fields.userId) {
      userId.current?.focus();
    } else if (state.fields.password) {
      password.current?.focus();
    }
  }, [state.feedback, state.notice, state.fields]);
  const disabled = state.phase !== "ready";
  return (
    <main className="login-page">
      <section className="login" aria-labelledby="login-title">
        <Brand />
        <div className="card">
          <span className="badge">管理ユーザー専用</span>
          <h1 id="login-title">管理画面にログイン</h1>
          <p className="muted">一般ユーザーを管理するための入口です。</p>
          {state.notice !== undefined && (
            <Message
              focusRef={notice}
              intent={state.noticeTone === "info" ? "info" : "error"}
            >
              {state.notice}
            </Message>
          )}
          {state.phase === "reopen" && (
            <a href="/admin/login">ログイン画面を開き直す</a>
          )}
          <form
            noValidate
            aria-busy={state.phase === "submitting"}
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Field
              className="field"
              label="ユーザーID"
              validationMessage={
                state.fields.userId ? "ユーザーIDを入力してください。" : null
              }
            >
              <Input
                id="user-id"
                input={{ ref: userId }}
                name="userId"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={state.userId}
                disabled={disabled}
                onChange={(_, data) => {
                  changeUserId(data.value);
                }}
              />
            </Field>
            <PasswordField
              key={state.reset}
              value={state.password}
              inputRef={password}
              disabled={disabled}
              required={state.fields.password !== undefined}
              onChange={changePassword}
            />
            <Button
              appearance="primary"
              className="primary"
              type="submit"
              disabled={disabled}
            >
              {state.phase === "submitting" ? "ログイン中…" : "ログイン"}
            </Button>
          </form>
        </div>
        <p className="footer">
          一般ユーザーのログインは、保護対象のページから案内されます。
        </p>
      </section>
    </main>
  );
}
