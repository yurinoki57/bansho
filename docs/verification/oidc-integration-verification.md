# 一般ログインから保護対象までの結合検証

[一般ログイン仕様][spec]・[OIDC詳細仕様][contract]を、標準oauth2-proxy・実nginx/njs・番所OP・ローカルD1・Firefoxで照合します。画面の受入操作は[Gherkin][journey]、故障注入やDB状態・標準項目の境界は自動probeに分けます。実行commit・対象版・期待/実結果・未実施はPRへ記録します。

## 隔離構成と再現

[RP手順][rp]と[nginx手順][nginx]の固定版・専用CA・架空資格情報を使います。Python 3のUnix PTYで既存の対話CLIを実行し、初回管理ユーザーを作成します。秘密を引数や出力にせず、PTYの出力も記録しません。再実行の終了コード3も確認します。一般ユーザーのfixtureと本番のデータを共有しません。

`.nvmrc`のNode.js・固定lockfileでnpm ci、typegen、[全品質検査][development]を済ませます。nginx probe起動中にフロントエンド成果物を置き換えません。Playwrightと対応Firefox、同じ版/ABIのnjsモジュールは検証環境で用意します。既存nginxへのインストールやreloadは行いません。

```sh
npm run test:oidc-rp -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs
npm run test:nginx-auth
npm run test:nginx-integration -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
```

RPだけのprobe、固定応答によるnginx判定網羅、実OP/RP/保護対象の結合を区別します。CSRFの10分自然失効はRP probeの--wait-csrf-expiryで確認でき、DB時刻を変更する期限境界試験とは別です。

## 完了条件と証跡の対応

| 条件 | 検証経路と期待結果 |
| --- | --- |
| 未認証→ログイン→元ページ/query→内容 | 実nginx・RP・OP・D1・Firefox。正しい資格情報だけで内容を表示し、再起動後も同じ秘密と保存先で維持 |
| Discovery/JWKS/S256/署名/claims/UserInfo | RP直接Discoveryと中継の両probe。固定issuer/endpoint/対応能力を照合し、検証省略をしない |
| issuer/aud/nonce/署名・PKCE/client/redirect_uri不整合 | 実RPの要求/OP応答へ検証用故障を注入し、callbackを拒否、RP Cookieを発行しない |
| state/CSRF/callback issuer | 実OPのcallbackとブラウザーCookieの故障注入。OP token転送前に拒否 |
| code再利用・同時交換 | 実RPが生成したBasic/verifier/codeを検証用の通信境界で複製し、実OP/D1の一度限りの消費を確認。関連tokenがUserInfoでも拒否され、RPセッションも成立しない |
| ID/Access Tokenの用途分離 | Access TokenをID Token欄へ入れた実RPが拒否。OPのUserInfo/Introspection HTTP・D1テストではID Token・親/管理token・未知tokenの用途違いも拒否 |
| 結果不明のcode交換 | 503とOP確定後の応答消失で、実中継が追加の本文認証試行をOPへ転送しない。RPは未完了でCookie未発行 |
| ID編集・削除・ID再利用 | 実D1を変更して同じRP Cookieで再要求。ID編集はsubを維持、削除/再利用は旧Cookieを拒否、新しい利用者は別sub |
| 親失効・無操作/絶対期限・確認不能 | RP Cookieを保持したまま実Introspectionを再実行。失効/期限は401、確認不能は503、アプリ要求数は増えない |
| 不正な戻り先・偽造ヘッダー・内部/別Host | 実nginx。未知/外部/重複rdを拒否し、内部経路は404、別Hostは421。API/資産/更新をログインへ変換しない |
| 秘密非転送・アプリ応答 | 実アプリfixtureが受けたヘッダー/本文をメモリーで検査。認証Cookie/token/Access値を渡さず、元のPOSTを維持。アプリ自身の401/500は維持 |
| 認証前状態・一般ログインの不正/期限 | 実画面の不一致/狭幅、認可要求のDB期限、認証前Cookie欠落、偽造Origin。正しい資格情報があっても不正な要求からセッションを作らない |
| 管理認証・CRUD・schema/再起動 | 正規migration・既存対話CLI・実管理画面。一般Cookieでは管理API401、通常幅/320pxの追加/編集/削除、OP再起動とmigration再実行後の保持 |
| 不正JSON・scope/主体/対象・未知status/timeout等の網羅 | 固定応答の実nginx 27ケースとoperationsテスト。これだけで実OP/D1の削除が動いたとは扱わない |

OP固有の入力・保存原子性・期限境界は[Authorizationテスト][authorization-tests]、[Tokenテスト][token-tests]、[UserInfoテスト][userinfo-tests]、[Introspectionテスト][introspection-tests]、[一般ログインテスト][login-tests]を参照してください。独自クライアントだけの成功で標準RPとの接続を代用しません。

## 未実施と環境の境界

- 実Cloudflare Accessのポリシー、既存nginxの全server/alias/別port、実upstreamへの外部到達制限は、この隔離構成では適用・変更しません。適用前の全体照合はnginx手順に従います。
- ローカルworkerd/D1の成功をクラウドD1の性能・障害・Time Travelやデプロイ先のCPU/メモリー予算の成功にしません。既知のFree制約は[検証運用][cloudflare]に従い分離し、KDF standard-v1を弱めず、プラン・利用枠を変更しません。
- Firefoxの専用プロファイルだけに検証CAを渡し、ignoreHTTPSErrorsやシステム信頼ストア/DNSの変更を使いません。macOS arm64の検証をLinux配布物・他ブラウザーの実行結果と扱いません。
- schema確認は正規migration・再実行・既存状態保持と自動回帰です。実DBの復旧や未承認のremote migrationを実行したとは扱いません。
- 作成したプロセス・ブラウザー・一時ディレクトリだけを終了時に破棄します。通常URL・本文・例外全文・Cookie・資格情報・tokenを保存しません。出力は版・ケース数・固定分類・数値・真偽だけです。

<!-- links -->
[spec]: ../specs/user-login.md
[contract]: ../detail-specs/user-auth.md
[journey]: ../e2e/features/protected-resource.feature
[rp]: ../operations/oidc-rp-operations.md
[nginx]: ../operations/nginx-operations.md
[development]: ../development.md
[cloudflare]: cloudflare-verification.md
[authorization-tests]: ../../backend/tests/oidc-authorization.test.ts
[token-tests]: ../../backend/tests/oidc-token.test.ts
[userinfo-tests]: ../../backend/tests/oidc-userinfo.test.ts
[introspection-tests]: ../../backend/tests/oidc-introspection.test.ts
[login-tests]: ../../backend/tests/general-login.test.ts
