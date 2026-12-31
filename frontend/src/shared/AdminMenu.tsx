import { appsSelected } from "./admin-location";
import type { ReactElement } from "react";
interface AdminMenuProps {
  readonly account: boolean;
  readonly fixed: boolean;
  readonly wide: boolean;
  readonly expanded: boolean;
  readonly onPin: () => void;
  readonly onClose: () => void;
  readonly onToggle: () => void;
}
export function AdminMenu({
  account,
  fixed,
  wide,
  expanded,
  onPin,
  onClose,
  onToggle,
}: AdminMenuProps): ReactElement {
  const pinLabel = fixed ? "固定を解除" : "メニューを固定";
  return (
    <>
      <div className="menu-heading">
        <strong>番所 / {account ? "アカウント管理" : "管理コンソール"}</strong>
        {wide && (
          <button
            className="icon-action"
            type="button"
            onClick={onPin}
            aria-label={pinLabel}
            title={pinLabel}
            aria-pressed={fixed}
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M9 1l6 6M10 2L6 6l-3 1 6 6 1-3 4-4M6 10l-5 5" />
            </svg>
          </button>
        )}
        <button
          className="icon-action"
          type="button"
          aria-label={
            account ? "アカウントメニューを閉じる" : "管理メニューを閉じる"
          }
          title="閉じる"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {account ? (
        <nav aria-label="アカウント">
          <a href="/account" className="account-link" aria-current="page">
            アカウント情報
          </a>
        </nav>
      ) : (
        <nav aria-label="管理ページ">
          <button
            className="menu-group"
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-controls="user-pages"
          >
            ユーザーと権限<span aria-hidden="true">{expanded ? "⌄" : "›"}</span>
          </button>
          <div hidden={!expanded} id="user-pages">
            <a
              href="/admin"
              aria-current={appsSelected() ? undefined : "page"}
              onClick={(e) => {
                if (appsSelected()) {
                  return;
                }
                e.preventDefault();
                if (!fixed) {
                  onClose();
                }
                document.querySelector<HTMLElement>("main h1")?.focus();
              }}
            >
              一般ユーザー
            </a>
          </div>
          <a
            className="apps-link"
            href="/admin?view=apps"
            aria-current={appsSelected() ? "page" : undefined}
          >
            連携アプリ
          </a>
        </nav>
      )}
    </>
  );
}
