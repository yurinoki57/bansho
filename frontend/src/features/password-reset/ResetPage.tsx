import { Button, Input } from "@fluentui/react-components";
import { useState, useEffect, useRef, type ReactElement } from "react";
import { Brand } from "../../shared/Brand";
import { HelpLabel } from "../../shared/HelpLabel";
import { Message } from "../../shared/Message";
import { PasswordInput } from "../../shared/PasswordInput";
import { useReset } from "./use-reset";
export function ResetPage({
  csrfToken,
}: {
  readonly csrfToken: string;
}): ReactElement {
  const { step, submit, resend, busy, seconds, notice, login } =
    useReset(csrfToken);
  const [value, setValue] = useState(""),
    [repeat, setRepeat] = useState(""),
    [error, setError] = useState("");
  const first = useRef<HTMLInputElement>(null),
    second = useRef<HTMLInputElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const request = step === "request",
    code = step === "verify",
    password = step === "complete",
    done = step === "done";
  const mismatch = error === "パスワードが一致しません。";
  const title = code
    ? "確認コードの入力"
    : password
      ? "新しいパスワード"
      : done
        ? "再設定が完了しました"
        : step === "expired"
          ? "再申請が必要です"
          : "パスワードの再設定";
  useEffect(() => {
    if (!busy) {
      if (mismatch) {
        second.current?.focus();
      } else if (first.current) {
        first.current.focus();
      } else {
        heading.current?.focus();
      }
    }
  }, [step, busy, error, mismatch]);
  const message = error || notice;
  return (
    <main className="login-page">
      <section className="login" aria-labelledby="reset-title">
        <Brand />
        <div className="card">
          <h1 id="reset-title" ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {done && <p>新しいパスワードでログインしてください。</p>}
          {step === "expired" && (
            <Message>
              この手続きは使えません。最初からやり直してください。
            </Message>
          )}
          {step === "error" && (
            <Message>
              {login
                ? "通信エラーが発生しました。新しいパスワードでログインをお試しください。"
                : "通信エラーが発生しました。もう一度お試しください。"}
            </Message>
          )}
          {(request || code || password) && (
            <form
              noValidate
              aria-busy={busy}
              onSubmit={(e) => {
                e.preventDefault();
                if (busy) {
                  return;
                }
                if (request && !/^[A-Za-z0-9_-]{3,64}$/u.test(value)) {
                  setError("ユーザーIDの形式を確認してください。");
                  first.current?.focus();
                  return;
                }
                if (code && !/^[0-9]{8}$/u.test(value)) {
                  setError("確認コードを8桁で入力してください。");
                  first.current?.focus();
                  return;
                }
                if (password) {
                  if (
                    Array.from(value).length < 15 ||
                    Array.from(value).length > 128 ||
                    /[\p{Cc}\p{Cs}]/u.test(value)
                  ) {
                    setError("15〜128文字で入力してください。");
                    first.current?.focus();
                    return;
                  }
                  if (value !== repeat) {
                    setError("パスワードが一致しません。");
                    second.current?.focus();
                    return;
                  }
                }
                submit(value);
                setError("");
                setValue("");
                setRepeat("");
              }}
            >
              {password ? (
                <>
                  <Message intent="warning">
                    再設定すると、すべての端末でログアウトします。
                  </Message>
                  <p>5分以内に設定してください。</p>
                  {["新しいパスワード", "新しいパスワード（確認）"].map(
                    (label, i) => {
                      const id = i ? "repeat" : "new",
                        invalid = !!message && (i ? mismatch : !mismatch);
                      return (
                        <div className="field" key={id}>
                          {i ? (
                            <label htmlFor={id}>{label}</label>
                          ) : (
                            <HelpLabel
                              name={id}
                              label={label}
                              help="15〜128文字。日本語・記号・空白も使えます。改行やタブは使えません。"
                            />
                          )}
                          <PasswordInput
                            key={String(busy)}
                            inputRef={i ? second : first}
                            id={id}
                            label={label}
                            value={i ? repeat : value}
                            disabled={busy}
                            invalid={invalid}
                            describedBy={invalid ? "reset-error" : undefined}
                            autoComplete="new-password"
                            onChange={(v) => {
                              if (i) {
                                setRepeat(v);
                              } else {
                                setValue(v);
                              }
                              setError("");
                            }}
                          />
                          {invalid && (
                            <p className="hint" role="alert" id="reset-error">
                              {message}
                            </p>
                          )}
                        </div>
                      );
                    },
                  )}
                </>
              ) : (
                <>
                  <p>
                    {code
                      ? "メールに記載された確認コードを入力してください。"
                      : "確認済みのメールアドレスにコードを送ります。"}
                  </p>
                  <div className="field" key={step}>
                    <label htmlFor="reset-input">
                      {code ? "確認コード（8桁）" : "ユーザーID"}
                    </label>
                    <Input
                      id="reset-input"
                      input={{
                        ref: first,
                        inputMode: code ? "numeric" : "text",
                      }}
                      autoComplete={code ? "one-time-code" : "username"}
                      autoCapitalize="none"
                      spellCheck={false}
                      disabled={busy}
                      value={value}
                      aria-invalid={!!message}
                      aria-describedby={message ? "reset-error" : undefined}
                      onChange={(e) => {
                        setValue(e.target.value);
                        setError("");
                      }}
                    />
                    {message && (
                      <p className="hint" role="alert" id="reset-error">
                        {message}
                      </p>
                    )}
                  </div>
                </>
              )}
              <Button type="submit" className="primary" disabled={busy}>
                {password
                  ? busy
                    ? "設定中…"
                    : "パスワードを再設定"
                  : code
                    ? "コードを確認"
                    : busy
                      ? "申請中…"
                      : "確認コードを送信"}
              </Button>
            </form>
          )}
          {!busy && (
            <nav className="reset-links">
              {code && (
                <Button
                  type="button"
                  appearance="transparent"
                  disabled={seconds > 0}
                  onClick={() => {
                    setValue("");
                    setError("");
                    resend();
                  }}
                >
                  {seconds
                    ? "再送まであと" + String(seconds) + "秒"
                    : "確認コードを再送する"}
                </Button>
              )}
              {(step === "expired" || (step === "error" && !login)) && (
                <a href="/password-reset">
                  {step === "expired" ? "再申請する" : "申請に戻る"}
                </a>
              )}
              <a href="/account">
                {login || done ? "アカウント管理にログイン" : "ログインに戻る"}
              </a>
            </nav>
          )}
        </div>
      </section>
    </main>
  );
}
