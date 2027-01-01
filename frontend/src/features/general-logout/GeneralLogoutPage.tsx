import { Message } from "../../shared/Message";
import { Button } from "@fluentui/react-components";
import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
import { Brand } from "../../shared/Brand";
import { useGeneralLogout } from "./use-general-logout";
import type { GeneralLogoutInitial } from "./types";
export interface GeneralLogoutPageProps {
  readonly initial: GeneralLogoutInitial;
  readonly navigate: (path: string) => void;
  readonly setHidden: (hidden: boolean) => void;
}
export function GeneralLogoutPage({
  initial,
  navigate,
  setHidden,
}: GeneralLogoutPageProps): ReactElement {
  const { phase, act } = useGeneralLogout(initial, navigate, setHidden),
    heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [phase]);
  const op = initial.kind === "op" ? initial.operation : undefined,
    resource =
      op?.resourceOrigin ??
      (initial.kind === "rp" ? initial.resourceOrigin : undefined),
    name = op?.displayName ?? "保護対象アプリ";
  const title =
    phase === "confirm"
      ? "ログアウトしますか？"
      : phase === "pending"
        ? "ログアウト中…"
        : phase === "complete"
          ? "ログアウトしました"
          : phase === "op-ended"
            ? "番所からログアウトしました"
            : phase === "absent"
              ? "ログイン状態がありません"
              : phase === "invalid"
                ? "ログアウトの要求を確認できません"
                : phase === "expired"
                  ? "操作の有効期限が切れました"
                  : phase === "changed"
                    ? "ログイン状態が変わりました"
                    : phase === "partial"
                      ? "ログアウトが一部残っています"
                      : phase === "remaining"
                        ? "保護対象アプリの操作が残っています"
                        : "ログアウトの結果を確認できません";
  const observe =
    phase === "unknown" || phase === "unavailable" || phase === "partial";
  function reopen(): void {
    navigate(resource ? resource + "/bansho/logout" : "/oidc/logout");
  }
  return (
    <div className="app">
      <header className="app-header">
        <Brand />
        <span className="muted">{name}</span>
      </header>
      <main className="admin-content">
        <section
          className="users-panel logout-card"
          aria-busy={phase === "pending"}
        >
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {phase === "confirm" && op ? (
            <>
              <dl className="logout-account">
                <dt>ユーザーID</dt>
                <dd>{op.userId || "終了対象のログイン"}</dd>
              </dl>
              <p>
                {op.rpBound
                  ? `このブラウザーの番所と${name}からログアウトします。`
                  : `このブラウザーの番所からログアウトします。${name}の終了はこの操作だけでは確認できません。`}
                管理画面と、別の端末・ブラウザーのログイン状態は変わりません。
              </p>
              <p className="muted">
                同じログイン状態を共有する別のタブも、次のアクセスから利用できなくなります。すでに表示済みの内容は消去されません。未保存の入力は保存されません。
              </p>
              <div className="form-actions">
                <Button
                  onClick={() => {
                    void act("cancel");
                  }}
                >
                  キャンセル
                </Button>
                <Button
                  className="primary button-inline"
                  onClick={() => {
                    void act("end");
                  }}
                >
                  ログアウト
                </Button>
              </div>
            </>
          ) : phase === "pending" ? (
            <>
              <p role="status">
                処理の結果を確認しています。この画面でお待ちください。
              </p>
              <Button disabled className="primary button-inline">
                ログアウト中…
              </Button>
            </>
          ) : (
            <>
              <Message
                intent={
                  phase === "complete"
                    ? "success"
                    : phase === "absent"
                      ? "info"
                      : "warning"
                }
              >
                {phase === "complete"
                  ? `番所と${name}のログアウトが完了しました。`
                  : phase === "op-ended"
                    ? "番所のログアウトが完了しました。保護対象アプリの終了は確認できていません。"
                    : phase === "partial"
                      ? "番所はログアウト済みです。保護対象アプリのログアウトは完了を確認できていません。"
                      : phase === "remaining"
                        ? "番所はログアウト済みです。保護対象アプリのログイン状態が残っています。残りのログアウトを続けてください。"
                        : phase === "changed"
                          ? "確認時とログイン状態が異なるため、この操作ではログアウトしません。現在の対象を確認してください。"
                          : phase === "expired"
                            ? "この確認画面からはログアウトできません。現在のログイン状態を確認して、やり直してください。"
                            : phase === "invalid"
                              ? "不正な要求のため操作を実行しません。正規の入口からやり直してください。"
                              : phase === "absent"
                                ? initial.kind === "rp"
                                  ? "保護対象アプリのログイン状態がありません。番所のログイン状態は別に確認してください。"
                                  : "このブラウザーでログアウトする対象がありません。"
                                : "通信などの問題で結果が不明です。ログアウト済みとは限りません。自動で再実行はしません。"}
              </Message>
              <div className="form-actions">
                {observe && initial.kind !== "error" ? (
                  <Button
                    className="primary button-inline"
                    onClick={() => {
                      void act("status");
                    }}
                  >
                    状態を確認
                  </Button>
                ) : phase === "remaining" ? (
                  <Button
                    className="primary button-inline"
                    onClick={() => {
                      void act("continue");
                    }}
                  >
                    ログアウトを続ける
                  </Button>
                ) : phase === "complete" && resource ? (
                  <Button
                    className="primary button-inline"
                    onClick={() => {
                      navigate(resource + "/");
                    }}
                  >
                    保護対象アプリを開く
                  </Button>
                ) : phase === "absent" && initial.kind === "rp" ? (
                  <Button
                    className="primary button-inline"
                    onClick={() => {
                      navigate(initial.issuer + "/oidc/logout");
                    }}
                  >
                    番所のログイン状態を確認
                  </Button>
                ) : (
                  <Button className="primary button-inline" onClick={reopen}>
                    {phase === "changed" || phase === "expired"
                      ? "内容を確認する"
                      : "入口へ戻る"}
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
