import { InfoLabel, Input, Select } from "@fluentui/react-components";
import { useRef, useEffect, useState, type ReactElement } from "react";
import {
  durations,
  limits,
  ranges,
  titles,
  units,
  type Draft,
  type PolicyErrors,
} from "./policy";

function HelpLabel({
  name,
  help,
}: {
  name: keyof Draft;
  help: string;
}): ReactElement {
  const [mode, setMode] = useState<"closed" | "preview" | "pinned">("closed");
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
    <InfoLabel
      htmlFor={name}
      info={{
        children: help,
        onMouseEnter: stop,
        onMouseLeave: hide,
        className: "policy-help",
      }}
      infoButton={{
        "aria-label": "の説明",
        onPointerEnter: (e) => {
          if (e.pointerType === "mouse") {
            stop();
            setMode((current) => (current === "closed" ? "preview" : current));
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
            setMode((current) => (current === "closed" ? "preview" : current));
          }
        },
        onBlur: () => {
          setMode("closed");
        },
        popover: {
          open: mode !== "closed",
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
      {titles[name]}
    </InfoLabel>
  );
}
export function PolicyFields({
  draft,
  errors,
  update,
}: {
  draft: Draft;
  errors: PolicyErrors;
  update: (d: Draft) => void;
}): ReactElement {
  const hints = {
    idleSeconds: "空欄ならアプリ独自の無操作制限はありません。",
    absoluteSeconds:
      "無操作期限を設定すると指定できます。空欄なら追加の上限はありません。",
    defaultMaxAge:
      "空欄なら追加の再認証要求はありません。0秒は毎回認証します。アプリの max_age 指定が優先されます。",
  };
  return (
    <section className="session-policy" aria-labelledby="policy-heading">
      <h2 id="policy-heading">セッションポリシー</h2>
      <HelpLabel
        name="browserContinuation"
        help="有効なら番所での最後の本人操作から72時間以内は共有ログインで短期セッションを再発行できます。無効なら無操作4時間または開始から12時間で再ログインが必要です。自動照会では延長しません。アプリ独自の期限でさらに制限できます。"
      />
      <Select
        id="browserContinuation"
        value={String(draft.browserContinuation ?? "")}
        onChange={(_, d) => {
          update({
            ...draft,
            browserContinuation:
              d.value === "" ? undefined : d.value === "true",
          });
        }}
      >
        <option value="">未設定（無効）</option>
        <option value="true">有効</option>
        <option value="false">無効</option>
      </Select>
      {durations.map((k) => {
        const disabled =
          k === "absoluteSeconds" &&
          !draft.idleSeconds.value &&
          !draft.absoluteSeconds.value;
        const input = draft[k];
        return (
          <div className="policy-setting" key={k}>
            <HelpLabel name={k} help={ranges[k] + "。" + hints[k]} />
            <div className="policy-duration">
              <Input
                id={k}
                disabled={disabled}
                inputMode="numeric"
                placeholder="未設定"
                value={input.value}
                aria-invalid={!!errors[k]}
                aria-describedby={errors[k] ? k + "-error" : undefined}
                onChange={(_, d) => {
                  update({ ...draft, [k]: { ...input, value: d.value } });
                }}
              />
              <Select
                aria-label={titles[k] + "の単位"}
                disabled={disabled}
                value={String(input.factor)}
                onChange={(_, d) => {
                  update({
                    ...draft,
                    [k]: { ...input, factor: Number(d.value) },
                  });
                }}
              >
                {units
                  .filter((u) => u.factor <= limits[k])
                  .map((u) => (
                    <option key={u.factor} value={u.factor}>
                      {u.name}
                    </option>
                  ))}
              </Select>
            </div>
            {errors[k] && (
              <p role="alert" id={k + "-error"} className="field-error">
                {errors[k]}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
