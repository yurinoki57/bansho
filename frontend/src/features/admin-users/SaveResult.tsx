import type { ReactElement } from "react";
import { SuccessToast } from "../../shared/SuccessToast";
import type { ListNotice } from "./types";
interface SaveResultProps {
  readonly notice: Exclude<ListNotice, { kind: "unknown" }>;
}
export function SaveResult({ notice }: SaveResultProps): ReactElement {
  const text =
    notice.kind === "access"
      ? "利用権限を保存しました。"
      : `${notice.user.userId}（${notice.user.displayName}）${notice.kind === "created" ? "を追加しました。" : notice.kind === "updated" ? "の変更を保存しました。" : "を削除しました。"}`;
  return <SuccessToast text={text} />;
}
