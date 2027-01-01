import { describe, durations, titles } from "./policy";
import { Button } from "@fluentui/react-components";
import { useRef, useLayoutEffect, type ReactElement } from "react";
import { Message } from "../../shared/Message";
import type { Edit } from "./types";
import { keys, labels } from "./validation";
interface Props {
  edit: Edit;
  busy: boolean;
  cancel: () => void;
  submit: () => void;
}
function show(value: string | string[]): string {
  return typeof value === "string" ? value : value.join("\n");
}
export function AppConfirm({
  edit,
  busy,
  cancel,
  submit,
}: Props): ReactElement {
  const removing = edit.method === "DELETE";
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return (): void => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="delete-confirm registry-dialog"
      aria-labelledby="app-confirm"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          cancel();
        }
      }}
    >
      <section className="user-form registry-confirm" aria-busy={busy}>
        <h2 id="app-confirm">
          {removing
            ? "連携アプリを削除しますか？"
            : edit.method === "PATCH"
              ? "変更を保存しますか？"
              : "登録しますか？"}
        </h2>
        {edit.method !== "POST" && (
          <p>
            {edit.target.displayName}（{edit.target.clientId}）
          </p>
        )}
        {removing ? (
          <>
            <p>
              このアプリのログイン連携と利用権限を削除します。同じ Client ID
              は再利用できません。
            </p>
            <p>ほかのアプリや番所のログインは維持されます。</p>
          </>
        ) : (
          <>
            {edit.method === "POST" && (
              <Message intent="warning">
                登録後、Client Secret
                は一度だけ表示されます。利用権限は別途付与してください。
              </Message>
            )}
            {edit.method === "PATCH" && (
              <Message intent="warning">
                保存すると、このアプリの既存のログイン連携が次の検証で無効になります。再連携が必要です。番所のログイン、他のアプリ、利用権限とSecretは維持されます。開いている画面は強制終了しません。
                {(show(edit.target.redirectUris) !==
                  show(edit.fields.redirectUris) ||
                  show(edit.target.postLogoutRedirectUris) !==
                    show(edit.fields.postLogoutRedirectUris)) &&
                  "戻り先はアプリ側の設定も合わせて更新してください。"}
              </Message>
            )}
            {keys.map((k) =>
              edit.method === "PATCH" &&
              show(edit.target[k]) === show(edit.fields[k]) ? null : (
                <div key={k}>
                  <strong>{labels[k]}</strong>
                  {edit.method === "PATCH" && <s>{show(edit.target[k])}</s>}
                  <p>{show(edit.fields[k])}</p>
                </div>
              ),
            )}
            {(["browserContinuation", ...durations] as const).map((k) => {
              const previous =
                edit.method === "PATCH" ? describe(edit.target, k) : undefined;
              const next = describe(edit.fields, k);
              return previous === next ? null : (
                <div key={k}>
                  <strong>{titles[k]}</strong>
                  {previous && <s>{previous}</s>}
                  <p>{next}</p>
                </div>
              );
            })}
          </>
        )}
        <div className="form-actions">
          <Button disabled={busy} onClick={cancel}>
            キャンセル
          </Button>
          <Button
            disabled={busy}
            className={removing ? "danger" : "primary"}
            onClick={submit}
          >
            {busy
              ? "処理中…"
              : removing
                ? "削除する"
                : edit.method === "PATCH"
                  ? "保存"
                  : "登録"}
          </Button>
        </div>
      </section>
    </dialog>
  );
}
