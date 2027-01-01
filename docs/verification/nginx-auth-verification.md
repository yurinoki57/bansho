# nginx判定モジュールの検証

[オンライン確認の仕様][contract]を実行するnjsモジュールは[scripts/nginx/auth.mjs][module]です。OIDCのログイン開始・callback・code交換・RP Cookieはoauth2-proxyの責務です。

## モジュールの接続条件

`verify`をinternalな`js_content`として呼び、nginxの`auth_request`から利用します。登録済みの`$bansho_client_id`・`$bansho_audience`を固定し、内部subrequest先を`/_bansho_rp_auth`と`/_bansho_introspect`に限定します。RPの応答ヘッダーは`rawHeadersOut`で重複を確認し、Content-Typeはnginxの専用フィールドから取得します。応答文字列への置換で不正UTF-8を見逃さないよう、JSONは`responseBuffer`からfatalモードで復号します。JSONの重複キーはエスケープ表記も拒否します。

Introspection経路には次を設定します。`beginResponse`と`limitResponse`は一組で使用し、上流のContent-Lengthを除去します。8193バイトまで残して超過の印にし、JSON判定の8KiB上限で503にします。njsのsubrequest保存上限を直接超えると接続が切断されるため、保存前に制限します。Content-Typeはこのフィルターで変更しません。

```nginx
js_var $bansho_response_bytes 0;
subrequest_output_buffer_size 16k;
# internalなIntrospection location内
js_header_filter auth.beginResponse;
js_body_filter auth.limitResponse buffer_type=buffer;
```

接続/送信/読取りの各5秒、再送・キャッシュ無効、元のquery・本文・ブラウザーの認証ヘッダーを転送しない設定も必要です。判定経路だけの500→503変換と、アプリの`proxy_intercept_errors off`を組み合わせます。これらの配置を含む[隔離probe][probe]は固定応答の検証構成であり、実際のデプロイ用のテンプレートではありません。

## 再現

`.nvmrc`のNode.js、lockfile、Dockerを使用します。公式イメージは`nginx@sha256:84f7876d21d154885f99554d7ae325d8c2213f9169726ea7ab60642f2573a787`です。検証はローカルにある固定イメージだけで起動し、取得や既存nginxの変更を行いません。必要な場合のイメージ取得は別操作です。

```sh
npm ci
npm run typegen
npm run test:operations
npm run test:nginx-auth
```

検証専用コンテナは非root・read-only・capabilityなしで起動し、公開ポートを127.0.0.1の動的ポートへ限定します。RP/OP/アプリの固定応答サーバーは同じコンテナ内のloopbackだけで待ち受けます。毎回生成した架空token・主体・Basic値を/private/tmp配下の所有者だけがアクセスできるディレクトリへ保存し、終了時に作成したコンテナとディレクトリだけを削除します。実データ・既存の秘密設定を受け取りません。通常URLや本文のログは抑止します。

実nginx 1.31.9・njs 1.0.2（`js_engine njs`）で、正常通過、RPの401/403/想定外成功、ヘッダー重複、active=false、期限切れ、主体/client/対象/scope不一致、型不正、重複/不正JSON、不正UTF-8、本文サイズ超過、HTML/redirect/503、5秒timeoutを確認します。更新本文を確認処理へ渡さずアプリへ維持すること、偽造ヘッダーを信頼しないこと、アプリの401/500を変換しないこと、internal経路の外部404、成功後の無効化も検証します。成功結果はケース数と対象版だけを出力します。

Nodeのoperationsテストでは、通信例外・scopeや型の境界・入力ヘッダーと内部応答の分離・フィルターの分割チャンクも検証します。固定応答だけでユーザー削除やDB利用更新が成立したとは扱いません。

## 検証の限界と復旧

このprobeは実oauth2-proxy、番所OP/D1、ブラウザーのSecure Cookie、TLS/Accessの接続、ログインへの案内、許可した戻り先、全alias/別port/実upstreamへの到達制限を検証しません。既存nginxのモジュール版・ビルド互換性も別に照合します。実際のデプロイの設定・秘密登録・サービス停止を行いません。

終了処理は作成したコンテナIDを指定して削除し、その後に所有者だけがアクセスできるディレクトリを除去します。異常終了で残った場合は、この起動で作成したIDと`/private/tmp/bansho-nginx-probe-`ディレクトリを照合し、その組だけを削除します。共有コンテナや既存設定を一括削除しません。

<!-- links -->
[contract]: ../detail-specs/user-auth.md
[module]: ../../scripts/nginx/auth.mjs
[probe]: ../../scripts/nginx/probe.mjs
<!-- /links -->
