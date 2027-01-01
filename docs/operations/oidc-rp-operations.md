# oauth2-proxyの設定と起動

[OIDC連携仕様][contract]に対応する標準RPを、公式配布物のdigestと固定設定で起動します。これはRPプロセスの入口です。既存nginxのreload、Secrets登録、実環境のデプロイは実行しません。

## 非公開の設定

設定JSONと秘密ファイルはGit作業ツリーの外へ置き、所有者だけが読める通常ファイル（0600）にします。symlink・未知フィールド・非正準HTTPS Origin・非loopbackの中継・秘密の再利用を拒否します。client secretとCookie secretはそれぞれ独立した32バイト乱数の正準Base64url 43文字だけで、末尾改行を付けません。CAは必要な検証用/接続先の証明書だけを渡します。

以下は構造の例で、実際の接続先・ファイルを表しません。`issuer`・`clientId`・`resourceOrigin`・`resourceAudience`とclient secretはOPの事前登録へ対応させます。

```json
{
  "version": 1,
  "mode": "bridge",
  "issuer": "https://op.example.invalid",
  "resourceOrigin": "https://resource.example.invalid",
  "clientId": "sample-client",
  "resourceAudience": "sample-resource",
  "listenPort": 4180,
  "bridgeOrigin": "https://127.0.0.1:9443",
  "clientSecretFile": "/private/oidc/client-secret",
  "cookieSecretFile": "/private/oidc/cookie-secret",
  "providerCaFile": "/private/oidc/provider-ca.pem"
}
```

`bridge`は中継からDiscoveryを取得して公開issuer・authorize/token/JWKS/UserInfo/Introspectionと対応能力を照合し、その公開情報を変更せず、RPの機械通信用endpointだけを固定した中継へ向けます。中継のtoken経路は[再試行境界][retry]を実装する必要があります。metadataを確認できない場合、HTML/redirect、上限32KiB超過、不正UTF-8/JSON、重複キー、対応能力/URL不一致は起動前に拒否します。TLSの名前・CA検証を省略しません。

`direct`はRP自身の自動Discoveryを確認する隔離検証用で、OPと保護対象の両方をloopback HTTPS Originへ限定します。直接接続での失敗時の自動判定を、製品の中継による追加試行抑止と同等には扱いません。

## 検査・起動・停止

```sh
npm run oidc:rp -- check --settings /private/oidc/settings.json --binary /absolute/path/to/oauth2-proxy
npm run oidc:rp -- start --settings /private/oidc/settings.json --binary /absolute/path/to/oauth2-proxy
```

Node.jsは`.nvmrc`、配布物は[artifact lock][lock]の版とSHA-256を使います。引数は設定/実行ファイルのパスだけで、秘密値を含めません。環境変数の`OAUTH2_PROXY_*`やHTTP proxy設定を子プロセスへ引き継がず、生成したTOMLと固定した信頼境界を使用します。RPは127.0.0.1の指定ポートで待ち受け、直接アプリへproxyせず`static://202`を使用します。内部auth応答だけへAccess Token/subを返し、nginxが保護要求へ適用します。

`check`は所有者限定の一時TOMLを生成して公式バイナリの`--config-test`を実行し、削除します。`start`は同じ検査後にRPを起動し、Ctrl-C/SIGTERMをその子プロセスへ転送します。終了時は作成した一時ディレクトリだけを削除します。既存プロセスや既存の設定を変更・停止しません。失敗時に内部例外や秘密を標準出力へ出しません。

秘密は自動生成・上書きしません。Cookie secretの維持で再起動後も標準RP Cookieを復号でき、変更すると既存RP Cookieは使えなくなります。親OP/ユーザー削除・失効の現在状態はRP Cookieでは判定できないため、nginxの都度Introspectionを必要とします。

## Cookieと戻り先

Cookieは`__Host-bansho_rp`、Path=/、Domainなし、Secure/HttpOnly/SameSite=Lax、12時間、refresh無効です。CSRFは要求ごとに分離し、10分です。固定版の`cookie_csrf_per_request_limit`は新規発行前の既存Cookie保持数を指すため、値7と新規1件で合計8件にします。超過で消えた古い要求は成功へ読み替えず、新しい要求から開始します。

現行OPの最大ID/表示名と最小限のclaimsで、実RPのCookie容量を確認します。分割Cookieの名前も内部確認へ渡し、アプリへ転送しない境界はnginxが所有します。`whitelist_domains=[]`で外部Originへの戻り先を許可せず、nginxが許可ページ/queryを検証した相対`rd`だけを渡します。RP単体の相対パス許可を、アプリのページ許可リストの代わりにしません。

## 隔離した相互運用確認

[検証スクリプト][probe]は空のローカルD1、standard-v1 KDF、毎回生成する署名鍵・資格情報・専用CA、loopbackだけのTLS入口、標準RPを使用します。実環境の値を入力せず、Wranglerを常に`--local`で実行します。TLS中継/保護対象は検証用fixtureであり、製品nginxの結合検証とは分けます。

Playwright 1.65.1と対応Firefoxを専用の検証環境で用意します。Firefoxには`PLAYWRIGHT_FIREFOX_POLICIES_JSON`から検証CAを追加した独立プロファイルを使い、証明書警告を無視しません。システムの信頼ストアや本人のブラウザープロファイルを変更しません。

```sh
npm run test:oidc-rp -- --binary /absolute/path/to/oauth2-proxy --playwright /absolute/path/to/playwright/index.mjs
npm run test:oidc-rp -- --binary /absolute/path/to/oauth2-proxy --playwright /absolute/path/to/playwright/index.mjs --wait-csrf-expiry
```

通常確認は直接Discovery/中継、ログイン→元ページ、UserInfo/JWKS、Cookie属性・再起動、署名/issuer/audience/nonce/PKCE/client/state/CSRFの拒否、並行タブ、callback再利用、Cookie改変・容量/要求数制限、metadataの拒否を行います。`--wait-csrf-expiry`はブラウザーのCSRF Cookieが実際に10分で消えるまで待ち、新しいOP認可要求から戻っても古いRP状態を受理しないことを確認します。出力は版・件数・真偽・Cookieバイト数だけで、値は保存しません。

終了時は作成したFirefox、RP、Wrangler、TLSサーバーと所有者だけがアクセスできるディレクトリだけを破棄します。実nginx、実Cloudflare Access、実D1、デプロイ先CPU予算の確認をこの結果で代用しません。

<!-- links -->
[contract]: ../detail-specs/user-auth.md
[retry]: ../architecture/oidc-rp-retry-proposal.md
[lock]: ../../scripts/oidc/oauth2-proxy.lock.json
[probe]: ../../scripts/oidc/integration-probe.mjs
