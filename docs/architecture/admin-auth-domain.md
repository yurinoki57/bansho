# 管理認証のDomainモデルと保存時の再検証

本書は管理認証のDomainモデルと、保存時の再検証との関係を定義します。

[管理ログイン仕様][spec]と[詳細契約][contract]の外部動作を維持して、実装済みの管理認証・認可の意味をDomainへ表現します。既存の[管理認証設計][architecture]を前提に、責務と技術の境界を具体化します。一般ユーザー機能・ログアウト・汎用権限・UI変更・配備は対象に含めません。

## 規則と所有先

| 規則・意味 | 移行前の配置 | 所有先と実利用 |
| --- | --- | --- |
| ログインIDの3〜64文字・ASCII許可文字・小文字化 | domain/credentials.tsのnormaliseUserId | LoginIdの生成処理。作成・ログインApplicationから使用 |
| パスワード15〜128コードポイント・Ccと不正サロゲート拒否・空白保持 | domain/credentials.tsのisValidPassword | InputPasswordの生成処理。作成・ログインApplicationから使用 |
| 保存済み資格情報の関連・同一性 | PortのinternalId/record、login-decision.ts | AdminAccountとStoredCredential。照合に使った記録と確定時の記録を区別 |
| KDF記録のJSON・scryptプリセット・salt/keyの符号化 | DomainのPasswordRecord型、crypto Adapter | 技術形式はcrypto Adapter。Domainは不透明な保存済み資格情報として扱う |
| 要求・ブラウザー・CSRFの結合、10分期限・時刻逆行 | D1LoginUnitOfWork.inspect、login-decision.ts | AdminLoginRequestの照合・有効性。Applicationの事前判断とDB確定条件の対応を検証 |
| 不存在IDも含む5分窓・5回目から5分制限 | login-decision.ts、inspect、pruneExpired | LoginAttemptLimit。認証ポリシーと期限切れ掃除の規則に使用 |
| 要求→制限→資格情報の同一性→一致／不一致の判断順 | login-decision.ts | AdminLoginPolicy。複数モデルを使う純粋な判断として表現 |
| 絶対12時間・無操作1時間・時刻逆行・利用更新 | D1AdminSessionRepository.verifyAndTouch | AdminSessionと管理アクセスの判断。Applicationと保存側から使用 |
| 期限切れ要求・セッション・窓外失敗・解除済み制限の削除 | D1AuthStateUnitOfWork.pruneExpired | Domainの期限・削除条件、D1の条件付きDELETE。掃除を許可条件にしない |
| 初回1件作成・重複拒否・結果不明照合 | CreateAdminUseCase、bootstrap-sql.ts | AdminAccountの生成とApplicationの保存手配。singleton・操作ID照合は保存側 |

パスはbackend/src/以下を基準とします。DBの行構造・作業表をそのままDomainモデルにはしません。auth_decisionはAdapter内の原子的な確定のための作業表であり、業務上のエンティティではありません。

## 責務と依存

| 層 | 担当 | 境界から出さないもの |
| --- | --- | --- |
| Domain | 値の生成・不変条件、管理ユーザーとの関連、期限・試行制限・状態遷移、複数モデルの認証判断 | HTTP・SQL・D1・Zod・node:crypto・JSON記録形式への依存 |
| Application | Inbound Portの入力からモデルを生成、Outbound Portで取得・KDF・乱数・保存を手配、Domain判断を呼ぶ、確定結果をInbound Portの結果へ変換 | SQL行・DB例外・HTTP応答・Cookie |
| Inbound Adapter | HTTP/CLIの形式・Origin・Cookie・本文検証、Applicationの呼出しと応答変換 | DB照会・KDF実行・独自の認証成立判断 |
| Outbound Adapter | Application所有Portの実装、保存形式の解析・変換、DB時刻の取得、暗号計算、条件付き更新・原子的batch | Domainの規則を置き換える技術都合の認証許可 |

```mermaid
flowchart LR
    HTTP["HTTP / CLI Adapter"] --> IN["ApplicationのInbound Port"]
    IN --> APP["Application：取得・照合・保存の手配"]
    APP --> DOMAIN["Domain：値・モデル・判断"]
    APP --> OUT["ApplicationのOutbound Port"]
    DB["D1 Adapter：SQL・原子的確定"] -.->|実装| OUT
    CRYPTO["crypto Adapter：KDF・乱数・ハッシュ"] -.->|実装| OUT
    DB -->|保存側の規則適用・値の復元| DOMAIN
    DB --> STORE["D1：保存状態と確定時刻"]
```

暗号計算・乱数生成のPortはApplicationに一つだけ置きます。Domainには照合結果・検証済みの値・現在時刻を渡し、PortやClockを重複定義しません。現在時刻は数値として明示的に受け、DomainからDate.now等を呼びません。確定判断は既存どおりDB時刻を使います。

## 値とモデル

readonlyの値を基本とし、値の生成・復元は非公開constructorを持つfactoryで検証します。AdminAccountは検証済みの値を組み合わせます。業務上の不正値は生成結果の直和型で拒否し、通常の分岐に例外を使いません。型アサーションだけでモデルを成立させません。

| モデル | 持つ意味と処理 |
| --- | --- |
| LoginId | 検証済み・正規化済みID。ログイン照合と試行制限のキー。不変の内部IDとは別の型 |
| InputPassword | 現行規則を満たす入力の並び。trim・Unicode正規化・切り詰めなし。取得はKDFに渡す箇所へ限定 |
| AdminAccountId | アカウント同一性。既存の内部ID表現を維持し、LoginIdの変更とは分離 |
| StoredCredential | 保存された資格情報。生パスワードと別の型。保存表現を不透明な値として保持し、同一性は取得した記録との完全一致で扱う |
| AdminAccount | 内部ID・LoginId・StoredCredentialの関連。不存在をダミーアカウントへ置き換えない |
| AdminSession | 保存用ハッシュ、所有する管理ユーザーID、作成・絶対期限・最終利用時刻。期限・時刻逆行・利用更新・削除対象の規則 |
| AdminLoginRequest | request/browser/CSRFの保存用ハッシュ、作成・期限。対応確認、10分期限、消費可能性を表す |
| LoginAttemptLimit | LoginId単位の失敗時刻とblockedUntil。5分窓の計数、5回目からの制限、解除、成功時リセット |
| 認証ポリシー（prepareLogin / decideLogin） | 要求・制限・現在のアカウント・照合に使った資格情報・一致結果から認証判断と必要な状態変更を返す |

生トークンはcrypto Portとの受け渡しに限定し、Domainでは保存用ハッシュをTokenHashで検証します。生値から認証済み状態を直接作れない構造にします。正準Base64urlの解析とSHA-256計算はcrypto Adapterに残し、Domainには検証済みハッシュを渡します。管理用と一般用の共通Userモデルや汎用Permissionは作りません。

StoredCredentialはscryptのパラメーターを知りません。現行のPasswordRecord型・プリセット・JSON・符号化検証はcrypto Adapter側へ移し、ApplicationのHasher／Verifier Portは入力パスワードと保存済み資格情報を明示的に受け渡します。文字列の再シリアライズで「照合時の記録」との一致条件を変えません。ダミーKDFはcrypto側の技術的防御であり、Domainのアカウント存在を作りません。

HTTP DTO・Applicationの入出力・Domainモデル・保存行はそれぞれの所有先で定義し、境界で明示変換します。HTTPの欄別エラー表示用の入力確認にもモデルの生成規則を使えますが、Application自身も生成結果を確認し、HTTPを経由しないCLIや直接呼出しから検証を抜けられないようにします。

## 認証判断とDB確定の関係

Domainは認証の規則を表し、SQLは更新時点の最新状態へ同じ条件を適用します。Domainの事前判定だけで成功を返す方式、全状態を読み出して無条件に書き戻す方式、KDF中にDBトランザクションを開く方式は採用しません。

AdminLoginPolicyは事前確認と照合後の候補判断に実際に使用します。不一致を判定してもApplicationだけで401を返さず、失敗計数を含む確定Portへ進みます。事前状態での候補は最終許可ではありません。KDFの処理不能は確定Portへ進まずunavailableとします。

| 判断順と規則 | Domainの判断 | DB確定時の再検証・更新 |
| --- | --- | --- |
| 現在時刻が要求作成より前 | unavailable、失敗に数えない | CASEの先頭で同じ順序を維持 |
| 要求なし・対応不一致・使用済み・期限同時以降 | invalid-request | ハッシュ3種で結合し未消費・期限を確認 |
| blockedUntil > now | limited、解除を延長しない | 最新制限を確認し、失敗行・解除時刻を更新しない |
| 照合時と現在の内部ID／資格情報が違う | unavailable | 内部IDと元の保存表現を完全一致で比較 |
| アカウント存在かつKDF一致 | 成功候補 | セッション保存・要求消費・失敗と制限のリセットを同じbatchで確定 |
| 不一致・不存在ID | 失敗候補。5回目はlimited | 最新の窓内失敗数を再計数し、1件追加・必要時だけ制限開始 |

失敗窓は `now - 300000 < failedAt <= now`、制限は5回目から300000ms、Retry-Afterは差分の秒数切り上げで最低1秒とします。入力不正・要求不正・障害は数えません。制限解除時は過去の失敗が5分窓から外れる現行の意味を維持し、掃除の実行有無に依存させません。

確定Portは現在と同じ固定D1 batchを1回送ります。共通の判断行に基づいてセッションINSERT、要求DELETE、成功時リセット、不一致時の失敗INSERT・制限更新を行い、判断を取得して作業行を削除します。変更後も0件更新を認証成功と扱いません。Applicationはconfirmedを確認したときだけ、メモリーに保持した新しい生セッション値を返します。

DBなしでDomainを検査できる一方、SQLで更新時の条件を再表現する部分は残ります。この重複は並行処理とD1の固定batchに必要な境界として明記し、同じ入力状態に対するDomainとSQLの結果・状態変更を比較するテストで差を検出します。期限・窓・回数等の実行時定数はDomainからAdapterへ渡し、固定migrationのCHECKとの一致も検査します。DomainへSQLの式・テーブル名を持ち込みません。

```mermaid
sequenceDiagram
    participant H as HTTP Adapter
    participant A as Application
    participant M as Domainモデルとポリシー
    participant P as Outbound Port / Adapter
    participant D as D1
    H->>A: 形式検証済みの入力
    A->>M: LoginId・InputPasswordを生成
    A->>P: 要求・制限・資格情報・DB時刻を取得
    P->>D: 事前スナップショットを読む
    D-->>A: Portの検証済みスナップショット
    A->>M: 要求・制限を事前判定
    alt 要求不正・制限中・確認不能
        M-->>A: 拒否・unavailable
    else 照合可能
        A->>P: 保存済み資格情報またはダミーでKDF
        P-->>A: 一致・不一致または処理不能
        A->>M: アカウント存在と照合結果から候補を判断
        A->>P: 期待する資格情報と照合結果で確定を依頼
        P->>D: 最新状態で再判断・原子的に確定
        D-->>P: 確定結果または結果不明
        P-->>A: confirmed / 拒否 / unavailable
        A-->>H: confirmed時だけ生セッションを返す
    end
```

KDF処理不能の場合は候補判断・確定を行わず拒否します。DB障害・batch応答消失もunavailableとし、確定要求を自動再送しません。SQLとDomainのテスト上の一致を、配備先の稼働確認済みとは扱いません。

## セッション確認と管理アクセスの許可

管理画面と状態APIは同じCheckAdminSession Inbound Portを使い、管理セッションと所有アカウントが有効で、保存側の検証・利用更新が確認された場合だけ許可します。Cookieの存在・Domainの事前評価だけでは許可しません。

AdminSessionは作成時刻・最終利用時刻・絶対期限の不変条件と、`now < absoluteExpiresAt` かつ `now < lastUsedAt + 3600000` を表します。nowが作成または最終利用より前ならunavailableです。利用成功時だけlastUsedAtを進め、絶対期限を延長しません。

Portは技術的な行型を返さず、条件付きUPDATEの成功証跡と復元に必要な検証済みの時刻・管理ユーザーとの関連を返します。Applicationはモデルの復元・管理アクセス判断を呼び、保存側の成功とDomainの有効性の両方を満たした場合にだけauthenticatedへ変換します。拒否理由の復元にもDomainを使いますが、UPDATE不成立後のSELECTから許可へ転換しません。

```mermaid
sequenceDiagram
    participant H as 管理HTML / API
    participant U as CheckAdminSessionUseCase
    participant A as AdminSessionService
    participant M as AdminSession
    participant D as D1 Adapter
    H->>U: Inbound Port経由で生トークンを渡す
    U->>A: check
    A->>D: crypto Portで検証・ハッシュ化後にverifyAndTouch
    D->>D: 所有者・時刻・期限を条件付きUPDATEで再検証
    alt UPDATEが成功
        D-->>A: 成功証跡・復元用データ・判定時刻
        A->>M: 復元・管理アクセスの有効性を確認
        M-->>A: 有効 / 不整合で確認不能
        A-->>U: 両方成功の場合だけauthenticated
        U-->>H: Inbound Portの結果へ変換
    else UPDATEが不成立
        D->>D: SELECTは拒否理由の取得のみ
        D-->>A: レコードなし / 拒否の復元用データ / 障害
        A->>M: 期限切れ・逆行等の拒否理由を分類
        A-->>U: not-authenticated / expired / unavailable
        U-->>H: Inbound Portの結果へ変換
    end
```

UPDATEのRETURNINGで利用更新後の時刻を返しても、更新前の無操作期限を検査した証明にはなりません。許可を保証するSQLの条件は残し、テストでは更新前のモデルにDomain規則を適用した結果とUPDATEの成立・保存後時刻を比較します。更新失敗後に別の読み取りで状態が変わっても、その要求を成功へ変換しません。

## 状態遷移と掃除

```mermaid
stateDiagram-v2
    state "認証前要求が有効" as Pending
    state "要求が消費済み" as Consumed
    state "要求期限切れ" as RequestExpired
    [*] --> Pending: 保存成功
    Pending --> Pending: 不一致・制限・障害（期限延長なし）
    Pending --> Consumed: セッション保存と同時確定
    Pending --> RequestExpired: 作成から10分以上
    Consumed --> [*]
    RequestExpired --> [*]: 掃除
```

```mermaid
stateDiagram-v2
    state "有効な管理セッション" as Active
    state "期限切れ" as Expired
    [*] --> Active: 認証成功を保存
    Active --> Active: 検証成功・lastUsedAt更新
    Active --> Expired: 絶対12時間または無操作1時間
    Active --> [*]: 所有アカウントまたは保存レコード消失
    Expired --> [*]: 掃除
```

時刻逆行・障害は別の認証状態へ遷移させず、その操作を確認不能として拒否します。試行制限も有効セッションを失効させません。制限中は解除時刻を延長せず、解除時刻同時以降は再試行可能です。

```mermaid
erDiagram
    ADMIN_ACCOUNT ||--o{ ADMIN_SESSION : owns
    LOGIN_ID ||--o| ADMIN_ACCOUNT : identifies
    LOGIN_ID ||--o{ LOGIN_FAILURE : keys
    LOGIN_ID ||--o| LOGIN_LIMIT : keys
    ADMIN_ACCOUNT ||--|| STORED_CREDENTIAL : has
    ADMIN_LOGIN_REQUEST {
        string requestHash
        string browserHash
        string csrfHash
        integer createdAt
        integer expiresAt
    }
    ADMIN_SESSION {
        string tokenHash
        string adminAccountId
        integer createdAt
        integer absoluteExpiresAt
        integer lastUsedAt
    }
```

図の関連は業務上の意味を示し、テーブル追加や汎用Repository追加を意味しません。不存在LoginIdにも失敗・制限があり、管理ユーザーへ無理に内包しません。

掃除のユースケースはDomainの削除基準を選び、AuthStateUnitOfWorkを呼びます。実際の削除時にSQLでも最新の期限条件を評価し、4種類の状態を同じbatchで削除します。有効セッションが利用更新された場合は最新のlastUsedAtで判定します。事前に集めたハッシュ一覧の無条件DELETEは行いません。

## Portと保存形式

- Inbound PortとHTTP・Cookieの外部契約は維持します。Application内部で値を生成し、Domainの結果を既存の結果種別へ変換します。
- LoginUnitOfWork.inspectは現在Adapter内にある期限・制限の分類をApplicationで行えるよう、要求・アカウント・制限・DB時刻の取得契約へ変えます。SQL行・Portの取得値・Domainモデルは明示変換し、片方だけnull等の壊れた保存構造はunavailableにします。
- confirmは未消費・期限・最新制限・照合時の資格情報をDB内で再検証する操作として残します。Domainの候補判断は最新状態を上書きする指示にしません。
- AdminSessionRepositoryは上記の成功証跡と復元値・拒否理由取得用の値を返す契約に変えます。AuthStateUnitOfWorkはDomainの期限方針を受け、SQLで最新状態を再評価します。
- 初回作成はLoginId・InputPassword・AdminAccountを使い、Hasherへ渡す生値と保存へ渡す資格情報を区別します。singleton制約とbootstrap operation IDの読取り確認は維持します。
- 既存テーブル・Cookie・API・KDFプリセット・保存表現を変えず、データ移行は不要です。保存形式等を変更する場合は設計へ戻して確認します。

## 検証条件

1. 現行の外部契約テストを保持し、値・モデル・ポリシーのDBなしテストを追加します。ID・入力パスワードの境界、期限直前／同時／直後、時刻逆行、5分窓の開閉、4回目／5回目、制限解除・成功時リセットを確認します。
2. ApplicationテストはFake Portで取得→Domain→KDF→確定の順、入力不正時の呼出し抑止、不存在IDのダミー照合、処理不能時の確定抑止、confirmed以外で生セッションを返さないことを確認します。
3. D1 Adapterテストは同じ架空状態・固定時刻をDomainと実SQLへ与え、結果だけでなく失敗追加・制限時刻・要求消費・セッション数・lastUsedAt・絶対期限・削除対象を比較します。SQLのテスト時刻注入は現行セッションテストと同様のconstructor引数に限定し、HTTPの入力へ追加しません。
4. 同じ要求の並行成功1件、別要求での並行5回目制限、KDF後の資格情報変更／消失・要求消費、保存途中失敗のrollback、commit後応答消失の再送禁止、掃除と利用更新の競合を既存テストと追加ケースで確認します。
5. Domainのテストは純粋な関数・モデルへ直接入力し、DB・HTTP・暗号モジュールをimportしません。テスト実行基盤がworkerdでもDBなし検証であることは区別します。新しいテスト基盤や依存は導入しません。
6. 対応するbackend規約・レビュー観点と既存設計・詳細契約の参照を実装に合わせます。[開発手順][development]の固定依存・全品質検査を実行し、frontend・backend・operations全テストをPRへ記録します。

DomainのDBなし検証はdomain/admin-auth.test.ts、Applicationの手配はtests/domain-application.test.ts、Domainと実SQLの比較はtests/domain-d1-parity.test.tsを中心に検査します。並行実行・rollback・応答消失と外部契約は既存の境界テストでも確認します。

## 管理セッション確認のService分離

> 本人了承済みの設計です。

共通処理を`application/services/admin-session-service.ts`の`AdminSessionService`へ置き、公開メソッドを`check`とします。入力はService自身が所有する`{ token: string | undefined }`、結果は`authenticated / not-authenticated / expired / unavailable`の判別可能なUnionとします。Inbound Portの型をServiceへ持ち込みません。

`CheckAdminSessionUseCase`はHTTPの管理画面・状態APIから使う操作として残し、`execute`でServiceの結果を自身のInbound Portの結果へ明示変換します。`PrepareAdminLoginUseCase`、`ListGeneralUsersUseCase`、`GetGeneralUserUseCase`も同じServiceクラスの`check`を使い、別UseCaseを呼びません。DIがRepository・AuthTokensをServiceへ注入し、各UseCaseへ必要なServiceを注入します。共有インスタンスやグローバルな状態を要件にしません。

```mermaid
flowchart LR
    HTTP["管理HTML・状態APIのInbound Adapter"] --> PORT["CheckAdminSession Inbound Port"]
    PORT --> CHECK["CheckAdminSessionUseCase.execute"]
    LOGIN["PrepareAdminLoginUseCase.execute"] --> SERVICE["AdminSessionService.check"]
    LIST["ListGeneralUsersUseCase.execute"] --> SERVICE
    GET["GetGeneralUserUseCase.execute"] --> SERVICE
    CHECK --> SERVICE
    SERVICE --> TOKENS["AuthTokens Outbound Port"]
    SERVICE --> REPO["AdminSessionRepository.verifyAndTouch"]
    SERVICE --> DOMAIN["authorizeAdminSession"]
```

```mermaid
sequenceDiagram
    participant U as 操作ごとのUseCase
    participant S as AdminSessionService
    participant R as AdminSessionRepository
    participant D as Domain
    U->>S: check（セッショントークン）
    S->>S: AuthTokensで検証・ハッシュ化
    alt 入力なし・不正
        S-->>U: not-authenticated（保存処理なし）
    else ハッシュ生成成功
        S->>R: verifyAndTouch
        R-->>S: 成功証跡・状態・DB時刻、または拒否・障害
        S->>D: observedの場合だけauthorizeAdminSession
        D-->>S: active / missing / expired / unavailable
        S-->>U: 既存と同じ分類
    end
    U->>U: 操作固有の処理と境界結果への変換
```

既存のDomain・保存Adapter・SQL・期限・利用時刻更新は変更しません。認証確認が成功した要求だけを許可し、確認不能を未認証や成功へ置き換えません。ログイン準備は認証済みならredirect、確認不能なら発行せず拒否、未認証・期限切れなら既存の認証前要求作成へ進みます。

検証は既存のsession・domain-application・login-page・general-user-list・general-user-edit等のテストをService注入へ接続し直し、実HTTPとD1を通すテストも維持します。Serviceの結果4分類と公開UseCaseの変換、拒否時にログイン要求・一覧・対象取得が進まないこと、最終利用時刻・絶対期限の効果を確認します。リポジトリ所定の全品質検査と、DI・Adapterを含む呼び出し関係の再調査を行います。UI・API/CLI契約・DBスキーマ・配備は変更しません。

<!-- links -->
[spec]: ../specs/admin-login.md
[contract]: ../detail-specs/admin-auth.md
[architecture]: ./admin-auth.md
[development]: ../development.md
<!-- /links -->
