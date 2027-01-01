# oauth2-proxyの認証方式自動判定とコード交換の再試行境界

## 確認した差分

固定したoauth2-proxy v7.15.6の[標準OIDC provider][rp-source]は、Token Endpointの認証方式を固定せずgolang.org/x/oauth2 v0.37.0へコード交換を渡します。[同ライブラリの実装][oauth-source]は初回の失敗時にBasicから本文のclient_id/client_secretへ認証方式を変えて再試行します。正しいstate/CSRFを持つcallbackでも、503や接続断で同じcodeを含む2回目のPOSTが発生します。

[詳細仕様][contract]では、RPの追加POSTとOPへの転送を分けます。標準RPを無改変で維持し、専用中継で本文認証の追加試行を遮断して、1回のRP交換処理につき、OPへ届く交換要求を最大1回に限定します。

## 固定RPと専用中継の責務

専用loopback TLS中継のtoken経路でclient_secret_basicだけを通し、Basicのない追加試行をOPへの転送前に拒否します。RPによる認証方式の追加試行が存在する事実は残し、保証する境界を「OPへ届くコード交換要求は一回」にします。中継・OPとも結果不明を成功へ読み替えず、ブラウザーは新しい認証要求からやり直します。

- OPのclient_secret_basic、PKCE、codeの一度だけの消費・再送失効の仕様は維持します。
- RPの最初のBasic要求をそのままOPへ渡します。本文に認証方式を変えた試行へBasicを付け直しません。
- 中継のtoken経路はBasicのない要求を401で拒否し、本文を転送しません。RPはその失敗を成功と扱いません。
- 自作RP・独自callback・独自セッションは作りません。nginxの固定経路/認証方式の入口制約として扱います。
- 中継での自動再送・3xx追従・キャッシュを無効にし、URL/本文/認証ヘッダーのログを抑止します。

```mermaid
sequenceDiagram
    participant R as 標準oauth2-proxy
    participant G as loopback TLS中継
    participant O as 番所OP
    R->>G: code・verifier・Basic
    G->>O: 一回だけ転送
    O-->>G: エラーまたは応答消失
    G-->>R: 失敗・結果不明
    R->>G: 同じcode・本文client認証で追加試行
    G-->>R: 401（OPへ転送しない）
    R-->>R: ログイン未完了。新しい要求で再開
```

同じcodeを使う別callbackや直接の再送を、中継が同一要求として抑止する保証ではありません。OP自身の一度限りの消費と正当な再送時の失効を維持します。RPの認証方式判定そのものを無効化できるとは扱いません。nginxへ別のOAuthクライアントやtoken再発行処理を実装しません。

## 隔離した実測

[再現スクリプト][probe]を固定digestのdarwin-arm64公式バイナリで実行しました。架空資格情報・loopback HTTPS・専用証明書/CAだけを使い、TLS検証を有効にしています。秘密は所有者限定ファイルから渡し、引数や結果JSONへ値を出しません。

| 条件 | RPのtoken POST | OP向け転送 | callback |
| --- | --- | --- | --- |
| 503、入口制約なし | 2（Basic→本文認証） | 2 | 500・RPセッション未発行 |
| 503、非Basicを中継で拒否 | 2 | 1 | 500・RPセッション未発行 |
| 接続断、入口制約なし | 2 | 2 | 500・RPセッション未発行 |
| 接続断、非Basicを中継で拒否 | 2 | 1 | 500・RPセッション未発行 |

どの追加試行も同じcodeでした。フィルターは検証用HTTPSサーバーで再現した候補の境界であり、実nginxでの検証や番所OPとの結合完了を意味しません。証明書/DNSのシステム設定を変更せず、終了時に所有するプロセス・サーバー・一時資格情報を片付けます。手動HTTPクライアントの検証なのでブラウザーのSameSite・Cookie容量/分割の確認とは分けます。

```sh
npm run test:oidc-rp-retry -- --binary /absolute/path/to/oauth2-proxy
```

## 配布物の固定

[artifact lock][lock]にdarwin-arm64・linux-amd64・linux-arm64の公式archiveと実行ファイルのSHA-256を記録します。実行ファイルのdigestは公式releaseの各sha256sumと照合しています。今回実行したのはdarwin-arm64だけです。実環境の対象や設定を特定せず配布物を起動・デプロイしません。

<!-- links -->
[rp-source]: https://github.com/oauth2-proxy/oauth2-proxy/blob/ea755ac07aa200acc22e02f95d25b91de6c9fe20/providers/oidc.go
[oauth-source]: https://github.com/golang/oauth2/blob/v0.37.0/internal/token.go
[contract]: ../detail-specs/user-auth.md#token-endpoint
[probe]: ../../scripts/oidc/retry-probe.mjs
[lock]: ../../scripts/oidc/oauth2-proxy.lock.json
<!-- /links -->
