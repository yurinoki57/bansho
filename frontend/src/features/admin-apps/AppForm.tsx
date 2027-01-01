import { HelpLabel } from "../../shared/HelpLabel";
import { PolicyFields } from "./PolicyFields";
import {
  initialPolicy,
  durations,
  parsePolicy,
  samePolicy,
  type PolicyErrors,
} from "./policy";
import { Button, Field, Input, Textarea } from "@fluentui/react-components";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Message } from "../../shared/Message";
import type { App, Snapshot, Edit } from "./types";
import { labels, keys, validate, type Errors } from "./validation";
interface Props {
  target: App | undefined;
  snapshot: Snapshot;
  failed: boolean;
  onConfirm: (e: Edit) => void;
  cancel: () => void;
}
function lines(value: string): string[] {
  return value
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);
}
export function AppForm({
  target,
  snapshot,
  failed,
  onConfirm,
  cancel,
}: Props): ReactElement {
  const [values, set] = useState({
    displayName: target?.displayName ?? "",
    resourceOrigin: target?.resourceOrigin ?? "",
    redirectUris: target?.redirectUris.join("\n") ?? "",
    postLogoutRedirectUris: target?.postLogoutRedirectUris.join("\n") ?? "",
  });
  const [draft, setDraft] = useState(() => initialPolicy(target));
  const [policyErrors, setPolicyErrors] = useState<PolicyErrors>({});
  const [errors, report] = useState<Errors>({});
  const [unchanged, warn] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (failed || unchanged) {
      feedback.current?.focus();
    }
  }, [failed, unchanged]);
  return (
    <form
      className="user-form registry-form"
      onSubmit={(event) => {
        event.preventDefault();
        const { policy, errors: problems } = parsePolicy(draft);
        setPolicyErrors(problems);
        const fields = {
          ...policy,
          displayName: values.displayName.trim(),
          resourceOrigin: values.resourceOrigin.trim(),
          redirectUris: lines(values.redirectUris),
          postLogoutRedirectUris: lines(values.postLogoutRedirectUris),
        };
        const issues = validate(fields, snapshot.apps, target);
        report(issues);
        const first =
          keys.find((k) => issues[k]) ?? durations.find((k) => problems[k]);
        if (first) {
          document.getElementById(first)?.focus();
          return;
        }
        if (
          target &&
          samePolicy(target, fields) &&
          keys.every(
            (k) => JSON.stringify(target[k]) === JSON.stringify(fields[k]),
          )
        ) {
          warn(true);
          return;
        }
        onConfirm(
          target
            ? { method: "PATCH", target, fields }
            : { method: "POST", expectedVersion: snapshot.revision, fields },
        );
      }}
    >
      {target ? (
        <>
          <strong>Client ID</strong>
          <code>{target.clientId}</code>
          <strong>Audience</strong>
          <code>{target.resourceAudience}</code>
        </>
      ) : (
        <>
          <p>
            Client ID と Audience は登録時に自動発行します。Client Secret
            は登録直後に一度だけ表示します。
          </p>
          <Message intent="warning">
            新規登録時は利用できるユーザーがいません。登録後に一般ユーザーの「利用権限」で設定してください。
          </Message>
        </>
      )}
      {(failed || unchanged) && (
        <Message focusRef={feedback}>
          {unchanged
            ? "変更された項目がありません。"
            : "保存できませんでした。入力は残っています。"}
        </Message>
      )}
      {keys.map((key) => {
        const multiline =
          key === "redirectUris" || key === "postLogoutRedirectUris";
        const update = (value: string): void => {
          set({ ...values, [key]: value });
          warn(false);
          if (errors[key]) {
            report({ ...errors, [key]: undefined });
          }
        };
        return (
          <Field
            key={key}
            label={
              multiline
                ? {
                    htmlFor: key,
                    children: () => (
                      <HelpLabel
                        name={key}
                        label={labels[key]}
                        help="同じオリジンの HTTPS URL を1行に1件入力してください。"
                      />
                    ),
                  }
                : labels[key]
            }
            validationMessage={errors[key] ?? null}
          >
            {multiline ? (
              <Textarea
                id={key}
                rows={2}
                value={values[key]}
                onChange={(_, data) => {
                  update(data.value);
                }}
              />
            ) : (
              <Input
                id={key}
                value={values[key]}
                readOnly={!!target && key === "resourceOrigin"}
                onChange={(_, data) => {
                  update(data.value);
                }}
              />
            )}
          </Field>
        );
      })}
      <PolicyFields
        draft={draft}
        errors={policyErrors}
        update={(next) => {
          setDraft(next);
          warn(false);
          if (Object.keys(policyErrors).length) {
            setPolicyErrors(parsePolicy(next).errors);
          }
        }}
      />
      <div className="form-actions">
        <Button type="button" onClick={cancel}>
          キャンセル
        </Button>
        <Button className="primary" type="submit">
          {target ? "変更を確認" : "登録内容を確認"}
        </Button>
      </div>
    </form>
  );
}
