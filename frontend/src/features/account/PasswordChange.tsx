import { Button } from "@fluentui/react-components";
import { useState, useRef, type ReactElement } from "react";
import { PasswordInput } from "../../shared/PasswordInput";
import { Message } from "../../shared/Message";
interface Props {
  readonly busy: boolean;
  readonly notice: string | undefined;
  readonly submit: (current: string, next: string) => void;
}
const LABELS = [
  "現在のパスワード",
  "新しいパスワード",
  "新しいパスワード（確認）",
];
function valid(value: string): boolean {
  const count = Array.from(value).length;
  return count >= 15 && count <= 128 && !/[\p{Cc}\p{Cs}]/u.test(value);
}
export function PasswordChange({ busy, notice, submit }: Props): ReactElement {
  const [current, setCurrent] = useState(""),
    [next, setNext] = useState(""),
    [repeat, setRepeat] = useState("");
  const [error, setError] = useState(-1);
  const fields = [
    { ref: useRef<HTMLInputElement>(null), value: current, set: setCurrent },
    { ref: useRef<HTMLInputElement>(null), value: next, set: setNext },
    { ref: useRef<HTMLInputElement>(null), value: repeat, set: setRepeat },
  ];
  return (
    <form
      className="account-form"
      onSubmit={(event) => {
        event.preventDefault();
        const index = !valid(current)
          ? 0
          : !valid(next)
            ? 1
            : repeat !== next
              ? 2
              : -1;
        setError(index);
        if (index !== -1) {
          fields[index]?.ref.current?.focus();
          return;
        }
        submit(current, next);
        setCurrent("");
        setNext("");
        setRepeat("");
      }}
    >
      <Message intent="warning">
        変更すると、この端末を含むすべての端末で番所と連携アプリからログアウトします。
      </Message>
      {notice && <Message>{notice}</Message>}
      {fields.map(({ ref, value, set }, i) => {
        const id = "secret-" + String(i),
          label = LABELS[i] ?? "";
        return (
          <div key={id}>
            <label htmlFor={id}>{label}</label>
            <PasswordInput
              key={String(busy)}
              inputRef={ref}
              id={id}
              label={label}
              value={value}
              disabled={busy}
              invalid={error === i}
              describedBy={
                error === i
                  ? "password-error"
                  : i === 1
                    ? "password-rule"
                    : undefined
              }
              autoComplete={i === 0 ? "current-password" : "new-password"}
              onChange={(v) => {
                set(v);
                setError(-1);
              }}
            />
            {i === 1 && (
              <p className="muted" id="password-rule">
                15〜128文字で入力してください。
              </p>
            )}
            {error === i && (
              <p className="field-error" role="alert" id="password-error">
                {i === 2
                  ? "新しいパスワードが一致しません。"
                  : "15〜128文字で入力してください。"}
              </p>
            )}
          </div>
        );
      })}
      <div className="form-actions">
        {!busy && (
          <a href="/account/security" className="button-link">
            キャンセル
          </a>
        )}
        <Button className="primary" disabled={busy} type="submit">
          {busy ? "変更中…" : "パスワードを変更"}
        </Button>
      </div>
    </form>
  );
}
