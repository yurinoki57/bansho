import { useLayoutEffect, useRef } from "react";
import type { ReactElement } from "react";
export interface AdminAccessPanelProps {
  readonly kind:
    "checking" | "preparing" | "unavailable" | "missing" | "expired";
  readonly onRetry: () => void;
  readonly onLogin: (reason?: "expired" | "missing") => void;
}
export function AdminAccessPanel({
  kind,
  onRetry,
  onLogin,
}: AdminAccessPanelProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const sent = useRef(false);
  useLayoutEffect(() => {
    if (kind === "expired" || kind === "missing") {
      if (!sent.current) {
        sent.current = true;
        onLogin(kind);
      }
    } else {
      sent.current = false;
      heading.current?.focus();
    }
  }, [kind, onLogin]);
  if (kind === "expired" || kind === "missing") {
    return <h1>管理ログイン画面に移動しています…</h1>;
  }
  return (
    <section className="users-panel users-message">
      <h1 ref={heading} tabIndex={-1}>
        {kind === "preparing"
          ? "追加の準備をしています…"
          : kind === "checking"
            ? "管理認証を確認しています…"
            : "管理認証を確認できませんでした"}
      </h1>
      <p>
        {kind === "preparing"
          ? "認証状態と更新操作の準備を確認しています。"
          : kind === "checking"
            ? "しばらくお待ちください。"
            : "管理内容を表示できません。時間をおいて、もう一度お試しください。"}
      </p>
      {kind === "unavailable" && (
        <button type="button" onClick={onRetry}>
          もう一度確認する
        </button>
      )}
    </section>
  );
}
