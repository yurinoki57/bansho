import { InfoLabel } from "@fluentui/react-components";
import { useId, useRef, useEffect, useState, type ReactElement } from "react";
export function HelpLabel({
  name,
  label,
  help,
}: {
  name: string;
  label: string;
  help: string;
}): ReactElement {
  const descriptionId = useId();
  const [mode, setMode] = useState<"closed" | "preview" | "pinned">("closed");
  const open = mode !== "closed";
  // キーボード操作から別の項目のホバーへ移っても、説明を重ねない。
  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (): void => {
      setMode("closed");
    };
    const event = "bansho:show-field-help";
    document.dispatchEvent(new Event(event));
    document.addEventListener(event, close);
    return (): void => {
      document.removeEventListener(event, close);
    };
  }, [open]);
  const timer = useRef<number | undefined>(undefined);
  const stop = (): void => {
    window.clearTimeout(timer.current);
  };
  useEffect(
    () => (): void => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  const hide = (): void => {
    stop();
    if (mode !== "preview") {
      return;
    }
    timer.current = window.setTimeout(() => {
      setMode("closed");
    }, 200);
  };
  return (
    <>
      <span hidden id={descriptionId}>
        {label}の説明
      </span>
      <InfoLabel
        htmlFor={name}
        info={{
          children: help,
          onMouseEnter: stop,
          onMouseLeave: hide,
          className: "input-help",
        }}
        infoButton={{
          // 入力欄のラベルを共有せず、説明ボタン固有の名前を参照する。
          "aria-labelledby": descriptionId,
          onPointerEnter: (e) => {
            if (e.pointerType === "mouse") {
              stop();
              setMode((current) =>
                current === "closed" ? "preview" : current,
              );
            }
          },
          onPointerLeave: (e) => {
            if (
              e.pointerType === "mouse" &&
              !e.currentTarget.matches(":focus-visible")
            ) {
              hide();
            }
          },
          onFocus: (e) => {
            if (e.currentTarget.matches(":focus-visible")) {
              setMode((current) =>
                current === "closed" ? "preview" : current,
              );
            }
          },
          onBlur: () => {
            setMode("closed");
          },
          popover: {
            open,
            onOpenChange: (event, data) => {
              stop();
              setMode(
                event.type === "click" && mode !== "pinned"
                  ? "pinned"
                  : data.open
                    ? "preview"
                    : "closed",
              );
            },

            unstable_disableAutoFocus: true,
          },
        }}
      >
        {label}
      </InfoLabel>
    </>
  );
}
