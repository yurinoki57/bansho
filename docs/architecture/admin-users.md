# 一般ユーザー管理の構成と確定境界

> 本人了承済みの設計です。対象機能ごとに実装するための基準であり、実装完了を意味しません。

[利用者向け仕様][spec]、[API・保存契約][contract]、[既存の管理認証Domain設計][auth-domain]を接続します。既存のTypeScript・Hono・React・D1・KDFを維持し、依存は追加しません。現在の管理ログインから一覧・追加・編集・削除へ範囲を広げる設計です。

## 目的と選択理由

- 一覧・対象確認は取得専用Queries、アカウントの作成・変更・削除はDomainと保存Portへ分けます。取得DTOをそのままDomainモデルやHTTP DTOとして使い回しません。
- ログイン用IDと内部UUIDを分離し、一般ユーザーは管理ユーザーとは別モデル・別表にします。同じLoginId・InputPasswordの値規則と暗号Adapterは再利用しても、同じ認証主体にはしません。
- 編集・削除には取得時の版を必須にして、古いフォームから最新状態を上書きしない構成にします。
- 更新用CSRFはフォームごとの独立トークンを管理セッションへ結び付け、複数タブを両立させます。成功時だけ原子的に消費し、同じトークンの成功を1回に制限します。
- 結果不明時は自動再送せず、本人が現在状態を確認して再操作します。操作receipt・同一要求の自動回復を追加せず、その分、現在状態だけでは直前操作の成功を証明できない限界を明記します。

## 責務と依存

一般ユーザー管理のUseCaseは`use_cases/general-users/`、管理セッションの更新要求を保護する`PrepareAdminActionUseCase`は`use_cases/admin-auth/`へ配置します。ファイルごとの配置と図は[UseCaseの配置設計][use-case-layout]を参照します。

| 領域 | 責務 |
| --- | --- |
| Domain | GeneralUserと不変ID・DisplayName・版、ID一意性の候補判断、AdminActionTokenの対応・期限、管理更新の候補判断 |
| Application | 管理状態・対象の取得、Domainの生成と判断、KDF、保存UoWの手配、境界ごとの入出力変換 |
| Inbound Port / HTTP Adapter | 管理用経路、Origin・Cookie・ヘッダー・本文の形式検証、結果のstatus/JSON変換 |
| Outbound Port / D1 Adapter | Queriesと保存・確定の契約、SQL行の検証・変換、DB時刻、最新状態での再検証と原子的な変更 |
| Frontend | 一覧・フォームの接続、状態と非同期制御、表示、API境界を分離。古い応答の排除・二重送信抑止・秘密値の消去 |

暗号・乱数・保存PortはApplicationが所有し、Domainへ値・照合結果・時刻を渡します。DomainへHTTP・SQL・D1・Zod・暗号ライブラリを持ち込みません。新しいモデル・UseCase・重要なポリシーには現行規約どおり役割・制約の短い日本語JSDocを付けます。

```mermaid
flowchart LR
    UI["管理一覧・追加・編集・削除"] --> HTTP["HTTP Adapter：管理認証・送信元・形式"]
    HTTP --> APP["Application：取得・Domain・KDF・確定手配"]
    APP --> DOMAIN["Domain：一般ユーザー・値・更新規則"]
    APP --> PORT["ApplicationのQueries / 保存UoW / crypto Port"]
    D1["D1 Adapter：最新状態で原子的に再検証"] -.->|実装| PORT
    CRYPTO["crypto Adapter：既存KDF・乱数・ハッシュ"] -.->|実装| PORT
    D1 --> DB["管理セッション・CSRF・一般ユーザーの保存先"]
```

表示コンポーネントはAPIや取得Hookへ直接依存せず、検証済み状態と操作を受け取ります。画面用Hookが要求中止・世代番号等で古い応答を排除し、対象変更・アンマウント・履歴復帰を扱います。bfcacheからの復帰では既存と同様に内容を隠して管理状態を再確認し、古い版・トークンをそのまま送信しません。

## モデルと保存上の関連

```mermaid
erDiagram
    ADMIN_ACCOUNT ||--o{ ADMIN_SESSION : owns
    ADMIN_SESSION ||--o{ ADMIN_ACTION_TOKEN : binds
    GENERAL_USER {
        string internalId PK
        string loginId UK
        string displayName
        string storedCredential
        integer version
        integer createdAt
    }
    ADMIN_ACTION_TOKEN {
        string tokenHash PK
        string adminSessionHash FK
        integer createdAt
        integer expiresAt
    }
```

一般ユーザーと管理セッションは所有関係ではありません。管理セッションは更新を許可する主体であり、一般ユーザーの認証状態には転用しません。更新判断の作業表はAdapterの技術データなので、Domainエンティティとしてモデル化しません。一般セッション表は今回追加しません。

GeneralUserは内部UUIDを維持したままLoginId・DisplayName・版を変更し、資格情報は編集で変えません。GeneralUserIdはAdminAccountIdと区別します。LoginIdとInputPassword、保存形式を知らないStoredCredentialは値の規則として再利用します。表示名の生成・正規化規則はDisplayNameが所有します。

## 取得と更新用トークンの発行

一覧と対象取得は既存の管理セッション検証・利用更新を通します。更新用トークン発行も管理状態と保存結果を確認し、セッションに結び付いた新しいトークンだけを返します。期限はDB時刻で作成から10分です。

期限切れや確認不能で管理内容を返さず、一般ユーザーの資格情報へフォールバックしません。新しいトークンを取得しても管理セッションの絶対期限を延長しません。複数トークンの発行は既存の未消費トークンを無効にしません。

## 追加・編集・削除の確定

```mermaid
sequenceDiagram
    participant U as 管理画面
    participant H as HTTP Adapter
    participant A as Application
    participant M as Domain
    participant K as crypto Adapter
    participant D as D1 Adapter
    U->>H: 対象取得・更新用トークン発行
    H->>A: 管理Cookieを検証して取得を手配
    A->>D: 対象の現在値・版とセッションに結び付くトークンを取得
    D-->>A: 検証済みの取得・発行結果
    A-->>H: 公開用データ
    H-->>U: 公開DTOと更新用の元トークン
    U->>H: 変更要求・期待版・X-CSRF-Token
    H->>H: Origin・形式を検証
    H->>A: 管理主体・入力・対象の指定
    A->>D: セッション・CSRF・対象の事前状態を読み取る
    A->>M: 入力・認証・要求・版の候補判断
    opt 追加
        A->>K: 初期パスワードを既存KDFでハッシュ化
        K-->>A: 保存済み資格情報または処理不能
    end
    A->>D: 確定UoW（固定batchを1回）
    D->>D: DB時刻で管理状態・CSRF・対象・版・一意性を再検証
    alt 許可と操作の成功
        D->>D: ユーザー変更・トークン消費・利用更新を同時確定
        D-->>A: 確認できた成功
        A-->>H: 確認できた成功
        H-->>U: 成功応答。画面は一覧を再取得
    else 拒否・競合
        D-->>A: 確認できた拒否の理由
        A-->>H: 拒否結果
        H-->>U: 未更新の理由を返す
    else 応答消失等で結果不明
        D-->>A: 確認不能
        A-->>H: 結果不明
        H-->>U: 自動再送せず現在状態の確認へ
    end
```

KDF処理不能や事前取得の確認不能では確定へ進みません。Domainの候補判断だけで成功を返しません。更新の事前認証は読み取りに留め、既存のverifyAndTouchをそのまま更新要求の認可処理として使いません。確定時に初めて、操作成功と同時に管理セッションの利用時刻を更新します。

| 条件の優先順 | Domainの候補判断 | DB確定側で守ること |
| --- | --- | --- |
| 管理主体の欠落・時刻逆行・期限切れ | 拒否または確認不能 | 管理アカウントの存在・セッション時刻を最新状態で再検証 |
| CSRFの対応不一致・期限切れ・消費済み | 更新不可 | セッションとの結び付き・未消費・期限を再検証 |
| 対象消失 | 変更・削除不可 | 不変UUIDで現在行を特定し、別のID再利用先に操作しない |
| 期待版との不一致 | 競合 | 最新の版に対する条件付き変更 |
| ID重複 | 追加・編集不可 | 一般ユーザー表の正規化IDだけで一意性を確認 |
| 条件成立 | 操作の候補 | 同じ判断行で変更・CSRF消費・利用更新を確定 |

送信元不正・入力形式不正はHTTP境界で拒否します。対象の有無・重複・版の結果は、管理認証と要求保護を満たした後だけ返します。保存時の同じ状態にDomain規則とSQLを適用し、結果だけでなく変更された行・版・トークン・利用時刻も比較テストで検証します。

## 操作と失敗の状態

```mermaid
stateDiagram-v2
    state "現在値・未消費トークンを取得" as Ready
    state "送信中" as Sending
    state "確定した成功" as Success
    state "入力修正・再確認" as Retry
    state "結果不明" as Unknown
    Ready --> Sending: 本人が送信
    Sending --> Success: 保存結果を確認
    Sending --> Retry: 入力不正・重複・競合・対象消失
    Sending --> Unknown: 送信後の通信断・応答確認不能
    Retry --> Ready: 入力修正または現在値・トークン再取得
    Unknown --> Ready: 現在状態を確認して画面を開き直す
    Success --> [*]: 一覧再取得・完了案内
```

結果不明から自動でSendingへ戻りません。AbortControllerは古い応答を表示へ反映しないために使い、サーバーの変更を取消した証明にはしません。入力保持・秘密値消去・フォーカスの詳細は[仕様][spec]に揃えます。

## 部分実装時の境界

更新要求保護では、実際に使うトークン発行・保存・検証と、後続の確定処理が使う契約を整えます。保護を試すための公開ダミー更新APIや、一般ユーザー操作を完了済みと見せる経路は追加しません。HTTP境界との結合は実ハンドラーとテスト用の依存で検証します。

一覧APIの段階では、必要な一般ユーザー表とQueriesを追加し、未使用の更新Repository・UseCaseは先行追加しません。一般ユーザーのDomainと更新用判断表は、最初にそれを利用する追加実装で導入します。編集・削除は共通の対象取得を再利用します。未実装操作の画面入口を省く中間状態はUI実装前に差分Mockで合意します。

## 検証条件

- Domain：ID・表示名・入力パスワード・版の生成、変更で不変UUID・資格情報を維持、CSRFの対応・期限、時刻逆行をDBなしで確認する。
- Application：取得→Domain→必要なKDF→確定、拒否時の保存抑止、confirmed相当以外を成功にしないことをFake Portで確認する。
- D1：新旧DBのmigration、独立したID一意性、同じ版の並行編集／削除、同じCSRFの並行成功1件、KDF後の管理状態変化、失敗途中のrollback、応答消失時の再送禁止を確認する。
- 画面：通常幅・狭幅、キーボード、入力保持・パスワード消去、古い応答と二重送信、認証切れ、保存結果と一覧再取得の分離を確認する。内部故障注入は自動テストへ分ける。
- 結合：架空アカウントの管理ログイン→空一覧→追加→ID・表示名編集→削除→空一覧、再起動後の保持と既存管理認証の回帰を確認する。
- 品質：現行の固定依存・型生成・format・文書参照・lint・型検査・build・全テストを各実装と統合時に実行する。ローカルと配備先の検証を区別し、実配備は今回の承認に含めない。

一般ユーザーのログイン維持・削除後拒否の実行確認は、その認証経路とセッションを実装するときに行います。現時点の一覧から消えたことだけで、未実装の一般認証の失効も確認済みとは扱いません。

## 一覧画面の取得境界

一覧のAPI境界は外部JSONを検証し、画面用Hookが取得・中止・再試行・古い応答の排除を所有します。表示部品は公開項目と操作だけを受け取ります。認証切れ・確認不能では一覧と管理ログイン中表示を出しません。

履歴復帰では保存済み画面を同期的に隠し、管理セッションの確認後に一覧を新規取得します。確認が速く中間表示がまとめられた場合も、確認世代を画面の再生成に使い、古い一覧をそのまま再利用しません。

## 追加画面の保存境界

一覧と追加の画面切替はUserManagementPage、一覧取得は既存の一覧Hook、追加の準備・入力・更新・期限・中止はuseUserCreateが所有します。API境界は更新用トークンと作成DTOを検証し、作成成功のID・表示名・versionが送信した入力と契約に一致する場合だけ、秘密を含まない結果を一覧へ渡します。追加入力と更新用トークンはメモリー内に限り、ページ離脱時は秘密を消去して要求を中止します。中止を保存の取消しとは扱いません。

保存成功では一覧の取得Hookを新しく開始し、取得結果と人数を表示します。保存完了案内と一覧の取得失敗を分け、再試行は一覧だけに限定します。結果不明では現在一覧への確認に進み、応答内容の一致を成功の証拠にしません。フォームは開き直しで新たなトークンを取得し、期限切れ・拒否・結果不明の更新を自動で送信しません。管理認証が満たせない間は入力・一覧・ログイン中表示を隠します。

## 編集画面の対象・版と入力の境界

UserManagementPageは選択した不変UUIDと一覧への復帰を接続します。useUserEditは対象取得、独立した更新トークン、入力、保存、15秒の通信期限、中止と古い応答排除を所有し、表示はUserEditFormへ渡します。edit-apiは対象UUID・公開DTO・保存後の版と入力の対応を実行時検証し、一致が確認できた成功だけを返します。追加と編集が使うトークン発行はaction-api、共通のID・表示名規則はcheckUserInputへ集約します。

競合・更新トークン拒否では未保存入力を残し、本人が現在値を取得して比較後にどちらの値を使うか選びます。比較中は保存せず、選択後の明示送信で現在版を使います。結果不明後の対象取得には更新トークンを発行せず、値が一致しても成功を断定しません。開き直すと現在値と新しい更新トークンを取得します。保存成功後は一覧だけを再取得し、認証切れ・確認不能では管理内容を隠します。履歴離脱・破棄で進行中の要求を中止し、世代番号で遅い結果を排除します。

## 削除画面の確認と確定の境界

UserManagementPageは一覧行の不変UUIDをUserDeletePageへ渡し、useUserDeleteが現在対象取得・更新用トークン発行・15秒の期限・送信中排他・要求中止と古い応答排除を所有します。UserDeleteConfirmは検証済みの対象と状態・操作を表示します。編集と削除の対象取得はtarget-apiを共用し、UUIDが要求先と一致する公開DTOだけを受け取ります。delete-apiは期待版と更新トークンを送信し、本文のない204だけを確認できた削除成功へ変換します。

競合・更新トークン拒否では現在対象と新しいトークンを取り直し、削除確認の明示操作を待ちます。結果不明後は対象を取得するだけで更新トークンを取得せず、対象の存在・不在から成功を断定しません。現在対象の取得失敗を再試行しても、読取りだけの確認を維持します。対象消失は成功ではなく一覧へ案内します。成功後は一覧と人数を再取得し、最後の1人では0人になります。一覧取得失敗の再試行は削除を再送しません。キャンセルは同じUUIDの元の削除入口へ戻り、行がなければ一覧見出しへフォーカスします。

## 管理更新の事前確認のService分離

> 本人了承済みの設計です。

`application/services/admin-action-service.ts`の`AdminActionService.check`へ、読取りだけの管理権限・CSRF事前確認を移します。Serviceは自身の`{ sessionToken: string | undefined, csrfToken: string | undefined }`入力と、`authorized`（sessionHash・actionHash付き）／`not-authenticated`／`expired`／`invalid-request`／`unavailable`の結果型を所有します。UseCaseは自身のInbound Portの結果へ明示変換します。

追加・編集・削除のUseCaseへDIからServiceを注入します。更新トークンの発行は引き続き`PrepareAdminActionUseCase`が担当します。`CheckAdminActionUseCase`とそのInbound Port、および本番未使用のHTTP補助関数`checkAdminAction`は削除します。`validAdminSource`・`adminSessionToken`・`adminAccessFailure`と本番の各更新HTTP Adapterは維持し、入力側がServiceを直接呼ぶ経路を作りません。

```mermaid
flowchart LR
    HTTP["更新HTTP Adapter：送信元・形式検証"] --> PORT["各操作のInbound Port"]
    PORT --> UC["追加・編集・削除UseCase.execute"]
    UC --> SERVICE["AdminActionService.check"]
    SERVICE --> REPO["AdminActionRepository.observe：読取りだけ"]
    SERVICE --> DOMAIN["AdminSession / AdminActionToken"]
    UC --> UOW["既存UnitOfWork.confirm：最新状態で再検証・原子的確定"]
```

```mermaid
sequenceDiagram
    participant H as 更新HTTP Adapter
    participant U as 追加・編集・削除UseCase
    participant S as AdminActionService
    participant R as AdminActionRepository
    participant W as 既存UnitOfWork
    H->>H: Origin・Cookie・ヘッダー・本文の検証
    H->>U: Inbound Port経由のexecute
    U->>S: check（sessionToken・csrfToken）
    S->>R: ハッシュ化後にobserve
    R-->>S: セッション・CSRF・DB時刻または拒否・障害
    S->>S: Domainで対応・期限・所有者を確認
    alt 事前確認で拒否
        S-->>U: 認証・期限・CSRF・確認不能の分類
        U-->>H: 拒否（KDF・更新なし）
    else 事前確認で許可
        S-->>U: authorized・2つのハッシュ
        U->>U: 入力・Domain・必要なKDF・対象版の確認
        U->>W: confirm
        W->>W: 最新状態で再検証し変更・消費・利用更新を原子的に確定
        W-->>U: 既存の確定結果
        U-->>H: 操作固有の結果
    end
```

Serviceは更新トークンを消費せず、セッション利用時刻も更新しません。事前確認の成功を保存時の許可と扱わず、既存のUnitOfWork・Domain・SQL・KDF順序・競合処理・結果不明の扱いを維持します。

既存のadmin-actionテストの判定・保存効果はServiceへ接続し直します。本番未使用のHTTP補助関数を使う結合テストは、実際の追加・編集・削除HTTP AdapterからUseCaseを通す経路へ移し、送信元不正時に内部処理が呼ばれないことを維持します。認証／CSRF拒否、KDF前の拒否、事前確認での読取り限定、保存時の状態変化・版競合・CSRF消費・rollbackを既存テストで確認します。所定の全品質検査と呼び出し関係の全件調査を実施します。新しい独立した自動規約検査・UI変更・配備は含めません。

<!-- links -->
[use-case-layout]: ./use-case-layout.md
[spec]: ../specs/admin-users.md
[contract]: ../detail-specs/admin-users.md
[auth-domain]: ./admin-auth-domain.md
<!-- /links -->
