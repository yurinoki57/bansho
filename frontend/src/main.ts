import { ResetPage } from "./features/password-reset/ResetPage";
import "./zod-config";
import { createDOMRenderer } from "@fluentui/react-components";
import { GeneralLogoutPage } from "./features/general-logout/GeneralLogoutPage";
import { AdminLogoutPage } from "./features/admin-logout/AdminLogoutPage";
import { AccountPage } from "./features/account/AccountPage";
import { UserLoginPage } from "./features/user-login/UserLoginPage";
import type { InitialPage } from "./bootstrap";
import type { ReactElement } from "react";
import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { readInitialPage } from "./bootstrap";
import { LoginPage } from "./features/admin-login/LoginPage";
import { AdminPage } from "./features/admin-shell/AdminPage";
import { UnavailablePanel } from "./shared/UnavailablePanel";
import { AppTheme } from "./shared/AppTheme";
import "./styles.css";

function createStyleRenderer(
  doc: Document,
): ReturnType<typeof createDOMRenderer> {
  const nonce = doc.querySelector<HTMLScriptElement>(
    'script[type="module"][src="/assets/admin.js"]',
  )?.nonce;
  return createDOMRenderer(doc, {
    styleElementAttributes: nonce ? { nonce } : {},
  });
}
const root = document.getElementById("root");
const navigate = (
  path: "/admin" | "/admin/login" | "/admin/login?reason=expired",
): void => {
  window.location.assign(path);
};
const retry = (): void => {
  window.location.reload();
};
if (root !== null) {
  const initial = readInitialPage(
    Object.fromEntries(Object.entries(root.dataset)),
  );
  root.removeAttribute("data-request-id");
  root.removeAttribute("data-csrf-token");
  root.removeAttribute("data-authorization-request-id");
  root.removeAttribute("data-operation-id");
  root.removeAttribute("data-version");
  root.removeAttribute("data-logout-token");
  root.removeAttribute("data-user-id");
  root.removeAttribute("data-email-status");
  root.removeAttribute("data-email");
  root.removeAttribute("data-email-request");
  root.removeAttribute("data-display-name");
  root.removeAttribute("data-state");
  const navigateUser = (path: string): void => {
    window.location.assign(path);
  };
  function view(initial: InitialPage | undefined): ReactElement {
    switch (initial?.page) {
      case "password-reset":
        return createElement(ResetPage, { csrfToken: initial.csrfToken });
      case "general-logout":
        return createElement(GeneralLogoutPage, {
          initial: {
            kind: "op",
            operation: {
              operationId: initial.operationId,
              csrfToken: initial.csrfToken,
              state: initial.state,
              userId: initial.userId,
              displayName: initial.displayName,
              resourceOrigin: initial.resourceOrigin,
              rpBound: initial.rpBound === "true",
            },
            alreadyEnded: initial.alreadyEnded === "true",
          },
          navigate: navigateUser,
          setHidden: (hidden: boolean): void => {
            root?.toggleAttribute("hidden", hidden);
          },
        });
      case "general-logout-error":
        return createElement(GeneralLogoutPage, {
          initial: { kind: "error", phase: initial.reason },
          navigate: navigateUser,
          setHidden: (hidden: boolean): void => {
            root?.toggleAttribute("hidden", hidden);
          },
        });
      case "rp-logout":
        return createElement(GeneralLogoutPage, {
          initial: {
            kind: "rp",
            phase: initial.phase,
            state: initial.state,
            csrfToken: initial.csrfToken,
            issuer: initial.issuer,
            resourceOrigin: initial.resourceOrigin,
          },
          navigate: navigateUser,
          setHidden: (hidden: boolean): void => {
            root?.toggleAttribute("hidden", hidden);
          },
        });
      case "account":
        return createElement(AccountPage, { initial, reload: retry });
      case "account-login":
        return createElement(UserLoginPage, {
          initial: {
            kind: "account",
            requestId: initial.requestId,
            csrfToken: initial.csrfToken,
            expiredSession: initial.reason === "expired",
          },
          navigate: navigateUser,
          reload: retry,
        });
      case "user-login":
        return createElement(UserLoginPage, {
          initial: {
            kind: "ready",
            displayName: initial.displayName,
            resourceOrigin: initial.resourceOrigin,
            requestId: initial.requestId,
            csrfToken: initial.csrfToken,
            authorizationRequestId: initial.authorizationRequestId,
            expiredSession: initial.reason === "expired",
          },
          navigate: navigateUser,
          reload: retry,
        });
      case "user-login-expired":
        return createElement(UserLoginPage, {
          initial: {
            kind: "expired",
            displayName: initial.displayName,
            resourceOrigin: initial.resourceOrigin,
          },
          navigate: navigateUser,
          reload: retry,
        });
      case "user-login-invalid":
        return createElement(UserLoginPage, {
          initial: { kind: "invalid" },
          navigate: navigateUser,
          reload: retry,
        });
      case "user-login-unavailable":
        return createElement(UserLoginPage, {
          initial: { kind: "unavailable" },
          navigate: navigateUser,
          reload: retry,
        });
      case "login":
        return createElement(LoginPage, {
          initial: {
            requestId: initial.requestId,
            csrfToken: initial.csrfToken,
            reason: initial.reason,
          },
          navigate,
          reload: retry,
        });
      case "admin-logout":
        return createElement(AdminLogoutPage, {
          initial: {
            kind: "ready",
            operation: {
              operationId: initial.operationId,
              csrfToken: initial.csrfToken,
              userId: initial.userId,
            },
          },
          navigate: navigateUser,
          reload: retry,
          setHidden: (hidden: boolean): void => {
            root?.toggleAttribute("hidden", hidden);
          },
        });
      case "admin-logout-error":
        return createElement(AdminLogoutPage, {
          initial: { kind: initial.reason },
          navigate: navigateUser,
          reload: retry,
          setHidden: (hidden: boolean): void => {
            root?.toggleAttribute("hidden", hidden);
          },
        });
      case "admin":
        return createElement(AdminPage, {
          setHidden: (hidden: boolean): void => {
            root?.toggleAttribute("hidden", hidden);
          },
          navigate,
          retry,
        });
      case "unavailable":
      case undefined:
        return createElement(UnavailablePanel, { onRetry: retry });
    }
  }
  createRoot(root).render(
    createElement(
      StrictMode,
      null,
      createElement(AppTheme, {
        renderer: createStyleRenderer(document),
        children: view(initial),
      }),
    ),
  );
}
