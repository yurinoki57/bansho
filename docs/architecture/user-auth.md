# 一般認証・OIDC ProviderとRPの構成設計

> OP/RP連携の構成設計です。番所を自作OP、oauth2-proxyをRPとして既存nginxへ接続します。追加の利用時確認はnjs、Access越しの通信はnginxの専用TLS中継を使います。隔離プローブの結果と、番所・実際のデプロイで未確認の事項を区別します。

[利用者向け仕様][spec]を維持しながら、番所を[OpenID Connect Core][oidc]のOpenID Provider（OP）、保護対象側をRelying Party（RP）として接続する構成を使います。学習対象を標準の責務・要求・応答に対応付け、既存クライアントを使う相互運用検証で理解と実装を確かめます。要求・応答・保存・期限は[詳細仕様][contract]です。

## 学習する範囲と実装する責務

| 対象 | 実装範囲 | 学ぶこと |
| --- | --- | --- |
| ログイン | OIDC Authorization Code Flow＋[PKCE S256][pkce] | 認証要求、ブラウザーの対応、コードの交換と横取り対策 |
| 番所 | 一般ユーザー認証・一般セッションとOPの業務規則を自作 | アカウントとログイン、認可コード、クライアント、トークンの関係 |
| RP | oauth2-proxyを無改変で使う | issuer・署名・audience・nonce等の検証と相互運用 |
| 発行情報 | Discovery、JWKS、署名付きID Token、Access Token、UserInfo | 本人確認とAPIアクセスの違い、公開鍵と秘密鍵の境界 |
| 利用中の拒否 | [RFC 7662 Token Introspection][introspection]を毎回行う | トークンの現在状態、ユーザー削除・失効・障害の反映 |

[OAuth 2.0 Security BCP][bcp]に沿い、Implicit Flow、Password Grant、PKCE plainを採用対象にしません。初期のクライアントは事前登録したconfidential client 1件、保護対象も1件とします。動的クライアント登録、外部ログイン、第三者向けOP提供、Refresh Tokenや全仕様の実装はログイン機能の範囲に含めません。ログアウトの標準入口と第1者RPの終了連携は[ログアウト設計][logout]へ分けます。OIDCの認定取得・適合性認証は別の到達点であり、相互運用テストの成功だけで認定済みと表現しません。

独自の登録要求API・コード交換API・対象別アクセス証のプロトコルは現行案から外します。ブラウザーへのコード応答も標準のresponse modeを選び、独自の受領Cookie→complete経路を標準の代わりに設計しません。

## ログイン標準化と利用時の拒否を分ける

OIDCによるログイン成功は「そのとき認証した主体」をRPへ伝えます。署名付きID TokenやRPのCookieが残っていることだけでは、後にアカウントが削除されたかを判断できません。短いトークン期限で猶予を小さくする方式もありますが、削除後の新しい認証確認で拒否する現行仕様を、それだけで満たすとは扱いません。

本案ではAccess Tokenを一般セッションと一般ユーザーに関連付け、保護対象への各要求でRFC 7662を使い、現在もactiveかを問い合わせます。認証確認をキャッシュせず、ユーザー削除後の確認はactive=false、確認不能は保護対象へ通さない動作とします。これはOIDCログインとは別の採用判断です。一般ユーザーのID編集では内部IDを維持し、同じIDで再登録された別アカウントへ旧トークンを結び直しません。

## 構成と技術選定

```mermaid
flowchart LR
    Browser["ブラウザー"] --> Nginx["nginx：TLSと全保護経路の入口"]
    Nginx --> Gate["oauth2-proxy：既製OIDC RP"]
    Browser --> Access["Cloudflare Access：既存の入口保護"]
    Access --> OP["番所OP：一般ログイン・標準エンドポイント"]
    Gate -->|標準token / UserInfo| Bridge["nginx：loopback TLS中継"]
    Bridge -->|Accessサービス資格情報を付与| Access
    Nginx -.-> Check["nginx njs：毎回のIntrospection判定"]
    Check -->|RFC 7662・内部経路| Bridge
    OP --> D1["D1：一般ユーザー・セッション・コード・Access Token"]
    OP --> Keys["署名鍵：秘密はSecrets・公開はJWKS"]
    Nginx -->|RP状態とactiveを確認できた要求だけ| Resource["既存の保護対象アプリ"]
```

番所のログインCookieとRPのCookieはそれぞれhost-onlyとし、別ドメインへのCookie共有は行いません。RPには[oauth2-proxy v7.15.6][rp-release]を使い、既存nginxのauth_requestと接続します。製品の標準OIDC providerがログイン開始、state・nonce・PKCE、callback、token交換、ID Token検証とRPセッションを担当します。保護対象アプリ本体は変更しません。

自作のNode gateway、openid-clientを組み込むworkspace、独自のRP要求・セッションストアは作りません。OP側のJWT/JWKにはjose 6.3.1を使い、既存のHono・React・D1・KDFは維持します。oauth2-proxyはnpm依存に加えず、公式配布物とdigestを固定します。RPの保存は標準の暗号化Cookieを基準とし、Redisは追加しません。Cookie容量・分割・再起動時の扱いは実物で検証します。

### oauth2-proxyとの適合

[固定版のOIDC provider][proxy-source]と[セッション読込み][session-source]を確認した結果、次の差があります。製品コード変更や認証検証の無効化で隠しません。

| 要求 | 確認結果・対応 |
| --- | --- |
| Code Flow＋S256とnonce検証 | 標準設定を使い、code_challenge_method=S256、insecure_oidc_skip_nonce=falseを明示する。issuer・署名検証を維持する |
| メールを持たないユーザー | scopeをopenid profile、oidc_email_claimをsubとする設定候補。製品内部のEmail欄へ不変subを対応付ける。OPにemail/email_verifiedを追加・捏造しない。実メールとして上流へ転送しない |
| 各保護要求での即時確認 | 標準OIDC providerは通常のRP Cookie確認でRFC 7662を呼ばない。cookie_refresh=0は更新無効であり、毎回確認ではない。Refresh Tokenなしの再確認はID Tokenの検証で、ユーザー削除・親失効・OP障害を即時反映できない |
| validate_urlの流用 | refreshedセッションの検証で使われる分岐であり、現在のRefresh Tokenなし構成の各要求には適用されない。RFC 7662のPOST・client認証・activeのJSON判定を行う設定とも扱わない |
| OPへのCloudflare Access通信 | nginxの専用TLS中継にAccessサービス資格情報を集約する。RPはAccessモードで接続先を固定設定する。実ポリシー・秘密登録は未実施 |

架空OPと公式darwin-arm64配布物の隔離プローブでは、openid profile、oidc_email_claim=sub、S256、nonce検証有効、Refresh Tokenなしでログインと/oauth2/authの成功（202）を確認しました。OPを503へ切り替えた後も、cookie_refresh=1nsの/oauth2/authは202、OPへの追加要求は0件でした。これはメールなしの設定候補と、障害を即時反映しない制約の実行確認です。番所との相互運用・実nginx・実際のデプロイの成功を意味しません。配布物のSHA-256はe41acbcd4a3f6bc4b50a1b0d25ff3c63074675ee24e60c68cfede20805aa7f17で公式checksumとの一致を確認しています。

## 追加する利用時確認：nginx njs

[公式njsモジュール][njs]と[auth_request][nginx-auth]を使い、一つの内部確認経路で次の順に判定します。nginxと同じプロセス内の小さなJavaScriptが、二つの標準HTTP応答を接続します。OIDCの要求・callback・code交換・署名検証・RP Cookieはoauth2-proxyが所有します。

1. oauth2-proxyの/oauth2/authへCookieを渡す。202以外では後続のIntrospectionを行わない。401/403はそのまま拒否、想定外応答は障害とする。
2. RPが返した内部ヘッダーからAccess Tokenと不変subを取得する。ブラウザーの同名ヘッダーは使わない。欠落・重複・不正値を拒否する。
3. 固定のIntrospectionへclient_secret_basicでPOSTし、tokenを本文だけに入れる。結果をキャッシュせず、一回だけ問い合わせる。
4. HTTP 200のJSONについてactiveのboolean、client_id・aud・sub・scope・expを照合する。active=false/期限切れは401、不一致は403、不正応答・通信障害は503で拒否する。
5. 全確認が成立した場合だけ204を返し、nginxが保護対象へ要求を通す。内部ヘッダー・Cookie・tokenは保護対象やブラウザーへ転送しない。

この接続JavaScriptは追加の保守対象です。[公式の外部サービス認可例][njs-examples]に沿ってnjsのsubrequestを使います。固定版の基準は隔離検証で使用したnginx 1.31.9・njs 1.0.2です。実際の既存nginxでは版・ビルドと互換モジュールを確認する必要があり、検証用コンテナを既存nginxへ置き換えることは前提にしません。

Introspectionはactive=falseでもHTTP 200です。nginxのHTTP status判定だけでは処理できないためJSONを判定します。またauth_requestは想定外のstatusを本要求の500にするため、認証確認の障害を503へ変換する経路を限定し、アプリ本体の401/500には適用しません。

## Accessを維持する機械通信：nginxの専用TLS中継

既存nginxにloopbackだけで待受ける専用TLS入口を追加し、固定OPのDiscovery/JWKS/token/UserInfo/Introspectionだけを中継します。nginxの標準proxy設定がCF-Access-Client-Id/CF-Access-Client-Secretを付け、OPのBasic/Bearer認証と用途を分けます。管理入口・ブラウザー用入口の保護は維持します。接続先、パス、SNI・CA検証、秘密の読取り先を固定し、任意URLの中継は提供しません。

| 接続モード | Discoveryと接続先 |
| --- | --- |
| 直接到達できる隔離構成 | oauth2-proxyがOPのDiscoveryを取得し、自動設定する。既存RPとの標準相互運用を確認する |
| Access配下の構成 | 起動前にTLS中継でDiscoveryを取得し、issuer・全endpointが登録した固定値と一致することを確認する。RPにはskip_oidc_discovery=trueで公開issuer・公開authorize・中継先token/JWKS/UserInfoを固定設定する |

AccessモードではRP自身によるDiscovery自動設定を使いません。v7.15.6はDiscovery有効時に個別URL設定を上書きするためです。自動取得に失敗した際の救済ではなく、事前検査する別の接続モードとします。事前検査が不成立なら起動・有効化を拒否します。OPが返すmetadataは公開issuerの正規URLを維持し、中継用URLへ書き換えません。JWTのissuer・署名・audience・nonceは引き続きRPが検証します。

中継のTLS証明書は接続名に一致させ、必要なCAだけをRPのprovider_ca_filesへ設定します。システムの信頼ストアやDNSを書き換えません。実証用の証明書は架空環境専用です。実証明書・Accessサービス資格情報・ポリシーの登録は、対象・差分と戻す手順の具体化後に扱います。上流の3xxは503に変換し、自動追従で資格情報やtokenを別URLへ転送しません。

## 隔離プローブの結果

公式nginxイメージのdigestをsha256:84f7876d21d154885f99554d7ae325d8c2213f9169726ea7ab60642f2573a787に固定し、nginx 1.31.9・njs 1.0.2・oauth2-proxy 7.15.6・架空OPで検証しました。公開した検証ポートはloopbackだけで、実ユーザー・実資格情報は使っていません。

| 条件 | 直接Discovery構成・TLS中継/固定接続先構成の結果 |
| --- | --- |
| 未認証・偽造した認証ヘッダーだけ | 401。Introspectionへ到達しない |
| 標準ログインとcallback、メールなしsub対応付け | 元の/protectedへ復帰 |
| 有効な現在状態 | 200、保護対象へ一度だけ到達 |
| active=false、期限切れ | 401、保護対象への到達なし |
| 主体/client/対象/scope不一致 | 403、保護対象への到達なし |
| 不正JSON、activeの型不正、HTML、302、503、timeout | 503、保護対象への到達なし |
| 障害解除後の次の要求 | 再度Introspectionを一回行い200。以前の判断を使わない |
| 内部確認URLへの直接アクセス | 404 |
| 未信頼の中継TLS証明書 | 拒否。専用CA設定後だけ中継に接続可能 |

各保護要求のIntrospectionは一回、成功ケースだけが保護対象へ到達しました。中継では架空のAccessヘッダーとOPのBasic認証が共存しました。Cloudflare Accessそのもの、番所OP/D1、実ブラウザーのCookie制約、実環境のnginxモジュール互換性はこのプローブの対象外です。OPへの上流TLSは製品実装・結合検証で追加確認します。

JWT署名はRS256・2048ビット以上のRSA鍵とし、秘密鍵はWorker Secret、公開鍵はJWKSに分離します。署名する鍵は1件、旧公開鍵を最大2件保持します。通常の鍵交換ではID Tokenが失効するまで旧公開鍵を残し、秘密鍵漏洩時は入口停止と派生状態の破棄を先に行います。実鍵の作成や実環境への登録は別途承認です。

## 標準の処理順と毎回の確認

```mermaid
sequenceDiagram
    participant B as ブラウザー
    participant N as nginx
    participant R as oauth2-proxy
    participant C as nginx njs
    participant O as 番所OP
    participant D as D1
    B->>N: 未認証の保護ページGET
    N->>R: ローカルRPセッションの確認
    R-->>B: 標準の認証要求へ案内（state・nonce・PKCE S256）
    B->>O: authorize（登録client・正確なredirect_uri）
    O-->>B: 一般ログイン画面または有効な一般ログインを確認
    B->>O: 必要時だけID・パスワードを同一Originへ送信
    O->>D: 一般セッション・認可要求・コードを一度だけ確定
    O-->>B: 標準response mode（queryを基準案）でcode・state・iss
    B->>R: 登録callback
    R->>O: token（code・code_verifier・client認証）
    O->>D: 対応・期限を再検証しコード消費とトークン発行を確定
    O-->>R: 標準token応答（ID Token・Access Token）
    R->>R: issuer・署名・audience・nonce等を検証
    R-->>B: RP Cookie・RPが保持した元ページへ案内
    B->>N: 元ページGET
    N->>C: 内部のオンライン確認
    C->>R: RPセッション確認
    R-->>C: 202・内部Access Token/sub
    C->>O: TLS中継を通してintrospect（client認証）
    O->>D: 親セッション・ユーザー・期限・対象を確認
    alt activeかつ対象・主体が一致
        O-->>C: active=trueと必要なメタデータ
        C-->>N: 許可
        N-->>B: 保護内容
    else 無効・削除・期限切れ
        O-->>C: active=false
        C-->>N: 未認証として拒否
    else 確認不能
        O-->>C: 障害
        C-->>N: 障害として拒否（ログインへ読み替えない）
    end
```

RPのresponse modeは標準queryを基準とし、認証経路のquery・Cookie・本文をログへ出しません。OPのform_postサポートは分けて検証し、RPのCSRF CookieとクロスサイトPOSTを未検証のまま必須にしません。元ページはRPの許可された戻り先として扱い、固定callbackとは区別します。図は選定案の責務を示します。隔離プローブと番所OPを使う結合検証は分けます。

## 状態と同一性

```mermaid
stateDiagram-v2
    [*] --> AuthRequest: 標準認証要求の検証
    AuthRequest --> Authenticated: 一般ユーザーを認証または有効セッションを確認
    AuthRequest --> Rejected: 不正・期限切れ
    Authenticated --> CodeIssued: client・redirect_uri・PKCE・nonceへ結び付ける
    CodeIssued --> TokenIssued: client認証とverifierを確認・コードを一度消費
    CodeIssued --> Rejected: 不一致・期限切れ・再利用
    TokenIssued --> Active: 現在の利用をintrospectionで確認
    Active --> Active: 有効な次の要求
    Active --> Inactive: ユーザー削除・親失効・期限切れ
    TokenIssued --> Inactive: 親失効・期限切れ
```

```mermaid
erDiagram
    GENERAL_USER ||--o{ GENERAL_SESSION : owns
    GENERAL_SESSION ||--o{ AUTHORIZATION_CODE : authorizes
    GENERAL_SESSION ||--o{ ACCESS_TOKEN : authorizes
    REGISTERED_CLIENT ||--o{ AUTHORIZATION_CODE : receives
    REGISTERED_CLIENT ||--o{ ACCESS_TOKEN : receives
    AUTHORIZATION_CODE ||--o| ACCESS_TOKEN : exchanges
    GENERAL_USER {
        string internalId PK
    }
    GENERAL_SESSION {
        string id PK
        string generalUserId FK
        integer absoluteExpiresAt
        integer lastUsedAt
    }
    AUTHORIZATION_CODE {
        string codeHash PK
        string clientId FK
        string sessionId FK
        string redirectUri
        string codeChallenge
        string nonce
        integer expiresAt
        integer consumedAt
    }
    ACCESS_TOKEN {
        string tokenHash PK
        string clientId FK
        string sessionId FK
        string audience
        integer expiresAt
    }
```

図は概念モデルです。要求・CSRF・試行制限・トランザクション判断行、登録設定はD1（移行前はSecret）、認可要求・コード・token等はD1へ分け、詳細仕様の確定境界を実装します。subには不変の一般ユーザー内部IDを使い、ログイン用IDやメールアドレスを主体の同一性に使いません。ID Tokenは署名された認証情報であり、RPが持つローカルセッションや、失効の判定に使う情報源ではありません。

## 実装境界と検証

一般ユーザーの本人確認は`use_cases/general-auth/`、OIDC要求への対応は`use_cases/oidc/`へ配置します。一般ログイン成功後の認可要求再開を担う`ContinueOidcUseCase`はOIDC側です。ファイルごとの配置と図は[UseCaseの配置設計][use-case-layout]を参照します。分類は探索性を改善するもので、一般認証とOIDCの既存依存を完全に分離する変更ではありません。

OPの登録client、claims、署名鍵、コード・token・一般セッションの保存と期限は[詳細仕様][contract]に定義します。subには不変の内部IDを使います。RP Cookieが残っていても削除・親失効・期限切れ・確認不能を拒否する要求は変えません。OP側のIntrospection実装と、nginx側でその結果を適用する責務は分けます。

HTTP/設定境界で値を検証し、Domainへframework・SQL・JOSEを持ち込みません。各UseCaseは単一操作で、共通のセッション/トークン確認をApplication Serviceへ置きます。UseCase間呼出しやInbound AdapterからのService直呼出しはしません。

受け入れはoauth2-proxyと実nginxを使い、保護対象→標準ログイン→callback→token交換/署名検証→元ページへのアクセスを確認します。issuer・署名・audience・nonce・state・PKCE不整合、コードの再利用・並行交換、メールなしclaims、Cookie制限・再起動を含めます。追加のオンライン確認では削除・ID再利用・親失効・期限・OP/DB/ネットワーク障害を故障注入し、保護要求が通らないことを確認します。独自クライアントだけの成功で代用しません。

ログインUIは画面仕様と過去の了承記録を基準とし、追加・変更する表示は製品コードより先に差分Mockで確認します。実際のデプロイの対象・設定差分・秘密の受渡し・戻す手順は具体化してから適用します。実環境変更やFree実行予算への適合は、ローカル相互運用とは別の確認です。

njsによる接続処理とTLS中継・Accessモードの固定接続先設定を採用します。実際のデプロイで未確認の事項を残し、失効反映の猶予や障害時の許可へ仕様を変更しません。

<!-- links -->
[logout]: ./logout.md
[use-case-layout]: ./use-case-layout.md
[njs]: https://nginx.org/en/docs/http/ngx_http_js_module.html
[nginx-auth]: https://nginx.org/en/docs/http/ngx_http_auth_request_module.html
[njs-examples]: https://github.com/nginx/njs-examples#external-service-authorization-httpaccessauth_remote_service
[cf-service]: https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
[rp-release]: https://github.com/oauth2-proxy/oauth2-proxy/releases/tag/v7.15.6
[proxy-source]: https://github.com/oauth2-proxy/oauth2-proxy/blob/v7.15.6/providers/oidc.go
[session-source]: https://github.com/oauth2-proxy/oauth2-proxy/blob/v7.15.6/pkg/middleware/stored_session.go
[spec]: ../specs/user-login.md
[product]: ../specs/product.md
[contract]: ../detail-specs/user-auth.md
[oidc]: https://openid.net/specs/openid-connect-core-1_0.html
[pkce]: https://www.rfc-editor.org/rfc/rfc7636.html
[bcp]: https://www.rfc-editor.org/rfc/rfc9700.html
[introspection]: https://www.rfc-editor.org/rfc/rfc7662.html
[rp-proxy]: https://oauth2-proxy.github.io/oauth2-proxy/configuration/providers/openid_connect/
[jose]: https://github.com/panva/jose
<!-- /links -->
