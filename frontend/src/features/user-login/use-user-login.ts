import { useEffect, useRef, useState } from "react";
import { checkLoginInput } from "../../shared/login-input";
import { submitUserLogin } from "./api";
import type { UserLoginInitial, LoginPhase, LoginFields } from "./types";
export interface UserLoginState {
  readonly userId: string;
  readonly password: string;
  readonly phase: LoginPhase;
  readonly fields: LoginFields;
  readonly notice: string | undefined;
  readonly reset: number;
  readonly feedback: number;
}
export interface UserLoginController {
  readonly state: UserLoginState;
  readonly changeUserId: (value: string) => void;
  readonly changePassword: (value: string) => void;
  readonly submit: () => Promise<void>;
}
export function useUserLogin(
  initial: UserLoginInitial,
  navigate: (path: string) => void,
  reload: () => void,
): UserLoginController {
  const [state, setState] = useState<UserLoginState>({
    userId: "",
    password: "",
    phase:
      initial.kind === "expired"
        ? "expired"
        : initial.kind === "invalid"
          ? "invalid"
          : "ready",
    fields: {},
    notice: undefined,
    reset: 0,
    feedback: 0,
  });
  const busy = useRef(false),
    generation = useRef(0),
    pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const invalidate = (): void => {
      generation.current++;
      pending.current?.abort();
    };
    const hide = (): void => {
      invalidate();
      setState((p) => ({ ...p, password: "", reset: p.reset + 1 }));
    };
    const show = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        reload();
      }
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return (): void => {
      invalidate();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [reload]);
  const failure = (
    notice: string | undefined,
    phase: LoginPhase = "ready",
    fields: LoginFields = {},
  ): void => {
    setState((p) => ({
      ...p,
      password: "",
      reset: p.reset + 1,
      feedback: p.feedback + 1,
      notice,
      phase,
      fields,
    }));
  };
  async function submit(): Promise<void> {
    if (
      (initial.kind !== "ready" && initial.kind !== "account") ||
      busy.current ||
      (state.phase !== "ready" && state.phase !== "unknown")
    ) {
      return;
    }
    const checked = checkLoginInput(state.userId, state.password);
    if (checked.kind === "required") {
      setState((p) => ({
        ...p,
        phase: "ready",
        fields: checked.fields,
        notice: undefined,
        feedback: p.feedback + 1,
      }));
      return;
    }
    if (checked.kind === "invalid") {
      const fields: LoginFields = {
        userId: /^[A-Za-z0-9_-]{3,64}$/u.test(state.userId)
          ? undefined
          : "format",
        password:
          checkLoginInput("valid-id", state.password).kind === "valid"
            ? undefined
            : "format",
      };
      setState((p) => ({
        ...p,
        phase: "ready",
        fields,
        notice: undefined,
        feedback: p.feedback + 1,
      }));
      return;
    }
    busy.current = true;
    const current = ++generation.current,
      controller = new AbortController();
    pending.current = controller;
    const input = {
      userId: state.userId,
      password: state.password,
      requestId: initial.requestId,
      csrfToken: initial.csrfToken,
    };
    setState((p) => ({
      ...p,
      password: "",
      reset: p.reset + 1,
      phase: "submitting",
      notice: undefined,
      fields: {},
    }));
    const timer = setTimeout(() => {
      controller.abort();
    }, 15000);
    let navigating = false;
    try {
      const result = await submitUserLogin(
        input,
        initial.kind === "account"
          ? "/account"
          : "/oidc/continue?request=" + initial.authorizationRequestId,
        controller.signal,
      );
      if (generation.current !== current) {
        return;
      }
      switch (result.kind) {
        case "success":
          navigating = true;
          navigate(result.next);
          return;
        case "fields":
          failure(undefined, "ready", result.fields);
          return;
        case "credentials":
          failure(
            "ユーザーIDまたはパスワードが正しくありません。確認して、もう一度お試しください。",
          );
          return;
        case "limited":
          failure(
            "ログインの試行回数が上限に達しました。約5分後を目安に、もう一度お試しください。",
          );
          return;
        case "expired":
          failure(undefined, "expired");
          return;
        case "invalid":
          failure(undefined, "invalid");
          return;
        case "unavailable":
        case "unknown":
          failure(undefined, "unknown");
          return;
      }
    } finally {
      clearTimeout(timer);
      if (generation.current === current) {
        busy.current = navigating;
        pending.current = undefined;
      }
    }
  }
  return {
    state,
    submit,
    changeUserId: (value): void => {
      setState((p) => ({ ...p, userId: value }));
    },
    changePassword: (value): void => {
      setState((p) => ({ ...p, password: value }));
    },
  };
}
