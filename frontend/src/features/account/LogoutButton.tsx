import {
  Button,
  Dialog,
  DialogTrigger,
  DialogSurface,
} from "@fluentui/react-components";
import { useState, type ReactElement } from "react";
interface Props {
  readonly userId: string;
  readonly busy: boolean;
  readonly confirm: () => void;
}
export function LogoutButton({ userId, busy, confirm }: Props): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="header-actions">
      <Dialog
        open={open}
        onOpenChange={(_, data) => {
          if (!busy) {
            setOpen(data.open);
          }
        }}
      >
        <DialogTrigger disableButtonEnhancement>
          <Button type="button" disabled={busy}>
            ログアウト
          </Button>
        </DialogTrigger>
        <DialogSurface
          className="delete-confirm account-confirm"
          mountNode={document.querySelector<HTMLElement>(".bansho")}
          aria-labelledby="logout-title"
          aria-describedby="logout-impact"
        >
          <h2 id="logout-title">ログアウトしますか？</h2>
          <p id="logout-impact">
            このブラウザーで {userId}{" "}
            として同じログインを使う番所と連携アプリ（資産管理、Honoma
            など）からログアウトします。
          </p>
          <p className="muted">
            別の端末やブラウザー、管理コンソールのログインは維持されます。
          </p>
          <div className="form-actions">
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
              }}
            >
              キャンセル
            </Button>
            <Button
              type="button"
              disabled={busy}
              className="danger primary"
              onClick={confirm}
            >
              {busy ? "ログアウト中…" : "ログアウト"}
            </Button>
          </div>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
