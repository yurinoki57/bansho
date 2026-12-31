import { Message } from "../../shared/Message";
import { Button } from "@fluentui/react-components";
import { useLayoutEffect, useRef, type ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { useAppAccess } from "./use-app-access";
import type { Access } from "./access-api";
interface Props {
  readonly id: string;
  readonly onLogin: (reason?: "expired" | "missing") => void;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}
function permitted(value: Access): string {
  return (
    value.apps
      .filter((a) => a.allowed)
      .map((a) => a.displayName)
      .join("、") || "なし"
  );
}
function summary(value: Access): string {
  return (
    (value.suspended ? "利用停止中" : "有効") + " ／ 許可：" + permitted(value)
  );
}
export function AppAccessPage({
  id,
  onLogin,
  onCancel,
  onSaved,
}: Props): ReactElement {
  const { state, retry, change, confirm, save } = useAppAccess(id, onSaved);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    title.current?.focus();
  }, [state.kind]);
  if (
    state.kind === "missing" ||
    state.kind === "expired" ||
    state.kind === "unavailable" ||
    state.kind === "loading"
  ) {
    return (
      <AdminShell authenticated={false}>
        <AdminAccessPanel
          kind={state.kind === "loading" ? "checking" : state.kind}
          onLogin={onLogin}
          onRetry={retry}
        />
      </AdminShell>
    );
  }
  if (!("draft" in state)) {
    const unknown = state.kind === "unknown";
    return (
      <AdminShell authenticated>
        <section className="users-panel user-form">
          <h1 tabIndex={-1} ref={title}>
            {unknown
              ? "保存結果を確認できません"
              : state.kind === "not-found"
                ? "対象が見つかりません"
                : state.kind === "token"
                  ? "操作を確認できません"
                  : "利用権限を取得できません"}
          </h1>
          {unknown && (
            <Message intent="warning">
              保存を繰り返さず、現在の状態を確認してください。内容が一致していても、直前の保存が成功したとは限りません。
            </Message>
          )}
          <div className="form-actions">
            <Button onClick={onCancel}>一覧へ</Button>
            {state.kind !== "not-found" && (
              <Button onClick={retry}>
                {unknown ? "現在の状態を確認" : "再取得"}
              </Button>
            )}
          </div>
        </section>
      </AdminShell>
    );
  }
  const { current, draft, kind } = state;
  const changed =
    draft.suspended !== current.suspended ||
    draft.apps.some((app, i) => app.allowed !== current.apps[i]?.allowed);
  return (
    <AdminShell authenticated>
      <section className="users-panel user-form">
        <h1 tabIndex={-1} ref={title}>
          {kind === "edit"
            ? "利用権限"
            : kind === "check"
              ? "変更内容を確認"
              : kind === "saving"
                ? "保存中…"
                : "他の操作で変更されています"}
        </h1>
        <p className="muted">
          {current.user.displayName}（{current.user.userId}）
        </p>
        {kind === "edit" ? (
          <>
            <fieldset className="access-apps">
              <legend>利用を許可するアプリ</legend>
              {draft.apps.map((a) => (
                <label key={a.clientId} className="access-toggle">
                  <input
                    type="checkbox"
                    checked={a.allowed}
                    onChange={() => {
                      change({
                        ...draft,
                        apps: draft.apps.map((b) =>
                          b === a ? { ...b, allowed: !b.allowed } : b,
                        ),
                      });
                    }}
                  />
                  {a.displayName}
                </label>
              ))}
            </fieldset>
            <p className="field-help">
              チェックを外すと、そのアプリは全端末で次のアクセスから利用できなくなります。
            </p>
            <label className="access-toggle">
              <input
                type="checkbox"
                checked={draft.suspended}
                onChange={() => {
                  change({ ...draft, suspended: !draft.suspended });
                }}
              />
              すべてのアプリの利用を停止する
            </label>
            <p role="status" className="access-impact">
              {draft.suspended
                ? "全端末のログインを終了します。停止解除後に利用できるアプリ："
                : "保存後に利用できるアプリ："}
              {permitted(draft)}
            </p>
            <div className="form-actions">
              <Button onClick={onCancel}>キャンセル</Button>
              <Button
                className="primary"
                disabled={!changed}
                onClick={() => {
                  confirm(true);
                }}
              >
                変更を確認
              </Button>
            </div>
          </>
        ) : kind === "saving" ? (
          <p role="status">しばらくお待ちください。</p>
        ) : (
          <>
            <h2>現在</h2>
            <p>{summary(current)}</p>
            <h2>{kind === "conflict" ? "未保存の入力" : "変更後"}</h2>
            <p>{summary(draft)}</p>
            {kind === "conflict" ? (
              <>
                <p>現在の内容から選び直してください。</p>
                <Button onClick={retry}>現在の内容から選び直す</Button>
              </>
            ) : (
              <>
                <p className="access-impact">
                  {draft.suspended
                    ? "すべてのアプリが利用できなくなります。全端末のログインは終了します。"
                    : current.suspended
                      ? "停止を解除します。再ログインが必要です。"
                      : "許可を外したアプリの以前のログインは、再び許可しても使えません。"}
                </p>
                <div className="form-actions">
                  <Button
                    onClick={() => {
                      confirm(false);
                    }}
                  >
                    戻る
                  </Button>
                  <Button className="primary" onClick={save}>
                    保存する
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </section>
    </AdminShell>
  );
}
