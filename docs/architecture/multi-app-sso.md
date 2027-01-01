# 複数アプリのシングルサインオン設計

[Webアプリの結合検証][web-app]で使うアプリAと、更新通知を配信するアプリBを例に、同じブラウザーで番所の一般ログインを共有する流れを示す。各アプリは独立したRPとして登録する。

## 認可とセッションの境界

```mermaid
sequenceDiagram
    actor U as 同じブラウザー
    participant A as アプリA（RP）
    participant OP as 番所
    participant H as アプリB RP（nginx経由）
    U->>A: アプリAを開く
    A-->>U: Aの認可要求へ転送
    U->>OP: 一般ログイン
    OP-->>U: OP Cookieを設定しAへ転送
    U->>A: Aのcodeとstate
    A->>OP: Aの認証情報とverifierで交換
    A-->>U: 検証後にAのCookieを設定
    U->>H: 保護ページの直接URL（Hのセッションなし）
    H-->>U: 401 ログイン案内（保護データなし）
    U->>H: 本人がログインを選択（同一Origin・CSRF検証）
    H-->>U: H専用のstate・nonce・PKCEで認可へ転送
    U->>OP: 通常の認可要求とOP Cookie
    alt 一般セッションが有効
        OP-->>U: 再入力を省略してHへ転送
    else 未ログイン・失効・再認証指定
        OP-->>U: 一般ログイン画面
        U->>OP: 本人確認
        OP-->>U: 成功時だけHへ転送
    end
    U->>H: Hのcodeとstate
    H->>OP: state検証後にHの認証情報とverifierで交換
    OP-->>H: H宛てのトークン
    H->>OP: ID Token検証後にIntrospection
    H-->>U: 有効ならHのCookieを設定し元のページへ
```

- 番所だけが一般セッションを管理する。管理者Cookieは使えない。通常の認可では[一般認証仕様][auth]に従い、親が有効なら同じ主体と元の認証時刻を使う。別ブラウザー、Cookie欠落、親の失効・無操作期限・絶対期限、`prompt=login`、`max_age=0` または許容経過時間の超過では再入力を求める。`prompt=none` で本人確認が必要なら `login_required` を返す。
- 各ホストが自分のCookieだけを発行する。Domainを指定せず、Secure・HttpOnly・Path=/・SameSite=Laxを使う。アプリBは不透明な独自IDを再発行し、秘密・トークン・verifierはサーバーで保持する。アプリAのCookieやコードを受け取らない。ログアウトで親が失効すると両RPの次のオンライン確認は失敗する。他ホストのCookieを直接消さない。
- アプリBはブラウザーと結び付いた短命で一回限りの要求を作り、復帰先は検証済みの同一Origin内の閲覧経路だけを保存する。署名・issuer・aud・期限・nonceを検査し、Introspectionでactive、client_id、対象APIのaud、sub、scope、exp、token_typeを照合する。照合不能ならセッションを作らない。

## アプリBで保護する経路

この例ではnginxでTLSを終端し、固定Hostで上流へ転送する。外部から上流へ直接接続できないようにし、外部由来の認証・転送ヘッダーを信用しない。設定が欠けた場合は公開を停止する。

| 経路 | 確認するタイミング |
| --- | --- |
| 画面・静的ファイル | 直接URLを含め配信前に確認する。未認証の画面遷移には401でログインを案内する |
| 業務API | 要求ごとに保護データを取得・更新する前に確認する |
| 更新通知（SSE） | 接続・再接続時と、購読者ごとに初回同期・更新を送る直前に確認する |
| 内部の稼働確認 | 外部からの接続を拒否し、保護データを返さない |

API・SSEはログインへ転送しない。未認証・失効は401、終了保留は409で同じ操作の結果確認へ案内し、確認済みの主体や宛先の不一致はセッションを破棄して403、番所の障害・応答不正・タイムアウトは503とする。画面も不一致・確認不能・終了中に自動ログインを繰り返さない。保護応答はno-storeとし、拒否時に取得済みの保護データを隠してメモリーから破棄する。再表示には再確認を必要とする。

## 一般SSOの期限判定

```mermaid
flowchart TD
  R[アプリB / アプリA] --> I{番所がDB時刻で親とトークンを検証}
  I -->|失効・期限到達| X[active=false]
  I -->|通常照会成功| A[親の最終利用を更新]
  I -->|passive成功| P[親の最終利用を維持]
  A --> T[exp と idle_expires_at を返す]
  P --> T
  T --> D[RPは両期限とトークン期限の最短で表示・送信を停止]
```

同じ親を使うRPの通常照会は共通の無操作期限を更新する。他のRPでの操作は次の照会成功時に反映する。各RPは[継続設定ごとの期限][shared]に従い、既知の期限を超えて表示を続けない。

応答項目や期限の扱いに互換性がない場合は受付を止め、処理中の要求が終了してから両RPと番所を切り替える。

## 更新通知と無操作期限

通常のIntrospectionは成功時に親の最終利用時刻を更新する。自動確認で無操作期限を延ばさないため、番所のIntrospectionにフォーム項目 `bansho_activity=passive` を指定できる。省略時は従来通り。重複・未知値は400。passiveでは同じクライアント認証と発行記録・登録・親・利用者・期限の照合をDBの現在時刻で一括して行い、最終利用時刻を更新しない。成功時のactive=trueに同名・同値を添え、アプリBは応答で対応を確認できなければ停止する。通常確認へ自動で切り替えない。

- アプリBが操作起点の要求と自動取得を区別する。SSE開始・通知送信・再接続・復帰・自動再取得・再試行はpassiveとし、RP自身の無操作期限も延ばさない。15秒ごとのheartbeatは通信維持にだけ使う。
- 更新通知の要件に対し、sync・updateの送信ごとに番所を照会する。応答待ちは最大5秒。送信ごとにローカル失効、終了中、既知の期限を検査する。[失効反映の設計][revocation]に従い、画面表示中や無通知の接続に対する定期照会は行わない。他の要求へ判定を流用しない。
- 失効・不一致・確認不能が分かった時点で送信を止め、購読を解放する。通信切断時はEventSourceを閉じ、無条件に再試行しない。状態確認成功時だけ一度再接続し、再失敗時は手動再試行を待つ。再認証後は新たなsyncを受けて一覧と本文を再取得する。

```mermaid
sequenceDiagram
    participant H as アプリB
    participant OP as 番所
    participant DB as D1
    H->>OP: 自動照会（bansho_activity=passive）
    OP->>OP: RP認証と入力検査
    OP->>DB: 発行記録・登録・親・利用者・DB時刻を一括参照
    DB-->>OP: 最終利用を更新せず現在状態を返す
    alt 有効
        OP-->>H: active=true と passive の明示
        H->>H: 主体・対象・期限・終了状態を再照合
    else 無効または確認不能
        OP-->>H: active=false またはエラー
        H->>H: 通知・表示を停止
    end
```

## 登録・復旧と検証

この例で登録する戻り先はアプリBのOrigin直下の `/oauth2/callback`（認可）と `/bansho/logout/callback`（終了）だけ。アプリBの公開経路もこの2つに一致させる。パスが違う場合は登録を広げず切替を中止する。

[複数RPの登録設計][registry]に従い、既存登録と署名鍵を切替前の控えと比較する。アプリB側の独立した設定から共通issuer、固有のclientId・秘密の照合値・Origin・resourceAudience、認可と終了の戻り先を突き合わせる。秘密は別ファイルから読み、比較値も出力しない。架空の2登録で変更・重複・取り違えを検出する。

隔離Workerとテスト用D1で、同じOP Cookieを使った2回目の認可でsub・auth_timeが同一、aud・nonce・コード・交換がRP固有になることを検査する。親失効、別ブラウザー、別利用者の並行利用、passiveでの無操作期限到達も確認する。

TLS、上流への直接接続の禁止、秘密と復旧用の控えを確認してから、[SSOの検証手順][verified]に従って両RPを検証する。


<!-- links -->
[shared]: shared-session.md
[revocation]: ./session-revocation.md
[verified]: ../verification/sso-verification.md
[web-app]: ../verification/rp-integration-verification.md
[auth]: ../detail-specs/user-auth.md
[registry]: multi-rp-registration.md
<!-- /links -->
