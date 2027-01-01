import {
  Button,
  Toast,
  ToastTitle,
  Toaster,
  ToastTrigger,
  useToastController,
} from "@fluentui/react-components";
import { useEffect, useRef, type ReactElement } from "react";
const TOASTER = "user-changes";
export function SuccessToast({
  text,
}: {
  readonly text: string;
}): ReactElement {
  return <ResultToast text={text} />;
}
export function ResultToast({
  error = false,
  text,
}: {
  readonly text: string;
  readonly error?: boolean;
}): ReactElement {
  const { dispatchToast } = useToastController(TOASTER);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) {
      return;
    }
    shown.current = true;
    dispatchToast(
      <Toast className={error ? "result-toast failed-toast" : "result-toast"}>
        <ToastTitle
          action={
            <ToastTrigger disableButtonEnhancement>
              <Button
                appearance="transparent"
                aria-label="通知を閉じる"
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
              >
                ×
              </Button>
            </ToastTrigger>
          }
        >
          {text}
        </ToastTitle>
      </Toast>,
      {
        intent: error ? "error" : "success",
        politeness: error ? "assertive" : "polite",
      },
    );
  }, [dispatchToast, text, error]);
  // セッション再確認中にrootの外へ操作結果を残さない。
  return (
    <Toaster
      inline
      className="operation-toasts"
      toasterId={TOASTER}
      position="bottom-end"
      limit={3}
      timeout={5000}
      pauseOnHover
      pauseOnWindowBlur
      offset={{ horizontal: 16, vertical: 16 }}
    />
  );
}
