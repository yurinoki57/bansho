import { useEffect, useRef, type ReactElement } from "react";
import { Console } from "../../shared/AdminShell";
import { SuccessToast } from "../../shared/SuccessToast";
import { Message } from "../../shared/Message";
import { PasswordChange } from "./PasswordChange";
import { LogoutButton } from "./LogoutButton";
import { Button } from "@fluentui/react-components";
import { EmailRegistration } from "./EmailRegistration";
import { Profile } from "./Profile";
import { useAccount } from "./use-account";
interface Props {
  readonly initial: {
    readonly userId: string;
    readonly displayName: string;
    readonly emailStatus?: "verified" | "pending" | "empty" | undefined;
    readonly email?: string | undefined;
    readonly emailRequest?: string | undefined;
    readonly section: "email" | "home" | "profile" | "security" | "password";
    readonly version: string;
    readonly csrfToken: string;
    readonly operationId: string;
    readonly logoutToken: string;
  };
  readonly reload: () => void;
}
export function AccountPage({ initial, reload }: Props): ReactElement {
  const { busy, result, send } = useAccount(reload);
  const saved = result?.kind === "saved";
  const section = saved ? "home" : initial.section;
  const name = saved ? result.displayName : initial.displayName;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (result) {
      title.current?.focus();
    }
  }, [result]);
  const proof = {
    operationId: initial.operationId,
    csrfToken: initial.logoutToken,
  };
  if (result?.kind === "ended" || result?.kind === "uncertain") {
    const ended = result.kind === "ended";
    return (
      <main className="login-page">
        <section className="login">
          <div className="card">
            <h1 ref={title} tabIndex={-1}>
              {ended ? "ログアウトしました" : "ログアウト結果を確認できません"}
            </h1>
            {ended ? (
              <>
                <p>
                  このブラウザーで同じログインを使っていたアプリもログアウトしました。
                </p>
                <a className="button-link" href="/account">
                  ログインへ
                </a>
              </>
            ) : (
              <>
                <Message intent="warning">
                  ログアウトを再送せず、現在のログイン状態を確認してください。
                </Message>
                <Button
                  disabled={busy}
                  onClick={() => {
                    send("/account/logout/status", proof);
                  }}
                >
                  {busy ? "確認中…" : "状態を確認"}
                </Button>
              </>
            )}
          </div>
        </section>
      </main>
    );
  }
  if (result?.kind === "changed") {
    return (
      <main className="login-page">
        <section className="login">
          <div className="card">
            <h1 ref={title} tabIndex={-1}>
              パスワードを変更しました
            </h1>
            <p>
              すべての端末からログアウトしました。新しいパスワードでログインしてください。
            </p>
            <a className="button-link" href="/account">
              ログインへ
            </a>
          </div>
        </section>
      </main>
    );
  }
  if (result?.kind === "expired") {
    return (
      <main className="admin-content">
        <h1 tabIndex={-1} ref={title}>
          ログインの有効期限が切れました
        </h1>
        <a href="/account">ログインへ</a>
      </main>
    );
  }
  return (
    <Console
      account
      accountActions={
        <LogoutButton
          userId={initial.userId}
          busy={busy}
          confirm={() => {
            send("/account/logout", proof);
          }}
        />
      }
    >
      <section className="account-content">
        {section !== "home" && (
          <nav className="account-crumbs" aria-label="パンくず">
            <a href="/account">アカウント情報</a>
            {section === "password" && (
              <>
                {" "}
                / <a href="/account/security">認証方法</a>
              </>
            )}
          </nav>
        )}
        <h1 tabIndex={-1} ref={title}>
          {
            {
              home: "アカウント情報",
              email: "メールアドレス",
              profile: "プロフィール",
              security: "認証方法",
              password: "パスワードの変更",
            }[section]
          }
        </h1>
        {section === "email" ? (
          <EmailRegistration
            address={initial.email ?? ""}
            requestId={initial.emailRequest ?? ""}
            busy={busy}
            result={result?.kind}
            submit={(path, data) => {
              send(path, {
                ...data,
                csrfToken: initial.csrfToken,
                version: Number(initial.version),
              });
            }}
          />
        ) : result &&
          ["conflict", "network", "unknown"].includes(result.kind) ? (
          <>
            <Message intent="warning">
              {result.kind === "conflict"
                ? "内容が更新されました。最新の情報を確認してください。"
                : section === "password"
                  ? "変更結果を確認できません。再送せず、新しいパスワードでログインをお試しください。"
                  : "保存結果を確認できません。再送せず、最新の表示名を確認してください。"}
            </Message>
            {section === "password" && result.kind !== "conflict" ? (
              <a href="/account">ログインへ</a>
            ) : (
              <a
                href={
                  section === "password"
                    ? "/account/security"
                    : "/account/profile"
                }
              >
                最新の情報を確認
              </a>
            )}
          </>
        ) : section === "security" ? (
          <div className="account-links">
            <div className="account-method">
              <strong>パスワード</strong>
              <span className="muted">設定済み</span>
              <a className="button-link" href="/account/security/password">
                変更
              </a>
            </div>
          </div>
        ) : section === "password" ? (
          <PasswordChange
            busy={busy}
            notice={
              result?.kind === "incorrect"
                ? "現在のパスワードを確認してください。"
                : result?.kind === "limited"
                  ? "試行回数の上限に達しました。時間をおいてお試しください。"
                  : result?.kind === "invalid"
                    ? "入力を確認してください。"
                    : undefined
            }
            submit={(currentPassword, newPassword) => {
              send("/account/password", {
                version: Number(initial.version),
                csrfToken: initial.csrfToken,
                currentPassword,
                newPassword,
              });
            }}
          />
        ) : section === "profile" ? (
          <Profile
            userId={initial.userId}
            name={name}
            busy={busy}
            rejected={result?.kind === "invalid"}
            save={(displayName) => {
              send("/account/profile", {
                displayName,
                version: Number(initial.version),
                csrfToken: initial.csrfToken,
              });
            }}
          />
        ) : (
          <>
            <div className="account-identity">
              <span className="account-avatar" aria-hidden="true">
                {Array.from(name)[0]}
              </span>
              <div>
                <strong>{name}</strong>
                <div className="muted">{initial.userId}</div>
              </div>
            </div>
            <div className="account-links">
              <a href="/account/profile">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 16 16"
                  stroke="currentColor"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="5" r="3" />
                  <path d="M2 15a6 6 0 0 1 12 0" />
                </svg>
                <span>
                  プロフィール<small>ユーザーIDの確認・表示名の変更</small>
                </span>
                <span aria-hidden="true">›</span>
              </a>
              <a href="/account/email">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 16 16"
                  stroke="currentColor"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect x="1" y="3" width="14" height="10" rx="2" />
                  <path d="m2 4 6 5 6-5" />
                </svg>
                <span>
                  メールアドレス
                  <small>
                    {initial.emailStatus === "pending" && !saved
                      ? "確認待ち"
                      : initial.emailStatus === "verified"
                        ? "確認済み"
                        : "未登録"}
                  </small>
                </span>
                <span aria-hidden="true">›</span>
              </a>
              <a href="/account/security">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 16 16"
                  stroke="currentColor"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="5" r="4" />
                  <path d="M8 8l-6 6M4 12l2 2" />
                </svg>
                <span>
                  認証方法<small>パスワードの変更</small>
                </span>
                <span aria-hidden="true">›</span>
              </a>
            </div>
            {saved && <SuccessToast text="表示名を保存しました。" />}
          </>
        )}
      </section>
    </Console>
  );
}
