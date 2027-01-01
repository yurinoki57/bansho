# ログアウト全体の隔離結合検証

[利用者向け仕様][spec]・[設計][architecture]・[詳細仕様][contract]の条件を、製品UIから実Worker/D1・固定版RP・実nginx/njs・保護対象まで対応付けます。単独APIや確認表示を置き換えたcomponent検証だけでは、画面導線の成功としません。[画面検証][ui-probe]は製品Workerをそのまま起動し、通常のCLIで架空の管理ユーザーを作り、一般・管理双方を実画面から終了・再認証します。

## 完了条件と証跡の対応

| 条件 | 実画面・結合検証 | 保存・競合・異常系の担当 |
| --- | --- | --- |
| 明示的な一般・管理の終了、確認/取消/再認証 | UI probe、一般/管理Gherkin。一般固定入口、管理共通ヘッダー、通常1280px/狭幅320px、キーボードと見出し/取消後のフォーカス | [一般UIテスト][general-ui-test]・[管理UIテスト][admin-ui-test]で多重操作、古い応答、履歴復帰、timeout、API応答検証 |
| 終了後の新たな保護対象・管理アクセスを拒否 | UI probeで保存した旧RP Cookieを拒否。同じセッションの別タブに再認証を要求。旧管理Cookie＋終了前のCSRFでも管理HTML、一覧/操作証明API、追加/編集/削除APIを拒否 | [一般ログアウト][general-test]で旧code/UserInfo/Introspection/token交換拒否、[管理ログアウト][admin-test]で保存時再検証 |
| 対象外の端末・区分を維持 | 独立browser contextの一般/管理セッションを維持。管理終了後の一般保護対象アクセス、一般終了後の実管理一覧API成功 | 両D1テストで対象hash・区分・別親の保持、対象変更・期限境界・同時touch/管理更新 |
| 不明・片方終了を完了にしない | OP確定後の応答だけを失わせ、実画面の照会だけで回復。RP削除Cookieの配送を止め、部分終了→照会→本人が残る操作を続行。管理も確定応答消失→照会 | 両D1のbatch rollback・commit応答消失・冪等性、RP componentの障害/残存Cookie/別対象、transport/APIの不正JSON/サイズ/属性 |
| 標準要求と秘密の保護 | 別サイトのform POSTではLax Cookieを送信せず、303先の製品GETで対象を再確認。OP単独終了を全体完了と表示しない。保護対象アプリへOP/RP資格情報を非転送 | [短期要求][request-test]で暗号化/証明/期限/逆行/並行一度消費/鍵更新、一般テストでhint・URI・client・CSRF、[metadataテスト][metadata-test]で明示有効化と旧設定 |
| 既存ログイン・CRUD・OIDCとの回帰 | 既存nginx integration probeの実ログイン、CLI bootstrap、CRUD、TLS/中継/保護対象/拒否経路 | 全backend/frontend/operationsテスト。RP componentの保留callback・候補Cookieオンライン再検証、一般D1の終了とcode交換/発行の競合 |

実画面へ故障注入を載せません。画面操作はGherkin、配送の消失や内部状態・境界値は検証スクリプトとテストが担当します。すでに配送した内容の遠隔消去は保証せず、終了確定後に開始したアクセスの拒否を確認します。

## 再現と記録

固定Node.js/lockfileとbuild、RPのarchive/executable SHA256照合、[nginx/njsのビルド条件][nginx-operations]を前提とします。[RP/nginx検証手順][rp-verification]と同じ引数を使います。

```sh
npm ci
npm run typegen
npm run format:check
npm run docs:check
npm run lint
npm run typecheck
npm run build
npm test
npm run test:nginx-logout-ui -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
npm run test:nginx-logout -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
npm run test:nginx-integration -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
```

UI probeは新しい所有者だけがアクセスできるディレクトリ/CA/資格情報/D1で本番と分離し、実migrationと管理bootstrapを通します。既存サービスのconfig/reloadには触れず、起動した検証用プロセス・browser context・一時データをfinallyで終了/削除します。既存integrationとcomponentも独立したfixtureです。TLS証明書の検証を無効化しません。

PRへ対象commit、Node/npm/workerd・RP/nginx/njs/Firefox版、各終了コード/件数、画面幅、自己レビュー、途中失敗の修正と再検証、未実施と理由を記録します。Cookie/token/Basic、架空でない個人データや非公開のURLをGit/PR/ログへ残しません。通常PR/main pushでは品質CIが起動しないため、ローカル成功をCI成功と表現しません。

## 実際のデプロイとの境界

成功が示すのは隔離した製品コードと固定版連携の成立です。本番の設定適用・秘密登録・migration・デプロイ、稼働環境での性能保証やOIDC適合性認証を含みません。Workers Freeの既知のCPU制約をローカル成功で解消したとは扱いません。全端末ログアウト・セッション一覧・複数RPへの終了通知も対象外です。

<!-- links -->
[spec]: ../specs/logout.md
[architecture]: ../architecture/logout.md
[contract]: ../detail-specs/logout.md
[ui-probe]: ../../scripts/nginx/logout-ui-probe.mjs
[general-ui-test]: ../../frontend/tests/general-logout.test.tsx
[admin-ui-test]: ../../frontend/tests/admin-logout.test.tsx
[general-test]: ../../backend/tests/general-logout.test.ts
[admin-test]: ../../backend/tests/admin-logout.test.ts
[request-test]: ../../backend/tests/standard-logout-request.test.ts
[metadata-test]: ../../backend/tests/oidc-foundation.test.ts
[nginx-operations]: ../operations/nginx-operations.md
[rp-verification]: nginx-logout-verification.md
<!-- /links -->
