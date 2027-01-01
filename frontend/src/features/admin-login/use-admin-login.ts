import { useEffect, useRef, useState } from "react";
import { submitLogin } from "./api";
import { checkLoginInput } from "../../shared/login-input";
import type { RequiredFields } from "../../shared/login-input";

export interface LoginInitial {
  readonly requestId: string;
  readonly csrfToken: string;
  readonly reason: "" | "expired" | "logged-out";
}
export interface LoginState {
  readonly userId: string;
  readonly password: string;
  readonly phase: "ready" | "submitting" | "reopen";
  readonly notice: string | undefined;
  readonly noticeTone: "error" | "info";
  readonly fields: RequiredFields;
  readonly feedback: number;
  readonly reset: number;
}
export interface LoginController {
  readonly state: LoginState;
  readonly changeUserId: (value: string) => void;
  readonly changePassword: (value: string) => void;
  readonly submit: () => Promise<void>;
}
const CREDENTIALS =
  "ユーザーIDまたはパスワードが正しくありません。確認して、もう一度お試しください。";
const UNAVAILABLE =
  "ログイン処理を完了できませんでした。時間をおいて再度お試しください。";
export function useAdminLogin(
  initial: LoginInitial,
  navigate: (path: "/admin") => void,
  reload: () => void,
): LoginController {
  const [state, setState] = useState<LoginState>({
    userId: "",
    password: "",
    phase: "ready",
    notice:
      initial.reason === "expired"
        ? "ログインの有効期限が切れました。再度ログインしてください。"
        : initial.reason === "logged-out"
          ? "ログアウトしました。"
          : undefined,
    noticeTone: initial.reason === "logged-out" ? "info" : "error",
    fields: {},
    feedback: initial.reason !== "" ? 1 : 0,
    reset: 0,
  });
  const busy = useRef(false);
  const generation = useRef(0);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const hide = (): void => {
      generation.current++;
      pending.current?.abort();
    };
    const show = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        reload();
      }
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return (): void => {
      hide();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [reload]);
  function failure(
    notice: string | undefined,
    fields: RequiredFields = {},
    reopen = false,
  ): void {
    setState((previous) => ({
      ...previous,
      password: "",
      phase: reopen ? "reopen" : "ready",
      notice,
      noticeTone: "error",
      fields,
      feedback: previous.feedback + 1,
      reset: previous.reset + 1,
    }));
  }
  async function submit(): Promise<void> {
    if (busy.current || state.phase !== "ready") {
      return;
    }
    const checked = checkLoginInput(state.userId, state.password);
    if (checked.kind === "required") {
      setState((previous) => ({
        ...previous,
        fields: checked.fields,
        notice: undefined,
        feedback: previous.feedback + 1,
      }));
      return;
    }
    if (checked.kind === "invalid") {
      failure(CREDENTIALS);
      return;
    }
    busy.current = true;
    const current = ++generation.current;
    const controller = new AbortController();
    pending.current = controller;
    setState((previous) => ({
      ...previous,
      phase: "submitting",
      fields: {},
      notice: undefined,
    }));
    const timeout = setTimeout(() => {
      controller.abort();
    }, 15000);
    let navigating = false;
    try {
      const result = await submitLogin(
        {
          userId: state.userId,
          password: state.password,
          requestId: initial.requestId,
          csrfToken: initial.csrfToken,
        },
        controller.signal,
      );
      if (generation.current !== current) {
        return;
      }
      switch (result.kind) {
        case "success":
          navigating = true;
          setState((previous) => ({
            ...previous,
            password: "",
            reset: previous.reset + 1,
          }));
          navigate("/admin");
          return;
        case "required":
          failure(undefined, result.fields);
          return;
        case "credentials":
          failure(CREDENTIALS);
          return;
        case "reopen":
          failure("ログイン画面を開き直してください。", {}, true);
          return;
        case "limited":
          failure(
            "試行回数が上限に達しました。時間をおいて再度お試しください。",
          );
          return;
        case "unavailable":
        case "network-failure":
        case "invalid-response":
        case "aborted":
          failure(UNAVAILABLE);
          return;
      }
    } finally {
      clearTimeout(timeout);
      if (generation.current === current) {
        busy.current = navigating;
        pending.current = undefined;
      }
    }
  }
  return {
    state,
    changeUserId: (value): void => {
      setState((previous) => ({ ...previous, userId: value }));
    },
    changePassword: (value): void => {
      setState((previous) => ({ ...previous, password: value }));
    },
    submit,
  };
}
