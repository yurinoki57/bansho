import { appsSelected } from "./admin-location";
import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { AdminMenu } from "./AdminMenu";
export interface AdminShellProps {
  readonly authenticated: boolean;
  readonly children: ReactNode;
}
const PIN_KEY = "bansho.admin.menuPinned";
function readPin(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}
function viewport(): MediaQueryList | undefined {
  return Reflect.has(window, "matchMedia")
    ? window.matchMedia("(min-width: 761px)")
    : undefined;
}
interface ConsoleProps {
  readonly children: ReactNode;
  readonly account?: boolean;
  readonly accountActions?: ReactNode;
}
export function Console({
  children,
  account = false,
  accountActions,
}: ConsoleProps): ReactElement {
  const [wide, setWide] = useState(() => viewport()?.matches ?? false);
  const key = account ? "bansho.account.menuPinned" : PIN_KEY;
  const label = account ? "アカウントメニュー" : "管理メニュー";
  const [pinned, setPinned] = useState(() => readPin(key));
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const toggle = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const dock = useRef<HTMLElement>(null);
  const fixed = wide && pinned;
  useEffect(() => {
    const media = viewport();
    if (!media) {
      return;
    }
    const resize = (): void => {
      if (
        drawer.current?.open ||
        dock.current?.contains(document.activeElement)
      ) {
        if (drawer.current?.open) {
          drawer.current.close();
        }
        setOpened(false);
        toggle.current?.focus();
      }
      setWide(media.matches);
    };
    media.addEventListener("change", resize);
    return (): void => {
      media.removeEventListener("change", resize);
    };
  }, []);
  function pin(next: boolean): void {
    if (drawer.current?.open) {
      drawer.current.close();
    }
    setOpened(false);
    setPinned(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {
      /* 保存できない環境でも現在の画面では切り替えられる。 */
    }
    toggle.current?.focus();
  }
  function close(): void {
    if (fixed) {
      pin(false);
    } else {
      if (drawer.current?.open) {
        drawer.current.close();
      }
      setOpened(false);
    }
  }
  useEffect(() => {
    if (opened && !fixed && !drawer.current?.open) {
      drawer.current?.showModal();
    }
  }, [opened, fixed]);
  function open(): void {
    setOpened(true);
  }
  const menu = (
    <AdminMenu
      account={account}
      fixed={fixed}
      wide={wide}
      expanded={expanded}
      onToggle={() => {
        setExpanded(!expanded);
      }}
      onClose={close}
      onPin={() => {
        pin(!fixed);
        if (fixed) {
          open();
        }
      }}
    />
  );
  return (
    <>
      <header className="app-header">
        <div className="admin-brand">
          <button
            type="button"
            className="icon-action"
            ref={toggle}
            aria-expanded={fixed || opened}
            aria-controls={fixed ? "admin-dock" : "admin-drawer"}
            aria-haspopup={fixed ? undefined : "dialog"}
            aria-label={label + (fixed ? "の固定を解除" : "を開く")}
            onClick={() => {
              if (fixed) {
                pin(false);
              } else {
                open();
              }
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path stroke="currentColor" d="M2 3h12M2 8h12M2 13h12" />
            </svg>
          </button>
          <span className="mark" aria-hidden="true">
            番
          </span>
          <strong>番所</strong>
          <span className="muted">/</span>
          {account ? "アカウント管理" : "管理コンソール"}
        </div>
        {account ? (
          accountActions
        ) : (
          <div className="header-actions">
            <span className="badge badge-admin">管理ユーザーでログイン中</span>
            <a
              className="button-link"
              id="admin-logout-entry"
              href="/admin/logout"
            >
              ログアウト
            </a>
          </div>
        )}
      </header>
      {!account && (
        <nav className="admin-tabs" aria-label="管理区分">
          <a
            href="/admin"
            aria-current={appsSelected() ? undefined : "page"}
            onClick={(e) => {
              if (appsSelected()) {
                return;
              }
              e.preventDefault();
              document.querySelector<HTMLElement>("main h1")?.focus();
            }}
          >
            一般ユーザー
          </a>
          <a
            href="/admin?view=apps"
            aria-current={appsSelected() ? "page" : undefined}
          >
            連携アプリ
          </a>
        </nav>
      )}
      <dialog
        ref={drawer}
        id="admin-drawer"
        onClose={() => {
          if (!drawer.current?.open) {
            setOpened(false);
          }
        }}
        aria-label={label}
        onClick={(e) => {
          if (
            e.target === e.currentTarget &&
            e.clientX >= e.currentTarget.getBoundingClientRect().right
          ) {
            close();
          }
        }}
      >
        {!fixed && menu}
      </dialog>
      <div className={fixed ? "admin-layout fixed-menu" : "admin-layout"}>
        {fixed && (
          <aside id="admin-dock" ref={dock} aria-label={label}>
            {menu}
          </aside>
        )}
        <main className="admin-content">{children}</main>
      </div>
    </>
  );
}
export function AdminShell({
  authenticated,
  children,
}: AdminShellProps): ReactElement {
  if (authenticated) {
    return <Console>{children}</Console>;
  }
  return <main className="admin-content">{children}</main>;
}
