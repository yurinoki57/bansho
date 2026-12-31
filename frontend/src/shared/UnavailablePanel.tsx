import type { ReactElement } from "react";
import { Brand } from "./Brand";
export interface UnavailablePanelProps {
  readonly onRetry: () => void;
}
export function UnavailablePanel({
  onRetry,
}: UnavailablePanelProps): ReactElement {
  return (
    <main className="login-page">
      <section className="login" aria-labelledby="unavailable-title">
        <Brand />
        <div className="card">
          <h1 id="unavailable-title">認証状態を確認できません</h1>
          <p>
            認証状態を確認できませんでした。時間をおいて再度お試しください。
          </p>
          <button type="button" onClick={onRetry}>
            再試行
          </button>
        </div>
      </section>
    </main>
  );
}
