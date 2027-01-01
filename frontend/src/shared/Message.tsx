import { MessageBar, MessageBarBody } from "@fluentui/react-components";
import type { ReactElement, ReactNode, Ref } from "react";
interface MessageProps {
  readonly children: ReactNode;
  readonly focusRef?: Ref<HTMLDivElement>;
  readonly intent?: "info" | "error" | "warning" | "success";
}
export function Message({
  children,
  focusRef,
  intent = "error",
}: MessageProps): ReactElement {
  return (
    <div
      className="operation-message"
      ref={focusRef}
      tabIndex={-1}
      role={intent === "info" || intent === "success" ? "status" : "alert"}
    >
      <MessageBar layout="multiline" intent={intent}>
        <MessageBarBody>{children}</MessageBarBody>
      </MessageBar>
    </div>
  );
}
