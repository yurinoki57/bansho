import { Button, Input } from "@fluentui/react-components";
import { useState } from "react";
import type { ReactElement, RefObject } from "react";
export interface PasswordInputProps {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly describedBy?: string | undefined;
  readonly autoComplete?: "current-password" | "new-password";
  readonly onChange: (value: string) => void;
}
export function PasswordInput({
  inputRef,
  id,
  label: fieldLabel,
  value,
  disabled,
  invalid,
  describedBy,
  autoComplete = "current-password",
  onChange,
}: PasswordInputProps): ReactElement {
  const [visible, setVisible] = useState(false);
  const label = visible ? `${fieldLabel}を隠す` : `${fieldLabel}を表示`;
  return (
    <div className="password">
      <Input
        input={{ ref: inputRef }}
        id={id}
        name="password"
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
      <Button
        type="button"
        disabled={disabled}
        aria-label={label}
        title={label}
        aria-controls={id}
        aria-pressed={visible}
        onClick={() => {
          setVisible(!visible);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          {visible ? (
            <path d="m3 3 18 18M10.6 5.1 12 5c6.5 0 10 7 10 7a20 20 0 0 1-3 3.8M6.2 6.2A22 22 0 0 0 2 12s3.5 7 10 7a12 12 0 0 0 5.8-1.8M9.9 9.9a3 3 0 0 0 4.2 4.2" />
          ) : (
            <>
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
              <circle cx="12" cy="12" r="3" />
            </>
          )}
        </svg>
      </Button>
    </div>
  );
}
