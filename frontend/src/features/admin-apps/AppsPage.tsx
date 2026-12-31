import { Button, Checkbox } from "@fluentui/react-components";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { AdminAccessPanel } from "../../shared/AdminAccessPanel";
import { Message } from "../../shared/Message";
import { ResultToast } from "../../shared/SuccessToast";
import { useApps } from "./use-apps";
import { AppForm } from "./AppForm";
import { AppConfirm } from "./AppConfirm";
interface Props {
  onLogin: (reason?: "missing" | "expired") => void;
}
function Receipt({
  id,
  name,
  secret,
  done,
}: {
  id: string;
  name: string;
  secret: string;
  done: () => void;
}): ReactElement {
  const [saved, set] = useState(false);
  return (
    <section className="users-panel user-form registry-form">
      <h2>{name}</h2>
      <Message intent="warning">
        この画面を閉じると Client Secret
        は再表示できません。連携先の安全な保管場所に保存してください。
      </Message>
      <strong>Client ID / Audience</strong>
      <code>{id}</code>
      <strong>Client Secret</strong>
      <code>{secret}</code>
      <p>利用権限はまだ付与されていません。</p>
      <Checkbox
        label="Client Secret を保存しました"
        checked={saved}
        onChange={(_, d) => {
          set(d.checked === true);
        }}
      />
      <div className="form-actions">
        <Button className="primary" disabled={!saved} onClick={done}>
          一覧へ戻る
        </Button>
      </div>
    </section>
  );
}
export function AppsPage({ onLogin }: Props): ReactElement {
  const {
    view,
    load,
    form,
    cancel,
    submit,
    confirm,
    confirmation,
    busy,
    failed,
  } = useApps();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [view]);
  if (
    view.kind === "missing" ||
    view.kind === "expired" ||
    view.kind === "unavailable"
  ) {
    return (
      <AdminShell authenticated={false}>
        <AdminAccessPanel kind={view.kind} onLogin={onLogin} onRetry={load} />
      </AdminShell>
    );
  }
  return (
    <AdminShell authenticated>
      <div className="users-heading">
        <h1 tabIndex={-1} ref={heading}>
          {view.kind === "created"
            ? "連携アプリを登録しました"
            : view.kind === "form"
              ? view.target
                ? "連携アプリを編集"
                : "連携アプリを登録"
              : "連携アプリ"}
        </h1>
        {view.kind === "list" && view.snapshot.apps.length < 8 && (
          <Button
            className="primary"
            onClick={() => {
              form(view.snapshot);
            }}
          >
            <span aria-hidden="true">＋</span>登録
          </Button>
        )}
      </div>
      {view.kind === "loading" && <p role="status">読み込み中…</p>}
      {view.kind === "failed" && (
        <>
          {view.notice && <Message intent="warning">{view.notice}</Message>}
          <Button onClick={load}>一覧を再取得</Button>
          <ResultToast error text="連携アプリを取得できませんでした。" />
        </>
      )}
      {view.kind === "delete-failed" && (
        <>
          <Message>
            削除できませんでした。登録内容は変更されていません。
          </Message>
          <Button onClick={load}>最新の一覧を確認</Button>
        </>
      )}
      {(view.kind === "conflict" || view.kind === "unknown") && (
        <>
          <Message intent="warning">
            {view.kind === "conflict"
              ? "登録内容の重複または変更があります。最新の登録を確認してください。"
              : "処理結果を確認できません。再送せず、一覧で登録内容を確認してください。"}
          </Message>
          <Button onClick={load}>最新の一覧を確認</Button>
        </>
      )}
      {view.kind === "created" && (
        <Receipt
          id={view.app.clientId}
          name={view.app.displayName}
          secret={view.secret}
          done={load}
        />
      )}
      {view.kind === "list" && (
        <>
          {view.notice && <ResultToast text={view.notice} />}
          {view.snapshot.apps.length === 8 && (
            <Message intent="warning">登録上限の8件に達しています。</Message>
          )}
          <section className="users-panel" aria-label="連携アプリ一覧">
            <div className="users-panel-heading">
              <strong>{view.snapshot.apps.length} 件</strong>
              <span className="muted">アプリ名 / Client ID</span>
            </div>
            {!view.snapshot.apps.length && (
              <p className="users-message">
                連携アプリはありません。「登録」から追加できます。
              </p>
            )}
            {view.snapshot.apps.map((app) => (
              <div className="registry-row" key={app.clientId}>
                <div>
                  <strong>{app.displayName}</strong>
                  <code>{app.clientId}</code>
                </div>
                <span className="muted">{app.resourceOrigin}</span>
                <div className="registry-actions">
                  <Button
                    aria-label={app.displayName + "を編集"}
                    onClick={() => {
                      form(view.snapshot, app);
                    }}
                  >
                    編集
                  </Button>
                  <Button
                    className="danger"
                    aria-label={app.displayName + "を削除"}
                    onClick={() => {
                      confirm({ method: "DELETE", target: app });
                    }}
                  >
                    削除
                  </Button>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
      {view.kind === "form" && (
        <AppForm
          target={view.target}
          snapshot={view.snapshot}
          onConfirm={confirm}
          failed={failed}
          cancel={() => {
            cancel(view.snapshot);
          }}
        />
      )}
      {confirmation && (
        <AppConfirm
          edit={confirmation}
          submit={submit}
          busy={busy}
          cancel={() => {
            confirm();
          }}
        />
      )}
    </AdminShell>
  );
}
