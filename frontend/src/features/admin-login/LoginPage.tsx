import type { ReactElement } from "react";
import { useAdminLogin } from "./use-admin-login";
import type { LoginInitial } from "./use-admin-login";
import { LoginForm } from "./LoginForm";
export interface LoginPageProps {
  readonly initial: LoginInitial;
  readonly reload: () => void;
  readonly navigate: (path: "/admin") => void;
}
export function LoginPage({
  initial,
  navigate,
  reload,
}: LoginPageProps): ReactElement {
  return <LoginForm controller={useAdminLogin(initial, navigate, reload)} />;
}
