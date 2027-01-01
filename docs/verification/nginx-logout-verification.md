# RP/nginxログアウトの隔離component検証

[ログアウトの詳細仕様][contract]のRP境界は、[component probe][probe]で実OPのDI・UseCase・HTTP Adapter・隔離D1、固定版oauth2-proxy 7.15.6、実nginx 1.31.9/njs 1.0.2（native njs engine）、専用Firefoxと検証用CAで確認します。検証専用のOP入口は[fixture生成][fixture]だけにあり、確認表示だけをJSONで置き換えます。製品Workerの公開準備ガードを環境設定で回避する機能は追加しません。製品のOP確認UI・標準POSTの画面接続、公開metadata、稼働環境での成立はこのcomponent検証だけで成功としません。

## 再現

固定Node.js・lockfileで依存を導入し、frontendのbuildを済ませます。RP配布物はlockのarchive/executable両方のSHA256を照合し、nginx/njsは[既存のビルド条件][operations]へ合わせます。

```sh
npm ci
npm run typegen
npm run build
npm run test:nginx-logout -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
```

既存サービスへsignalを送らず、毎回新しい所有者だけがアクセスできるディレクトリ、loopbackの動的port、CA、資格情報とD1を作ります。nginxのアクセス・エラーログとRPの認証ログは無効です。確認結果はstatus・件数・固定版だけを出し、Cookie/token/Basicや認可codeをログへ出しません。成功・失敗の終了処理は、この起動が作ったnginx/RP/Worker/ブラウザー/サーバーと非公開の検証ディレクトリだけを片付けます。

## 確認する境界

- 確認の準備だけではOP/RPとも終了しない。取消後も元の認証を維持し、新しいログイン開始を妨げない。
- OPの対象を終了すると旧RP Cookieの保護要求がIntrospectionで拒否される。RP未確認中は新しいstart/callbackを止める。
- 標準RPの削除応答の後、独立した要求でRP Cookie欠落と内部auth未認証・OP終了を確認するまでcompleteにしない。
- 同一ユーザーでも別ブラウザー/セッションは維持する。RPの現在tokenが別対象なら削除Cookieを一件も返さない。
- RP削除応答の消失を部分終了とし、本人の同一Origin/独立CSRF付き操作で残りだけを進める。
- 不正/重複state、未許可rd、外部internal経路、Origin/CSRF不正を拒否する。OP障害を未認証や完了としない。
- callbackから受け取った候補Cookieを返す前にオンライン照会し、資格情報を保護対象アプリへ転送しない。

不正JSON/UTF-8/重複/型/サイズ、分割Cookieの削除不足・属性不正、時刻逆行、commit応答消失の網羅はNode・Worker/D1の自動テストでも確認します。実OPの確認UI、通常幅/狭幅・キーボード、標準POSTからのCookie再取得は一般UIの検証で扱い、componentのJSON代替をUI検証へ読み替えません。本番の設定適用・秘密登録・reload・migration・デプロイは行いません。

## 製品画面を通す検証

[UI probe][ui-probe]は製品Workerをそのまま起動し、OP確認からRP結果画面まで実際のUIを操作します。標準要求・結果画面をfixtureのJSONで置き換えません。実環境の公開とは分けて評価します。

```sh
npm run test:nginx-logout-ui -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
```

全体の条件と証跡の対応は[ログアウト結合検証][full-verification]を参照します。通常幅1280px・狭幅320px、キーボードのキャンセル、確認だけでは終了しないこと、旧Cookieの拒否、別セッションの維持、完了後の再認証を確認します。実OP確定後の応答だけを失わせて同じ操作の照会で回復すること、RP削除応答のCookie配送を止めて部分終了・照会・明示的な残り操作へ進むことも確認します。検証用の別サイトからCookieを送らず標準form POSTを行い、303先の製品確認GETで現在のアカウントが表示され、OP単独終了を全体完了にしないことも確認します。検証結果は件数・固定版・秘密非転送・ブラウザー例外の有無だけを出します。

<!-- links -->
[full-verification]: logout-verification.md
[ui-probe]: ../../scripts/nginx/logout-ui-probe.mjs
[contract]: ../detail-specs/logout.md
[operations]: ../operations/nginx-operations.md
[probe]: ../../scripts/nginx/logout-probe.mjs
[fixture]: ../../scripts/oidc/logout-probe-worker.mjs
<!-- /links -->
