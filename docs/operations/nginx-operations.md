# nginxと標準RPの接続

[連携仕様][contract]のHTTP境界を、既存nginxのhttpコンテキストへ組み込むための設定を生成します。OPのcode/state/nonce・署名検証とCookieセッションは標準RPが所有し、nginxはHTTP経路・戻り先・転送ヘッダーと都度Introspectionを所有します。

## 非公開の設定と生成

JSONと参照するファイルをGit外・所有者だけが読める0600通常ファイルに置きます。RP設定は[RPの設定と起動][rp]のbridgeモードです。以下は架空の構造例です。秘密値をJSONへ直接記載しません。

```json
{
  "version": 1,
  "rpSettingsFile": "/private/oidc/rp.json",
  "resourceCertificateFile": "/private/oidc/resource-cert.pem",
  "resourceKeyFile": "/private/oidc/resource-key.pem",
  "bridgeCertificateFile": "/private/oidc/bridge-cert.pem",
  "bridgeKeyFile": "/private/oidc/bridge-key.pem",
  "opCaFile": "/private/oidc/op-ca.pem",
  "resourceBind": "127.0.0.1",
  "upstreamOrigin": "http://127.0.0.1:9000",
  "upstreamCaFile": "/private/oidc/app-ca.pem",
  "pages": { "/": [], "/reports/monthly": ["view"] },
  "applicationHeaders": ["Accept", "Content-Type", "Origin", "X-CSRF-Token"],
  "accessClientIdFile": "/private/oidc/access-id",
  "accessClientSecretFile": "/private/oidc/access-secret"
}
```

version 1のresourceBindは127.0.0.1または0.0.0.0で、公開Originのportを待ち受けます。既存TLS入口で公開443から内部8443等へ転送する場合はversion 2とし、resourceBindへ明示IPv4、resourceListenPortへ内部portを指定します。公開OriginとRPの固定callbackは変更しません。resource側のdefault_serverを作らず、既存の未知SNI/Host拒否を維持します。Hostが登録値と異なる要求は421にします。upstreamはHTTPSの固定Origin、またはloopback HTTPだけです。HTTPSでは固定名・CAを検証します。HTTPでも上流への直アクセスを外部へ公開してよいという意味ではありません。

```sh
npm run nginx:prepare -- --settings /private/oidc/nginx.json --output /private/oidc/generated
```

出力先は存在しないGit外のディレクトリに限定し、0700で作ります。http.conf、6本のnjsモジュール、Access用とIntrospection用の秘密includeを生成します。既存出力は上書きしません。生成後のファイルも秘密を含むためGitへ追加しません。生成処理はnginxの起動・reload・signal・デプロイ・Secrets登録を行いません。

http.confはhttpコンテキスト内のinclude用で、load_moduleは含みません。既存構成のnjsモジュールとnginx本体のABI・版・auth_request/SSL対応を照合し、nginx -tで構文を検査します。nginx 1.31.9・njs 1.0.2のnative njs engineを検証対象とし、qjsでの成功とは扱いません。既存serverのdefault_server・ポート・location・alias・ログ・アプリへの直経路との競合も設定全体で確認します。nginx master/workerとRPの実行ユーザーが、必要な非公開のファイルを権限拡大なしで読み込めることも照合します。

## 境界と失敗

許可ページは完全一致パスとquery項目名で指定します。未知ページ・外部URL・非正準パス・重複query・不正UTF-8・制御文字は戻り先にしません。未認証のGETでnavigate/documentかつ許可ページの場合だけstartへ案内します。API・資産・更新・判別不能は401です。callbackは標準queryをRPへ委ね、RPの復帰先を再検査してからCookieをブラウザーへ返します。

全アプリ経路にauth_requestを適用し、RPの202に続いて固定Introspectionのactive/client/aud/sub/scope/expを毎回確認します。拒否は401/403、確認不能は503で、キャッシュやstale許可を使いません。アプリ自身の401/500を変換せず、更新本文は認証経路へ送らずアプリへ維持します。RP Cookie（分割と要求別CSRFを含む）だけをRPへ送り、アプリへは番所の全Cookie・Authorization・RP/Access/転送ヘッダーを渡しません。アプリが必要とする非予約ヘッダーだけを明示的に許可します。

TLS中継はIPv4/IPv6のloopbackだけの固定portで、metadata/JWKS/token/UserInfo/Introspectionの完全一致経路とmethodだけを許可します。tokenの非Basic要求はOP転送前に401とし、RPの本文認証による追加試行へBasicを補いません。固定OPへだけAccess資格情報を付け、TLS名・CAを検証し、再送・キャッシュ・3xx追従を行いません。CookieやLocationを機械応答からブラウザーへ中継しません。

nginxとRPの認証経路・保護要求の通常URL/エラーログは抑止します。queryのcode/state、本文、Cookie、認証ヘッダー、秘密includeをログへ出しません。外部入口のプロキシやアプリ側ログも別に照合します。

## 検証用モジュールの再現

既存nginxにnjsが無い場合も、実nginxへモジュールをインストールして検証しません。一時領域へ公式ソースを取得し、nginx本体と同じ版・ABI条件でdynamic moduleだけをビルドし、専用設定のload_moduleから読み込みます。検証に使用したソースはnginx release-1.31.9（commit c2c44702c2fbc572e4cfb0a52331061d7fcaca16）、njs 1.0.2（commit 72e6a980b9bf2a28ae2d568bbc3b6830a5d7c39e）です。

macOS arm64ではインストール済みnginx 1.31.9のnginx -Vと照合し、--with-compat・--with-debug・SSL/auth_request/streamと、同じPCRE2/OpenSSLのinclude/libを指定しました。njsのnginx/configを--add-dynamic-moduleで渡し、NJS_QUICKJS=NO・NJS_LIBXSLT=NO、make modulesだけを実行します。make installや既存サービスのreloadは行いません。成果物のngx_http_js_module.soを隔離probeへ明示します。これは別のOS/配布版とのバイナリー互換性を保証しません。

## 隔離検証と復旧

固定応答の判定網羅は[判定モジュールの検証][auth-test]、実OP/ローカルD1/RP/Firefoxとの接続は次を使います。ログイン、戻り先、内部経路、秘密非転送、ID編集後の維持、ID再利用後の旧Cookie拒否、親失効・無操作/絶対期限・確認不能、503/交換確定後の応答消失時の追加試行抑止を確認します。

```sh
npm run test:nginx-integration -- --binary /absolute/oauth2-proxy --playwright /absolute/playwright/index.mjs --nginx /absolute/nginx --module /absolute/ngx_http_js_module.so
```

fixtureは専用CA・架空資格情報・空のローカルD1を使い、Firefoxの独立プロファイルだけにCAを渡します。nginxは専用設定・pid・loopbackだけで起動し、終了時に作成したnginx/RP/Worker/ブラウザー/HTTPサーバーと所有者だけがアクセスできるディレクトリだけを破棄します。既存nginxの設定・プロセス・システム信頼ストア・DNSを変更しません。異常終了時も、この実行が作ったpidと所有者だけがアクセスできるディレクトリを照合してからその組だけを停止・削除します。

実環境へ適用する場合は対象・設定差分・秘密の受渡し・公開経路・上流の到達制限・確認/戻す手順を具体化します。生成や隔離検証を実際のデプロイ・Cloudflare Access実ポリシー・デプロイ先CPU予算の成功と扱いません。

## ログアウト用の接続

[ログアウト仕様][logout-contract]に従い、非公開のnginx設定の任意の `logoutEnabled` はboolean、未指定はfalseです。trueのときだけ `/bansho/logout`、固定callback/result/cancelと、同一Origin・独立CSRFを必要とするPOST `/bansho/logout/continue`、対応するinternal機械APIを生成します。`/bansho` 配下をアプリの許可ページへ重ねません。OPの登録済みpostLogoutRedirectUrisはresourceOrigin＋`/bansho/logout/callback`へ完全一致させます。OP側の `OIDC_LOGOUT_ENABLED` と、標準画面・RP結果画面・生成設定の公開準備も別途成立してから有効にします。設定生成だけで稼働環境へ適用したとは扱いません。logoutEnabled=trueの生成前に同じ版のfrontendをbuildしてください。生成先には固定名のadmin.js/cssをコピーし、公開は/bansho/logout/assetsの2経路に限定します。アプリへの広い静的ディレクトリ公開や資格情報の埋め込みは行いません。

RPのAccess Tokenは内部authからだけ読み、OP補助APIへのBasicはIntrospectionと同じ固定clientの非公開のincludeを用います。補助APIは固定TLS中継からPOST/JSONだけを許可し、Cookie・元のquery・本文・ブラウザーのAuthorizationを渡しません。再送・redirect追従・キャッシュは行いません。

確認を開いただけでは新規ログインを止めず、同じブラウザーの操作CookieからOP終了・RP未確認と分かったときだけstart/callbackを止めます。取消済みは専用結果から確認し、RP認証を維持したままその操作Cookieだけを消します。callback後の候補RP Cookieはクライアントへ返す前に内部authと最新Introspectionで照合します。njsのin-memory subrequest内から追加subrequestは作れないため、callback本体のrequestで共通の認証判断を呼びます。

Cookie削除応答だけでは終了とせず、次の独立した要求でRPのセッションCookie（本体・分割）の欠落、内部authの未認証、OP終了をすべて確認します。標準RPが保つ一時的なログインCSRF Cookieは認証資格ではなく、それだけの存在をRPログインとして扱いません。現在のRP tokenが別対象なら、そのRP Cookieは消さず、元の操作Cookieだけを破棄して正規入口から再確認できるようにします。操作専用CookieとアプリCookieをRPへ転送しません。結果不明や一部終了は自動再送・自動再ログインにせず、同じ操作の状態確認と明示的な残る処理へ案内します。

component検証の再現条件と、OP画面の代替を使う範囲は[ログアウト連携の隔離検証][logout-verification]を参照します。製品の画面・公開準備まで検証済みとは読み替えません。

<!-- links -->
[contract]: ../detail-specs/user-auth.md
[rp]: oidc-rp-operations.md
[auth-test]: ../verification/nginx-auth-verification.md
[logout-verification]: ../verification/nginx-logout-verification.md
[logout-contract]: ../detail-specs/logout.md
<!-- /links -->
