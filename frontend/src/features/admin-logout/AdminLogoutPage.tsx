import { Message } from "../../shared/Message";
import { Button } from "@fluentui/react-components";
import { Brand } from "../../shared/Brand";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import { AdminShell } from "../../shared/AdminShell";
import { useAdminLogout } from "./use-admin-logout";
import type { AdminLogoutInitial } from "./use-admin-logout";
export interface AdminLogoutPageProps {
  readonly initial: AdminLogoutInitial;
  readonly navigate: (path: string) => void;
  readonly reload: () => void;
  readonly setHidden: (hidden: boolean) => void;
}
export function AdminLogoutPage({
  initial,
  navigate,
  reload,
  setHidden,
}: AdminLogoutPageProps): ReactElement {
  const controller = useAdminLogout(initial, navigate, reload, setHidden),
    phase = controller.phase,
    heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [phase]);
  const confirm = phase === "confirm",
    pending = phase === "pending";
  const title = confirm
    ? "ログアウトしますか？"
    : pending
      ? "ログアウト中…"
      : phase === "expired"
        ? "操作の有効期限が切れました"
        : phase === "changed"
          ? "ログイン状態が変わりました"
          : phase === "absent"
            ? "ログイン状態がありません"
            : phase === "invalid"
              ? "ログアウトの要求を確認できません"
              : "ログアウトの結果を確認できません";
  return (
    <AdminShell authenticated={false}>
      <section className="users-panel logout-card" aria-busy={pending}>
        <Brand />
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {confirm && initial.kind === "ready" ? (
          <>
            <dl className="logout-account">
              <dt>管理ユーザーID</dt>
              <dd>{initial.operation.userId}</dd>
            </dl>
            <p>
              このブラウザーの管理画面からログアウトします。一般ユーザーのログイン状態と、別の端末・ブラウザーのログイン状態は変わりません。
            </p>
            <p className="muted">
              同じログイン状態を共有する別のタブも、次のアクセスから利用できなくなります。すでに表示済みの内容は消去されません。未保存の入力は保存されません。
            </p>
            <div className="form-actions">
              <Button
                onClick={() => {
                  void controller.act("cancel");
                }}
              >
                キャンセル
              </Button>
              <Button
                className="primary button-inline"
                onClick={() => {
                  void controller.act("end");
                }}
              >
                ログアウト
              </Button>
            </div>
          </>
        ) : pending ? (
          <>
            <p role="status">
              処理の結果を確認しています。この画面でお待ちください。
            </p>
            <div className="form-actions">
              <Button disabled className="primary button-inline">
                ログアウト中…
              </Button>
            </div>
          </>
        ) : (
          <>
            <Message intent={phase === "absent" ? "info" : "warning"}>
              {phase === "absent"
                ? "このブラウザーでログアウトする対象がありません。"
                : phase === "changed"
                  ? "確認時とログイン状態が異なるため、この操作ではログアウトしません。現在の対象を確認してください。"
                  : phase === "expired"
                    ? "この確認画面からはログアウトできません。現在のログイン状態を確認して、やり直してください。"
                    : phase === "invalid"
                      ? "不正な要求のため操作を実行しません。正規の入口からやり直してください。"
                      : "通信などの問題で結果が不明です。ログアウト済みとは限りません。自動で再実行はしません。"}
            </Message>
            <div className="form-actions">
              {(phase === "unknown" || phase === "unavailable") &&
              initial.kind === "ready" ? (
                <Button
                  className="primary button-inline"
                  onClick={() => {
                    void controller.act("status");
                  }}
                >
                  状態を確認
                </Button>
              ) : (
                <Button
                  className="primary button-inline"
                  onClick={() => {
                    if (phase === "absent") {
                      navigate("/admin/login");
                    } else {
                      controller.reopen();
                    }
                  }}
                >
                  {phase === "absent"
                    ? "管理ログインへ"
                    : phase === "changed" || phase === "expired"
                      ? "内容を確認する"
                      : "入口へ戻る"}
                </Button>
              )}
            </div>
          </>
        )}
      </section>
    </AdminShell>
  );
}
