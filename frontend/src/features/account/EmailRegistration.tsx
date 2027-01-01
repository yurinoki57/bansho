import { Button, Field, Input } from "@fluentui/react-components";
import { useState, useRef, type ReactElement } from "react";
import { HelpLabel } from "../../shared/HelpLabel";
import { PasswordInput } from "../../shared/PasswordInput";
import { Message } from "../../shared/Message";
import type { Result } from "./api";
interface Props {
  readonly address: string;
  readonly requestId: string;
  readonly result: Result["kind"] | undefined;
  readonly busy: boolean;
  readonly submit: (
    path: string,
    data: Readonly<Record<string, string>>,
  ) => void;
}
export function EmailRegistration({
  address,
  requestId,
  busy,
  result,
  submit,
}: Props): ReactElement {
  const [edit, setEdit] = useState(false),
    [email, setEmail] = useState(address),
    [password, setPassword] = useState(""),
    [code, setCode] = useState("");
  const passwordRef = useRef<HTMLInputElement>(null);
  if (result === "unknown" || result === "network" || result === "conflict") {
    return (
      <>
        <Message intent="warning">
          {result === "conflict"
            ? "内容が更新されました。"
            : "処理結果を確認できませんでした。"}
        </Message>
        <a href="/account/email">最新の状態を確認</a>
      </>
    );
  }
  if (result === "disabled") {
    return (
      <Message intent="warning">
        現在、メールアドレスの登録は利用できません。
      </Message>
    );
  }
  if (address && !requestId) {
    return (
      <div className="account-links">
        <div className="account-method">
          <strong>{address}</strong>
          <span>✓ 確認済み</span>
        </div>
      </div>
    );
  }
  if (requestId && !edit) {
    const retry = (
      <Button
        type="button"
        disabled={busy}
        onClick={() => {
          setEdit(true);
          setCode("");
        }}
      >
        送信し直す
      </Button>
    );
    if (result === "invalidCode") {
      return (
        <>
          <Message intent="warning">
            このコードは使えません。新しいコードを取得してください。
          </Message>
          {retry}
        </>
      );
    }
    return (
      <form
        className="account-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit("/account/email/verify", { requestId, code });
          setCode("");
        }}
      >
        <p>
          <strong>{address}</strong>{" "}
          宛ての確認コードを、送信から10分以内に入力してください。
        </p>
        <Field
          label="確認コード（8桁）"
          validationMessage={
            result === "wrongCode" || result === "invalid"
              ? "コードが違います。もう一度入力してください。"
              : null
          }
        >
          <Input
            input={{
              inputMode: "numeric",
              pattern: "[0-9]{8}",
              maxLength: 8,
              required: true,
              autoComplete: "one-time-code",
            }}
            value={code}
            disabled={busy}
            onChange={(e) => {
              setCode(e.target.value);
            }}
          />
        </Field>
        <div className="form-actions">
          <Button appearance="primary" type="submit" disabled={busy}>
            {busy ? "確認中…" : "登録を確定"}
          </Button>
          {retry}
        </div>
      </form>
    );
  }
  return (
    <form
      className="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit("/account/email/send", {
          address: email,
          currentPassword: password,
        });
        setPassword("");
      }}
    >
      {result === "limited" && (
        <Message intent="warning">
          試行回数が上限に達しました。時間をおいてお試しください。
        </Message>
      )}
      {result === "rejected" && (
        <Message intent="warning">
          確認メールを送信できませんでした。宛先を確認してください。
        </Message>
      )}
      <Field
        label={{
          htmlFor: "email",
          children: () => (
            <HelpLabel
              name="email"
              label="メールアドレス"
              help="確認コードを受け取れるアドレスを入力してください。"
            />
          ),
        }}
        validationMessage={
          result === "invalid"
            ? "メールアドレスと現在のパスワードを確認してください。"
            : null
        }
      >
        <Input
          id="email"
          type="email"
          input={{ required: true, maxLength: 254, autoComplete: "email" }}
          disabled={busy}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
          }}
        />
      </Field>
      <div>
        <label htmlFor="email-password">現在のパスワード</label>
        <PasswordInput
          key={String(busy)}
          inputRef={passwordRef}
          id="email-password"
          label="現在のパスワード"
          value={password}
          disabled={busy}
          invalid={result === "incorrect"}
          onChange={setPassword}
        />
        {result === "incorrect" && (
          <div role="alert" className="error">
            現在のパスワードが正しくありません。
          </div>
        )}
      </div>
      <div className="form-actions">
        <Button appearance="primary" type="submit" disabled={busy || !password}>
          {busy ? "送信中…" : "確認コードを送信"}
        </Button>
        <a href="/account">キャンセル</a>
      </div>
    </form>
  );
}
