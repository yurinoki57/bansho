# バックエンドにTypeScriptとHonoを選んだ理由

## 採用した構成

Cloudflareへデプロイする方針と[管理ログイン仕様][spec]を維持し、バックエンドの言語・HTTPフレームワークを比較した記録です。**バックエンドはB案：TypeScript＋Honoを採用します。** [管理認証の設計][architecture]・[詳細仕様][contract]・[開発手順][development]は、TypeScript＋Honoを前提としています。フロントエンドも[選択記録][frontend-options]に従いReact＋Viteを採用します。比較表の評価は番所の要件に対する設計上の判断であり、性能比較の実測結果ではありません。

認証・認可の構造理解を優先します。そのため、どの案でも資格情報照合・セッション・期限・CSRF・管理者境界の判断はApplication・Domainに明示し、フレームワークや認証製品へ一式を委ねません。暗号プリミティブとパスワードKDFには、動作確認した既存実装を使います。

## 選択肢と利点・負担

| 案 | 利点 | 不利な点・追加の負担 | 選ぶ判断基準 |
| --- | --- | --- | --- |
| A：TypeScript＋Workers標準API | Request・Response・HeadersからHTTP処理を直接追える。HTTPフレームワーク固有の抽象が少なく、ブラウザー・CLIと同じ言語で扱える | 経路・メソッド・エラー応答・共通ヘッダー・HTML生成などの組立てと検査を自分で持つ。Cookie解析等には適切な小ライブラリを別途選ぶ必要がある。機能追加で独自の小フレームワークへ膨らみやすい | 認証に加えてHTTP基盤の実装も学びたい。HTTP処理を多く書くことを許容できる |
| B：TypeScript＋Hono | 経路・Cookie・HTML応答・共通処理を整理しやすい。認証判断を外へ置けば、HTTPの繰返しを減らし、セッションやCSRFの処理へ集中できる。ブラウザー・CLIと同じ言語で扱える | HonoのContext・middlewareの順序・応答APIを理解する必要がある。依存更新が増え、規律がなければContextや認証処理が内側へ入り込む。静的な型だけでは外部入力を検証できない | 認証の学習を中心にし、HTTPの共通処理には小さいフレームワークを使いたい |
| C：Python＋FastAPI on Python Workers | Pythonのdataclassや型注釈で業務判断を表現できる。FastAPI・Pydanticで要求検証とAPI仕様を整理しやすく、PythonのCLIと業務処理を共有できる | ブラウザーのTypeScriptとは言語が分かれる。Pywrangler・uv・NodeとWorkersのPython実行環境を扱う。Pythonのパッケージ・KDFがWorkersで使えるか、CPythonと同じ挙動かを確認する必要がある | Pythonで認証ロジックを書くことを重視する。言語を分ける負担とWorkers固有の互換性確認を受け入れられる |
| D：Rust＋workers-rs | enum・Result等で状態と失敗を表現し、依存方向・所有権を明示できる。CLIと共通のRustロジックを持てる | Wasm target・Cargo・WorkersのJS境界が増える。暗号crateや時刻・乱数のWasm対応を確認する必要がある。Rust習得も同時に必要なら、認証学習以外の比重が大きくなる | Rustの型・所有権も学習対象に含めたい、またはRustに習熟していてその表現を使いたい |

Aは[Workers標準のfetch handler][cf-fetch]、Bは[HonoのWeb標準ベースの設計][hono-standard]と[Workers対応][hono-workers]、Cは[Python Workers][cf-python]と[FastAPI対応][cf-fastapi]、Dは[workers-rsによるRust対応][cf-rust]を前提にしています。いずれもCloudflareに公式の実行・接続経路があります。

Python Workersは[対応パッケージの範囲][cf-python-packages]に制約があるため、一般のサーバーで使えるPythonライブラリがそのまま使えるとは判断しません。Rustもnative CLIで動くこととwasm32上で動くことを分けます。B案のnode:crypto用scrypt AdapterをC・Dへそのまま移植できるとは扱いません。

## 選定で重視した点

| 判断軸 | 比較に与える意味 |
| --- | --- |
| 認証処理を自分で追えること | 全案で満たす条件。フレームワークの有無だけで学びの深さを決めない |
| 認証以外に増える学習・保守 | AはHTTP基盤、BはHono、CはPython Workersと複数言語、DはRust・Wasmの比重を確認する |
| APIとブラウザー・CLIの扱いやすさ | A・Bは言語を揃えやすい。C・DもCLIとの共有は可能。HTTPのDTOと内部型はどの案でも分離する |
| Cloudflare固有部分の局所化 | 全案でD1・HTTP・KDFをAdapterへ閉じる。Honoを使う場合もDomain・ApplicationはHonoへ依存させない |
| 期限・競合・障害の検証 | 全案に同じ受け入れ条件を適用する。言語やフレームワークの採用を安全性の証明にしない |
| 費用と性能 | 全案で未実測。TypeScript・Python・Rustの名前だけでFree適合や速度の順位を付けない |

設計上のB案の推奨理由は、今回の学習の中心をセッション・期限・要求検証・失敗処理に置き、HTTP基盤の組立てを少なくできることです。その代わり、Honoへの依存と共通処理の実行順を学び、内側へ依存を漏らさない責任を引き受けます。

AはHTTP基盤を多く実装する負担、C・Dは言語とツールチェーンが分かれる負担を比較しました。本人は、フロントエンドとバックエンドの言語を揃えて運用時のパッケージ管理を扱いやすくする利点を挙げ、「TypeScript+Honoでいきましょう」と明示選択しました。Honoの依存とHTTP層の概念を受け入れ、業務ロジックをHonoへ依存させない方針で進めます。

## 画面技術の選び方

フロントエンドは[画面構成の比較案][frontend-options]で、React＋Vite、サーバー生成HTML＋TypeScript、Vue、Preact、Hono Client Components等を比較します。画面構成は本人がReact＋Viteを選択し、この構成で進めることを了承しました。

## Free／Paidの判断は実測後

[現行のWorkers制限][cf-limits]ではFreeのCPU時間10ms、メモリー128MBが示されています。一方、パスワードKDFの今回のパラメーターで実測した値はありません。**Paidを前提にせず、Free／Paidは未決定**とします。言語・HTTP層の選択とは分けて評価します。

1. 技術構成と測定に使うKDF・パラメーターを合意し、その範囲の検証コード・依存導入へ進む。
2. 同じパラメーターで作成・照合・不存在IDのダミー照合を測る。KDF単体と、入力検証・D1問い合わせを含むログイン要求全体を分ける。
3. 通常・連続・並行要求、初回と反復の条件、使用版、回数、中央値・p95・最大値、失敗数を記録する。壁時計の応答時間、CPU時間、メモリーを混同しない。観測できない値は未測定とする。
4. ローカルworkerdの結果とデプロイ先のCPU計上・制限は分ける。ローカルの壁時計時間だけでFree適合やPaid必須を判定しない。クラウドでの確認は、本人が許可した独立の検証環境・利用枠でのみ行う。
5. Freeの制限に余裕を持って収まると確認できればFreeを候補にする。収まらない場合はPaidの費用と予算設定、または構成・実行場所の見直しを判断する。クラウドでの計測ができなければ要否は未決定のまま残す。

安全性のために選んだKDFの負荷を費用の都合だけで弱めません。また、実測前にPaid用のCPU上限3000msを採用条件にしません。Paidを選ぶ場合の上限も、計測結果と許容する費用・応答時間から決めます。プラン変更・本番デプロイへの許可は技術比較や検証開始の了承とは別です。

## 選択の記録

バックエンドは上記の理由でTypeScript＋Honoに決定しました。フロントエンドはReact＋Viteに決定し、この構成で進めることを本人が了承しました。Free／Paidは実測後の判断として維持します。選択に合わせて構成・詳細仕様・図・検査設計を揃え、了承範囲をPRへ記録します。

<!-- links -->
[frontend-options]: ./frontend-options.md
[spec]: ../specs/admin-login.md
[architecture]: ./admin-auth.md
[contract]: ../detail-specs/admin-auth.md
[development]: ../development.md
[cf-fetch]: https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/
[hono-standard]: https://hono.dev/docs/concepts/web-standard
[hono-workers]: https://hono.dev/docs/getting-started/cloudflare-workers
[cf-python]: https://developers.cloudflare.com/workers/languages/python/
[cf-fastapi]: https://developers.cloudflare.com/workers/languages/python/packages/fastapi/
[cf-python-packages]: https://developers.cloudflare.com/workers/languages/python/packages/
[cf-rust]: https://developers.cloudflare.com/workers/languages/rust/
[cf-limits]: https://developers.cloudflare.com/workers/platform/limits/
<!-- /links -->
