# 管理認証の構成・設計

バックエンドのTypeScript＋Honoは[技術構成の選択記録][options]に従い採用します。画面構成は[フロントエンドの選択記録][frontend-options]に従いReact＋Viteを採用します。Free／Paidは未決定です。利用者向けの約束は[管理ログイン仕様][spec]に従い、本書は責務、信頼境界、選択理由と処理の仕組みを定義します。要求・保存・競合の仕様は[詳細仕様][contract]、検査方法は[開発・検証設計][development]を参照します。

Domainのモデル・認証判断とSQLの確定条件の対応は、[Domain設計][domain-design]を参照します。

## 技術構成

| 対象 | 採用する構成と理由 |
| --- | --- |
| 言語・実行 | TypeScript、Cloudflare WorkersのES modules形式。ブラウザーとWorkerの言語を揃えつつ、外部DTO・内部型は分離する |
| HTTP | Hono。経路・Cookie・HTML応答の薄いAdapterに限定し、認証判断とSQLを置かない |
| 画面 | React＋Vite。HonoがHTMLの入口と認証前状態の初期値を返し、Reactが表示・入力・状態を管理する。認証APIは同じOrigin。React SSR・hydrationとクライアントルーターは導入しない |
| 保存 | Cloudflare D1。アカウント・要求・セッション・試行制限を同じDBに置く。WorkerのメモリーやKVを認証状態の判定に使わない |
| パスワード | Workersのnode:cryptoによるscrypt。後述の用途別プリセットから選び、独自の暗号実装やWASM依存を増やさない |
| 外部入出力 | ZodをHTTP・設定境界のみに使う。Application・Domainと画面表示へschemaや生のエラーを渡さない |
| 開発 | Node.js、npm workspaces、Wrangler。ローカルはworkerdとローカルD1で実行し、ブラウザーからは同一Originへ接続する |

Honoは[Workers向けの起動方法][hono-workers]を提供します。Workersの[node:crypto対応表][cf-crypto]ではArgon2が未対応のため、組込みで利用できるscryptを選びます。WASM版Argon2idを選ぶ場合はライブラリとメモリー・実行時間の評価が別に必要です。

### 実行予算と採用条件

[Workersの制限][cf-limits]にはFreeのCPU時間10msとメモリー128MBが示されています。採用したKDFとログイン要求全体の負荷は未実測であり、**Free／Paidは実測後に判断します**。測定項目と判断手順は[技術構成の比較案][options]に従います。実測前にPaidやCPU上限3000msを前提にしません。

KDF設定は数値を任意入力せず、次の固定プリセットを使います。未指定はstandard-v1、未知の名前は処理不能として拒否し、自動で軽量化しません。salt16バイト・導出32バイトは共通です。

| 設定 | scrypt N/r/p | maxmem | 用途 |
| --- | --- | --- | --- |
| standard-v1 | 32768/8/3 | 64MiB | 通常運用。[OWASPの最低水準候補][owasp-password]の32MiB構成 |
| test-light-v1 | 1024/8/1 | 4MiB | loopback接続のローカル隔離テスト・学習。架空資格情報専用 |

軽量設定は推奨防御水準を満たす運用設定ではありません。HTTPでは固定PUBLIC_ORIGINと実要求Originが一致し、HTTPSのlocalhost・127.0.0.1・[::1]である場合だけ許可します。非loopbackへの設定、不明な設定ではDB/資産へ触れる前に503を返します。ローカル作成CLIは同じWrangler設定を読み、remote作成CLIとCloudflareデプロイ設定はstandard-v1に固定します。Cloudflareの旧版に設定項目がなければ従来のstandard-v1として照合し、明示された軽量/未知のBindingはデプロイ前に拒否します。

```mermaid
flowchart LR
    Setting["用途別設定"] --> Guard["DI：名前・loopback・要求Originを検証"]
    Guard -->|許可したプリセット| Crypto["共通crypto Adapter：作成・照合"]
    Remote["remote作成・Cloudflareデプロイ"] -->|standard-v1固定| Crypto
    Record["記録のN/r/p"] -->|選択プリセットとの完全一致| Crypto
    Guard -->|不正| Reject["DB処理前に拒否"]
```

パスワード記録は使用したN/r/pを保存し、選択中のプリセットと完全一致するものだけを照合します。未知の組合せや設定不一致は資格情報不一致へ落とさず処理不能とします。設定変更でDBを自動更新・削除せず、今回は複数プリセットの混在照合や自動rehashを導入しません。再作成が必要なら運用者が保存先を明示して別途実施します。既存の標準レコード形式は維持します。

[Nodeのmaxmem仕様][node-crypto]に合わせ余裕を取りますが、128MB内で全負荷が安全だと確認した事実ではありません。Adapterで同一isolate内のKDF実行を1件に制限し、待ち行列を作らず、混雑時は503を返します。これは性能保護であり、ID単位のDBの試行制限の代わりにはしません。

実装時にworkerd上で通常・並行要求のCPU・メモリー・応答時間を測定します。基準を満たせなければパラメーターを黙って下げず、構成案を再検討します。実際のデプロイ先での予算内動作は別の検証であり、ローカル計測だけで確認済みとはしません。

## 構成と信頼境界

```mermaid
flowchart LR
    Browser["ブラウザー：未信頼の入力"] -->|"HTTPS：画面・ログイン要求"| Http
    subgraph Worker["番所 Worker：管理認証の信頼境界"]
        Http["Inbound Adapter：Hono・入出力検証"] --> In["Inbound Port"]
        In --> App["Application：作成・ログイン・管理状態確認"]
        App --> Domain["Domain：入力・期限・管理ユーザーの規則"]
        App --> Out["Outbound Port：保存・KDF・乱数・時刻"]
        Adapter["Outbound Adapter：D1・crypto"] -.->|"実装"| Out
        Http --> View["HTML入口：Reactのマウント先・初期値"]
    end
    Adapter -->|"Binding・パラメーター束縛SQL"| D1["D1：認証状態の保存先"]
    Operator["運用者の管理端末"] --> CLI["CLI Adapter：対話入力"]
    CLI --> Create["共通の作成ユースケース"]
    Create --> Store["保存Port・ローカルBindingまたはD1 REST Adapter"]
    Store --> D1
```

ブラウザーの権限フラグ・ユーザーID・Cookieの存在だけを信頼しません。サーバーがD1の管理セッションと管理ユーザーを照合します。D1の管理資格情報を持つ運用者・Worker・実行基盤は信頼対象であり、これらの侵害や同一Originの任意JS実行からの完全防御を主張しません。

初回作成CLIは公開HTTPの管理者登録APIを使いません。Application・Domain・KDFをWorkerと共有し、窓口だけを分けます。D1 REST用の管理資格情報は運用者のプロセスだけが扱い、Workerやブラウザーには配布しません。

### 配線と保護対象

- URLは `/admin/login`、管理画面は `/admin`、対応する状態確認APIは `/api/admin/session` とする案です。
- WorkerがHTMLの入口を返し、Reactが画面を描画します。管理画面のHTML入口も認証境界を通し、静的HTMLによる迂回を許可しません。JS/CSSにアカウント情報を埋め込みません。
- Static Assetsは `run_worker_first: true` とし、Workerが全要求を受けます。公開するのはbuild成果物の `/assets/` 配下のJS/CSSだけです。SPA fallbackを使わず、未知の経路とHTMLの別名で認証を迂回できないようにします。[公式のWorker優先設定][cf-assets]を使用します。
- 管理画面とAPIは同じ状態確認ユースケースを通します。無効な認証はHTMLではログイン案内、APIでは401、DB障害は双方503とし、成功HTMLへ置き換えません。
- DBの認証確認は都度primaryへ送り、D1 Sessions APIは使用しません。公式資料では[Sessions APIを使わない問い合わせはprimaryへ送られる][cf-replication]ため、この小規模構成では読み取りレプリカとbookmarkを導入しません。

## ログインの処理順

```mermaid
sequenceDiagram
    participant B as ブラウザー
    participant H as HTTP Adapter
    participant A as ログインApplication
    participant K as KDF Adapter
    participant D as D1 Adapter
    B->>H: GET /admin/login
    H->>A: 管理状態の確認・認証前要求の作成
    A->>D: 新規要求の保存（10分期限）
    D-->>A: 保存成功
    H-->>B: HTML（React入口・要求ID・CSRF）と認証前Cookie
    B->>H: POST /api/admin/login（JSON・Origin・Cookie）
    H->>H: 形式・Origin・入力検証
    H->>A: 検証済み入力
    A->>D: 認証前状態・試行制限・資格情報の取得
    D-->>A: 現在の要求・制限・資格情報
    A->>K: 存在する資格情報またはダミーで照合
    K-->>A: 一致・不一致
    Note over A,K: KDF処理不能なら即503。DBの確定処理へ進まない
    A->>D: batch：要求・制限を再検証して結果を原子的に確定
    alt 認証成功を確定
        D-->>A: セッション保存・要求消費・失敗回数リセット
        H-->>B: 200 next=/admin と新しい管理Cookie
        B->>H: GET /admin
        H->>A: 管理状態確認
        A->>D: 管理セッションを再検証・最終利用更新
        D-->>A: 検証成功または拒否・確認不能
        A-->>H: 管理状態の結果
        H-->>B: 検証成功時だけ共通枠を表示
    else 不一致・制限・無効な要求
        D-->>A: 結果別の拒否
        H-->>B: 401・429・403（管理Cookieを発行しない）
    else 保存・照合・確認不能
        D-->>A: 処理不能または結果不明
        H-->>B: 503 または通信断（自動再送しない）
    end
```

事前読み取りの後に他の要求が成功・制限へ移る可能性があるため、KDFの結果だけで成功を返しません。確定時のDB内で要求の未消費・期限・資格情報の同一性・最新の制限を再検証します。外側でSQLの結果をawaitしてから別の更新を行う形をトランザクションと呼びません。

## 状態とライフサイクル

```mermaid
stateDiagram-v2
    state "未認証" as Anonymous
    state "認証前要求が有効" as Pending
    state "管理ログインが有効" as Active
    state "期限切れ" as Expired
    [*] --> Anonymous
    Anonymous --> Pending: 認証前要求を発行
    Pending --> Pending: 不一致・期限内で再入力
    Pending --> Anonymous: 10分経過・Cookie不一致
    Pending --> Active: 保存と要求消費を同時確定
    Active --> Active: 検証成功・最終利用更新
    Active --> Expired: 12時間または無操作1時間
    Expired --> Pending: ログイン画面を開き直す
    Active --> Anonymous: レコード・管理ユーザーなし
```

期限判定はDB保存時刻と現在時刻の比較で行い、期限と同時なら拒否します。期限切れセッションを最終利用更新で復活させません。状態確認不能は別の認証状態ではなく、その要求を503で拒否する障害です。ブラウザー終了は状態遷移の原因にしません。

## データモデル

```mermaid
erDiagram
    ADMIN_ACCOUNT ||--o{ ADMIN_SESSION : owns
    ADMIN_ACCOUNT {
        integer singleton_slot PK
        string internal_id UK
        string user_id_normalised UK
        string password_record
        string bootstrap_operation_id UK
        integer created_at_ms
    }
    ADMIN_SESSION {
        string token_hash PK
        string admin_id FK
        integer created_at_ms
        integer absolute_expires_at_ms
        integer last_used_at_ms
    }
    ADMIN_LOGIN_REQUEST {
        string request_hash PK
        string browser_hash
        string csrf_hash
        integer created_at_ms
        integer expires_at_ms
    }
    ADMIN_LOGIN_FAILURE {
        string operation_id PK
        string user_id_normalised
        integer failed_at_ms
    }
    ADMIN_LOGIN_LIMIT {
        string user_id_normalised PK
        integer blocked_until_ms
    }
    AUTH_DECISION {
        string operation_id PK
        string outcome
        string user_id_normalised
        string request_hash
        boolean count_failure
        string admin_id
        string session_hash
        integer blocked_until_ms
        integer decided_at_ms
    }
```

初回管理ユーザーは `singleton_slot = 1` のCHECKとPRIMARY KEYで1件に限定し、内部識別はUUID v4を使います。セッションは内部IDへ結び付け、一般ユーザーを同じ表へ混ぜません。要求・失敗・制限は存在しないIDにも適用するため、管理ユーザーへの外部キーを要求しません。

AUTH_DECISIONはD1 batch内で共通の判断を各更新へ渡す作業表です。1トランザクション内で作成・結果取得・削除し、正常commit後に行を残しません。判断と複数更新を固定のbatchへ落とすために使用し、汎用の認証履歴や結果照会APIへ拡張しません。具体的な列制約・更新順・検証は[詳細仕様][contract]に従います。

## 脅威・限界と対策

| 脅威・障害 | 対策と検証 |
| --- | --- |
| 偽造・一般ユーザー区分・固定セッション | 管理Cookieと管理表だけを受理し、成功時に新しい乱数を生成。ダミーの一般ユーザーCookieでも拒否する |
| ログインCSRF・他Origin | [OWASPのログイン前保護][owasp-csrf]を参考に、認証前状態と独立CSRF、厳密なOrigin照合。SameSiteだけを根拠にしない |
| 不存在IDの探索 | 同じエラー、同じ試行制限、同じパラメーターのダミーKDF。完全に等しい応答時間までは保証しない |
| 総当たり・メモリー枯渇 | ID単位のDB計数・KDF実行制限・小さいbody上限。多数の異なるIDや大量の画面発行による資源消費を完全には防げない |
| 同時送信・応答消失 | 同一要求の成功を1回に限定。保存と消費を同一batch。結果不明時に成功Cookieを作り直さず、利用者の再アクセスで確認 |
| DB障害・期限切れ | 確認不能なら拒否。期限切れ判定は掃除を待たない。障害を不一致へ変換せず、ログへ秘密情報を出さない |
| XSS・古い画面 | HTMLエスケープ、外部JSのみ、CSP、no-store。サーバーは画面の表示状態を権限の根拠にしない |

大量要求への入口制御・費用制限・監視と利用者の環境のデプロイ設定は実環境へ適用する前に別途確認します。管理者1人の学習用構成という範囲を超える耐攻撃性を主張しません。

## Applicationの呼び出し境界

管理認証のUseCaseと、管理セッションに対する更新要求を保護する`PrepareAdminActionUseCase`は`use_cases/admin-auth/`へ置きます。認証状態の清掃は`use_cases/maintenance/`です。ファイルごとの配置と図は[UseCaseの配置設計][use-case-layout]を参照します。

UseCaseの公開業務メソッド・呼び出し元・共通処理の規則は[バックエンド開発ルール][backend-rules]を参照してください。HTTP・CLI・定期実行のInbound AdapterがInbound Portを介して操作を開始し、DIは生成・注入を担当します。UseCase間をInbound Portやコールバックで接続せず、共有する手順はApplicationのServiceクラスへ置きます。Serviceから別UseCaseへの呼び出しや、Inbound AdapterからServiceへの直接呼び出しも行いません。

Service化でも認証状態の分類、利用時刻更新、CSRFの事前確認と保存時の再検証・原子性は変更しません。一般ユーザーの取得・更新に関する境界は[一般ユーザー管理の設計][admin-users]も参照します。

<!-- links -->
[use-case-layout]: ./use-case-layout.md
[domain-design]: ./admin-auth-domain.md
[frontend-options]: ./frontend-options.md
[options]: ./technology-options.md
[spec]: ../specs/admin-login.md
[contract]: ../detail-specs/admin-auth.md
[development]: ../development.md
[hono-workers]: https://hono.dev/docs/getting-started/cloudflare-workers
[cf-crypto]: https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/
[cf-limits]: https://developers.cloudflare.com/workers/platform/limits/
[owasp-password]: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
[node-crypto]: https://nodejs.org/api/crypto.html
[cf-assets]: https://developers.cloudflare.com/workers/static-assets/routing/worker-script/
[cf-replication]: https://developers.cloudflare.com/d1/best-practices/read-replication/
[owasp-csrf]: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
[backend-rules]: ../../backend/AGENTS.md
[admin-users]: ./admin-users.md
<!-- /links -->
