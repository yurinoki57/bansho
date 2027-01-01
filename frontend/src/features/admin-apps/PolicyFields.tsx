import { HelpLabel } from "../../shared/HelpLabel";
import { Input, Select } from "@fluentui/react-components";
import { type ReactElement } from "react";
import {
  durations,
  limits,
  ranges,
  titles,
  units,
  type Draft,
  type PolicyErrors,
} from "./policy";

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
        label={titles.browserContinuation}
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
            <HelpLabel
              label={titles[k]}
              name={k}
              help={ranges[k] + "。" + hints[k]}
            />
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
