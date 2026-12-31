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
            {edit.method === "PATCH" && (
              <Message intent="warning">
                保存すると、このアプリの既存のログイン連携が無効になります。戻り先を変更する場合はアプリ側の設定も合わせて更新してください。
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
