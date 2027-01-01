import { Message } from "../../shared/Message";
import { Button, Input } from "@fluentui/react-components";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { Brand } from "../../shared/Brand";
import { PasswordInput } from "../../shared/PasswordInput";
import { useUserLogin } from "./use-user-login";
import type { UserLoginInitial } from "./types";
interface Props {
  readonly initial: UserLoginInitial;
  readonly navigate: (path: string) => void;
  readonly reload: () => void;
}
export function UserLoginPage({
  initial,
  navigate,
  reload,
}: Props): ReactElement {
  const { state, submit, changeUserId, changePassword } = useUserLogin(
    initial,
    navigate,
    reload,
  );
  const notice = useRef<HTMLDivElement>(null),
    userId = useRef<HTMLInputElement>(null),
    password = useRef<HTMLInputElement>(null);
  const account = initial.kind === "account";
  const phase = state.phase,
    hasContext = initial.kind === "ready" || initial.kind === "expired";
  const errorView =
    phase === "expired" ||
    phase === "invalid" ||
    initial.kind === "unavailable";
  const title =
    phase === "expired"
      ? "ログイン操作の有効期限が切れました"
      : phase === "invalid"
        ? "ログイン要求が無効です"
        : initial.kind === "unavailable"
          ? "ログイン画面を確認できません"
          : "ログイン";
  const message =
    phase === "unknown"
      ? account
        ? "ログインの完了を確認できませんでした。現在の状態を確認してください。"
        : "ログインの完了を確認できませんでした。保護対象のページで現在の状態を確認してください。"
      : (state.notice ??
        ((account || initial.kind === "ready") &&
        initial.expiredSession &&
        phase === "ready" &&
        state.feedback === 0
          ? "ログインの有効期限が切れました。もう一度ログインしてください。"
          : undefined));
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (errorView) {
      titleRef.current?.focus();
    } else if (message) {
      notice.current?.focus();
    } else if (state.fields.userId) {
      userId.current?.focus();
    } else if (state.fields.password) {
      password.current?.focus();
    } else if (state.feedback === 0) {
      titleRef.current?.focus();
    }
  }, [state.feedback, message, state.fields, errorView]);
  const form = (account || initial.kind === "ready") && !errorView;
  return (
    <main className="login-page">
      <section className="login" aria-labelledby="user-login-title">
        {account ? (
          <div className="brand">
            <span className="mark">番</span>
            <strong>番所</strong> / アカウント管理
          </div>
        ) : (
          <Brand />
        )}
        <div className="card">
          <h1 id="user-login-title" tabIndex={-1} ref={titleRef}>
            {title}
          </h1>
          {!errorView && hasContext && (
            <p className="muted resource-origin">
              <strong>{initial.displayName}</strong>
              <br />
              {initial.resourceOrigin}
            </p>
          )}
          {!errorView && message && (
            <Message
              focusRef={notice}
              intent={phase === "unknown" ? "warning" : "error"}
            >
              {message}
            </Message>
          )}
          {errorView && (
            <Message>
              {initial.kind === "unavailable"
                ? "時間をおいて、もう一度お試しください。"
                : account
                  ? "ログインをやり直してください。"
                  : "保護対象のページからログインをやり直してください。"}
            </Message>
          )}
          {phase === "expired" && hasContext && (
            <Button
              className="primary"
              type="button"
              onClick={() => {
                navigate(initial.resourceOrigin + "/");
              }}
            >
              保護対象からやり直す
            </Button>
          )}
          {phase === "unknown" && hasContext && (
            <Button
              type="button"
              onClick={() => {
                navigate(initial.resourceOrigin + "/");
              }}
            >
              保護対象の状態を確認
            </Button>
          )}
          {account && (errorView || phase === "unknown") && (
            <Button onClick={reload}>状態を確認</Button>
          )}
          {initial.kind === "unavailable" && (
            <Button className="primary" type="button" onClick={reload}>
              再確認
            </Button>
          )}
          {form && (
            <form
              noValidate
              aria-busy={phase === "submitting"}
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <div className="field">
                <label htmlFor="user-id">ユーザーID</label>
                <Input
                  id="user-id"
                  name="userId"
                  input={{ ref: userId }}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={state.userId}
                  disabled={phase === "submitting"}
                  aria-invalid={state.fields.userId ? true : undefined}
                  aria-describedby={
                    state.fields.userId ? "user-error" : undefined
                  }
                  onChange={(event) => {
                    changeUserId(event.target.value);
                  }}
                />
                {state.fields.userId && (
                  <p className="hint" id="user-error">
                    {state.fields.userId === "required"
                      ? "ユーザーIDを入力してください。"
                      : "ユーザーIDの形式を確認してください。"}
                  </p>
                )}
              </div>
              <div className="field">
                <label htmlFor="password">パスワード</label>
                <PasswordInput
                  key={state.reset}
                  inputRef={password}
                  id="password"
                  label="パスワード"
                  value={state.password}
                  disabled={phase === "submitting"}
                  invalid={!!state.fields.password}
                  describedBy={
                    state.fields.password ? "password-error" : undefined
                  }
                  onChange={changePassword}
                />
                {state.fields.password && (
                  <p className="hint" id="password-error">
                    {state.fields.password === "required"
                      ? "パスワードを入力してください。"
                      : "パスワードの形式を確認してください。"}
                  </p>
                )}
              </div>
              <Button
                className="primary"
                type="submit"
                disabled={phase === "submitting"}
              >
                {phase === "submitting" ? "ログイン中…" : "ログイン"}
              </Button>
            </form>
          )}
          {form && phase !== "submitting" && (
            <nav className="reset-links">
              <a href="/password-reset">パスワードを忘れた方</a>
            </nav>
          )}
        </div>
      </section>
    </main>
  );
}
