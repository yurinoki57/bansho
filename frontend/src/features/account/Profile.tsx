import { HelpLabel } from "../../shared/HelpLabel";
import { Button, Field, Input } from "@fluentui/react-components";
import { useState, useRef, type ReactElement } from "react";
import { nameValid } from "./api";
interface Props {
  readonly userId: string;
  readonly name: string;
  readonly busy: boolean;
  readonly rejected: boolean;
  readonly save: (value: string) => void;
}
export function Profile({
  userId,
  name,
  busy,
  rejected,
  save,
}: Props): ReactElement {
  const [value, setValue] = useState(name),
    [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <form
      className="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!nameValid(value)) {
          setInvalid(true);
          ref.current?.focus();
          return;
        }
        save(value);
      }}
    >
      <Field label="ユーザーID">
        <Input readOnly value={userId} />
      </Field>
      <Field
        label={{
          htmlFor: "profile-name",
          children: () => (
            <HelpLabel
              name="profile-name"
              label="表示名"
              help="1〜100文字で入力してください。"
            />
          ),
        }}
        validationMessage={
          invalid
            ? "1〜100文字で入力してください。"
            : rejected
              ? "表示名を確認してください。"
              : null
        }
      >
        <Input
          id="profile-name"
          input={{ ref }}
          value={value}
          disabled={busy}
          onChange={(_, data) => {
            setInvalid(false);
            setValue(data.value);
          }}
        />
      </Field>
      <div className="form-actions">
        {!busy && (
          <a className="button-link" href="/account">
            キャンセル
          </a>
        )}
        <Button className="primary" type="submit" disabled={busy}>
          {busy ? "保存中…" : "保存"}
        </Button>
      </div>
    </form>
  );
}
