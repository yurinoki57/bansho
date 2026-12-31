# フロントエンド構成の比較・選択記録

## 判断すること

バックエンドは[技術構成の選択記録][backend-options]に従いTypeScript＋Honoを採用します。フロントエンドは本人の選択によりF1：React＋Viteを採用します。ログインだけでなく、[製品仕様][product]の一般ユーザー一覧・追加・編集・削除までを見据えて比較します。機能の実装範囲や実施順を広げる決定ではありません。

Viteは開発・buildの道具、React等は画面を構成・更新するためのライブラリです。「Viteかサーバー生成HTMLか」は排他的な選択ではなく、サーバー生成HTMLの画面でもブラウザー側のTypeScriptとCSSのbuildにViteを使えます。

比較の評価は番所の要件に対する設計判断です。画面サイズ・速度・開発工数・依存数を実測して順位を付けたものではありません。以下のどの案でも、業務ロジックはTypeScript、依存管理はnpmを基本とし、バックエンドと言語・管理ツールを揃えられます。

## 候補の比較

| 案 | 構成 | 利点 | 負担・注意点 |
| --- | --- | --- | --- |
| F1：React＋Vite | ブラウザーでReactが画面を更新し、HonoのJSON APIを呼ぶ | 一覧・フォーム・通知を部品化し、取得中・送信中・入力エラー・結果不明・再試行の状態を宣言的に表現できる。CloudflareにHono API＋React＋Viteの公式導線がある | React/React DOMと開発・テスト用の依存が増える。state・effect・通信競合を正しく扱う必要がある。入力値と取得済みデータの重複管理を避ける設計が必要 |
| F2：Honoのサーバー生成HTML＋必要なTypeScript | Hono JSX等でHTMLを生成。表示切替・送信中・fetch・フォーカスは小さいブラウザーコードが扱い、Viteでbuildする | クライアントのUIランタイムを増やさず、サーバーが画面を返す処理を追える。ログインだけなら画面の構造を小さく保ちやすい | フォーム・通知・一覧の更新が増えるとDOM操作・状態と表示の同期・イベント解放を自分で持つ。HTMLテンプレートとブラウザーの状態制御の間で同じ表示条件を重複させやすい |
| F3：Vue＋Vite | VueのSingle-File ComponentとTypeScriptで画面を構成し、HonoのJSON APIを呼ぶ | テンプレート・リアクティブな状態・フォーム入力の結び付けでCRUD画面を整理できる。CloudflareにVue＋Viteの公式導線もある | Vueのテンプレート・Composition API・リアクティビティを学ぶ必要がある。vue-tsc・Vite plugin等のVue固有の検査設定が増える。TypeScriptだけを知っていればそのまま扱えるわけではない |
| F4：Preact＋Vite | PreactのJSX・Hooksで画面を構成し、HonoのJSON APIを呼ぶ | 小さいクライアントランタイムを志向しつつ、部品と状態で画面を構成できる | Reactとは差があり、React向けの部品・テストツールを使う場合は対応範囲・compatの挙動を確認する必要がある。番所での配信量と速度の効果は未測定 |
| F5：Hono Client Components＋Vite | hono/jsx/domでブラウザーの画面を更新し、HonoのJSON APIを呼ぶ | HonoのJSX系統でサーバーとクライアントを揃えられ、別のUIライブラリを選ぶ箇所を減らせる | ReactのHooksと互換・部分互換なAPIがあるが、Reactそのものではない。利用する部品・テスト・Hooksの差を確認する必要がある。サーバー側でHonoを使うことだけでは採用理由が十分ではない |

F1の構成は[CloudflareのReact＋Viteガイド][cf-react]と[Honoガイド][cf-hono]、画面の部品・状態による分割は[Reactの説明][react-state]を根拠とします。F2は[Honoのサーバー側JSX][hono-jsx]、F3は[CloudflareのVueガイド][cf-vue]と[VueのTypeScript支援][vue-ts]、F4は[PreactとReactの相違][preact-differences]、F5は[Hono Client Components][hono-dom]を参照しています。

### サーバー生成HTMLの範囲

F2は「JavaScriptを一切使わない」という案ではありません。パスワード表示切替、入力保持、送信中の排他、API応答の検証、エラー後のフォーカス等はブラウザー側にも処理が必要です。必要なDOM制御とテストを自分で書く負担と、React等の依存・概念を引き受ける負担を比べます。

HTMLのform POSTと303で画面全体を更新する方式も可能です。その場合は、現在のJSONログインAPIとfetchを前提にした詳細契約案を更新します。どの方式でも、利用者向け仕様にある失敗時の入力保持・パスワード消去・再試行を満たす必要があります。

[htmx][htmx]でサーバーのHTML断片を差し替える構成も候補です。DOM差し替えの共通処理を減らせる一方、HTML断片の要求・応答、エラー時の差し替え、フォーカス、イベントとCSPの契約を設計する必要があります。F2で部分更新を多用したい場合の追加候補とし、単純なCRUDだから自動的にhtmxを採用するとはしません。配信する場合はnpmから固定版を自分たちの成果物に含め、外部CDNの実行時取得を前提にしません。

## 番所での判断基準

| 判断軸 | F1：React | F2：サーバーHTML＋TypeScript | F3〜F5 |
| --- | --- | --- | --- |
| ログイン画面だけの初期構成 | ランタイム・コンポーネント・状態の設定が加わる | 表示が少ない間は小さく作りやすい | それぞれのランタイム・状態管理の設定が加わる |
| 一覧・追加・編集・削除の保守 | フォーム・通知・一覧を部品と状態で揃えやすい | DOM制御・状態と表示の同期の共通化を自分で持つ | Vue・Preact・Hono Client Componentsの部品・状態モデルで整理できる |
| アクセシビリティ | フォーカス・読み上げ・キーボードを自分たちで検証する | 同左 | 同左。フレームワークだけでは満たさない |
| 認証の学習 | HonoのAPIとセッションの境界を明示して追える | HTTPからHTML応答まで同じサーバーで追える | JSON APIを使う場合の境界はF1と同様 |
| 依存・更新 | Reactと検査ツールの更新を持つ | UIランタイムを減らせるが、TypeScript・Vite・検査ツールは残る | 各ライブラリと固有の型検査・互換性確認を持つ |
| Cloudflareの導入経路 | Hono＋React＋Viteの公式例がある | HonoとWorkersの通常のHTML応答を使う | Vueは公式ガイドあり。Preact・Hono DOMは採用するツールとの接続を確認する |

## 選択と理由

**採用する構成はF1：React＋Viteです。** ログインに加えて、一般ユーザー一覧と追加・編集・削除の状態、入力保持、処理中、再試行、フォーカスを一貫して扱うためです。認証を主な学習対象とする中で、画面状態とDOMを同期させる独自の仕組みを増やす負担を減らせると考えます。これは開発・保守上の判断で、Reactを使えば安全性やアクセシビリティが自動的に満たされるという評価ではありません。

UIランタイムの依存を減らすことを優先し、DOM制御を持つことを受け入れるならF2が適します。テンプレートとリアクティブな入力結合の好みが強ければF3、クライアントランタイムを小さくする優先度が高ければF4・F5を候補にします。本人は比較を確認し、React＋Viteを選択したうえで「OKです。これで進めてください」と明示了承しました。Reactと検査用の依存更新、Hooks・状態管理の負担を受け入れて進めます。

## 採用する構成

- npm workspacesとルートのlockfileでfrontend・backendの依存を管理する。パッケージマネージャーを揃えても、各領域の依存・build・検査は分ける。ReactをWorkerの認証処理へ持ち込まない。
- Reactはブラウザー側の描画に使い、Honoは認証とAPI、HTMLの入口を担当する。ReactのSSR・hydration・Server Components、Next.js等の追加サーバーフレームワークは今回の導入条件にしない。
- ログイン・管理画面のHTML入口はHonoを通し、管理画面はサーバーで認証状態を確認した後だけ返す。公開JS/CSSに管理データを埋め込まない。APIも毎回同じ管理境界で検証する。
- 公式テンプレートのSPA fallbackをそのまま管理画面の配信へ使わない。現在の保護する経路、no-store、CSP、Origin/CSRFと整合するルーティングへ調整する。Reactを選ぶことだけでSPA・クライアントルーターの採用を決めない。
- 機能ごとのHookが通信・古い応答排除・再試行・多重送信を所有し、表示コンポーネントへ検証済みの状態と操作を渡す。API境界はHTTP status・Content-Type・JSON・構造と値を検証し、内部の結果へ変換する。
- パスワードの表示切替は局所状態とし、送信後の秘密情報消去・フォーカスをテストする。ReactがDOMを更新しても、自動的に期待するフォーカスへ移ると仮定しない。
- 採用後にReact・React DOM・Vite plugin・型・Hooks lint・Testing Library等の互換版を選び、既存の構成・詳細契約・図・検査設計を揃える。比較だけを目的とする製品依存は導入しない。

## 選択の状態

TypeScript＋Hono／React＋Viteの構成と、この構成で進めることを本人が了承しました。コーディング規約との矛盾や無理が見つかった場合は、該当箇所と具体案を示して相談します。Free／Paidは実測後に判断します。

<!-- links -->
[backend-options]: ./technology-options.md
[product]: ../specs/product.md
[cf-react]: https://developers.cloudflare.com/workers/framework-guides/web-apps/react/
[cf-hono]: https://developers.cloudflare.com/workers/framework-guides/web-apps/more-web-frameworks/hono/
[react-state]: https://react.dev/learn/thinking-in-react
[hono-jsx]: https://hono.dev/docs/guides/jsx
[cf-vue]: https://developers.cloudflare.com/workers/framework-guides/web-apps/vue/
[vue-ts]: https://vuejs.org/guide/typescript/overview.html
[preact-differences]: https://preactjs.com/guide/v11/differences-to-react/
[hono-dom]: https://hono.dev/docs/guides/jsx-dom
[htmx]: https://htmx.org/docs/
<!-- /links -->
