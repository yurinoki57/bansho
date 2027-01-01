# Cloudflareデプロイの構成と運用設計

本書はデプロイの構成と運用上の判断を定義します。既存の[管理認証設計][auth]と共通管理仕様を引き継ぎ、独立した検証環境1組だけを扱います。合意前に資源作成・公開・DB変更は実行しません。

## 採用する構成

Worker 1個、D1 1個、workers.devの固定Origin 1個を使います。環境名はverificationとし、ローカル開発・テストのD1とは分離します。名前・ID・URL・Accessの許可対象は非公開の設定で管理します。

```mermaid
flowchart LR
    Owner[運用者の管理端末] -->|用途別の資格情報| Tools[固定版Wrangler・既存の作成CLI]
    Tools -->|deploy用途：コードと設定| Worker[検証Worker：画面・API・静的資産]
    Tools -->|deploy用途：作成とmigration| DB[(検証D1)]
    Tools -->|bootstrap用途：初回アカウント| DB
    Browser[運用者のブラウザー] -->|管理経路| Access[Cloudflare Access]
    Public[一般ユーザー・RP] -->|一般認証・OIDC・共通資産| Worker
    TF[任意のTerraform] -->|アプリ・本人限定ポリシー| Access
    TF -->|専用state| State[(ローカルまたは非公開R2等)]
    Access -->|許可された要求だけ| Worker
    Worker -->|DB Binding| DB
    Cron[定期処理] --> Worker
    Repo[製品リポジトリ：設定の型と操作仕様] -.-> Tools
    Private[非公開の設定・適用記録] -.-> Tools
```

Accessは管理入口の利用者を本人へ限定する追加の保護です。番所の管理ユーザー認証・権限判定を置き換えず、Accessのメールや任意のリクエストヘッダーから番所の管理セッションを作りません。管理画面・管理APIと無効なpreviewを保護し、アカウント全体のAccessポリシーを変更しません。[Workerの保護設定][access]を用います。Zero Trustの利用開始・本人の認証方法は本人の管理操作とし、既存deploy tokenの権限を広げません。利用条件や無料枠を実設定前に本人が確認します。

### 公開範囲の選択

| 案 | 利点 | 負担・制約 | 提案 |
| --- | --- | --- | --- |
| 管理経路のAccess＋番所の管理認証 | 管理経路を本人に限定し、一般API追加時のAccess変更を省ける | 一般認証のKDFやDBは外部からも要求を受ける。管理機能の追加時は保護範囲を確認する | 検証環境に採用 |
| 番所の管理認証だけでインターネットへ公開 | 入口認証の追加設定が不要 | 不特定多数がKDF・DB・要求発行を消費できる。現在のID単位制限は全体の濫用を防がない | 初回の検証では採用しない |
| 許可した時間だけ公開 | 常時公開を避けられる | 公開中の利用者を制限せず、再開・停止の操作も増える | 保護の代替にしない |

初回デプロイはworkers.dev・preview/version URLを無効のまま行います。本人が管理経路のAccess保護と許可対象を設定・確認してからworkers.devを有効にします。Access未認証の管理要求がWorkerへ届かないことを確認してから検証します。Accessの確認ができなければ入口を閉じたままにします。

## 設定と資源の所有

| 対象 | 管理場所・更新方法 |
| --- | --- |
| アカウント、MFA、請求、アカウントsubdomain、Zero Trust利用開始 | 運用者の手動管理。共通管理仕様と非公開の運用記録 |
| 本WorkerのAccessポリシー | Dashboardまたは任意のTerraformで管理。対象・状態をデプロイ前後に照合 |
| D1作成・migration | Banshoの操作入口から固定Wrangler。作成結果を非公開の設定へ反映し、更新で再作成しない |
| Worker設定・Binding・PUBLIC_ORIGIN・静的資産・cron・公開フラグ | Banshoの検証済み設定生成と固定Wrangler |
| Worker版・デプロイ・切り戻し | Banshoの固定Wrangler。実行結果は非公開の運用記録 |
| 初回管理ユーザー | 既存remote CLI。bootstrap資格情報。パスワードは本人の対話入力 |

Terraformの対象はこのWorker専用のAccessアプリと再利用可能な本人限定ポリシーだけです。採用時は両者を専用stateで管理し、Dashboardとの二重編集を避けます。R2を選ぶ場合、保存先バケットはこの構成の外で用意します。Wranglerとは責務を分け、同一属性を複数ツールで宣言しません。ローカルのwrangler.jsoncはremote Bindingを無効のまま維持します。デプロイ設定は非公開の入力ファイルと製品テンプレートから生成し、実値を含むファイルをGitへ追加しません。

## 操作と信頼境界

```mermaid
sequenceDiagram
    actor O as 運用者
    participant C as 対象確認・品質検査
    participant D as 固定Wrangler
    participant W as 検証Worker
    participant DB as 検証D1
    O->>C: 非公開の設定・実施対象と操作の了承
    C->>C: 対象照合・固定依存の検査とbuild
    C->>D: deploy資格情報を実行プロセスへ供給
    D->>DB: 作成／pending migration適用
    O->>DB: bootstrap CLIで初回ユーザー作成
    D->>W: 入口無効で初回デプロイ
    O->>W: Access設定・許可対象を確認
    D->>W: 許可したworkers.devだけ有効化
    O->>W: 入口保護・管理認証・拒否を確認
    Note over O,DB: 更新は同じDBを保持。結果不明なら照合してから次へ進む
```

build・依存導入・通常の品質検査にCloudflare tokenを供給しません。用途別の資格情報を環境変数でレビュー済みの固定コマンドだけに渡します。D1 REST用tokenをWorkerの変数・secret・フロントエンドへ渡しません。

```mermaid
stateDiagram-v2
    [*] --> Closed: 入口無効でデプロイ
    Closed --> Protected: Access設定・対象照合
    Protected --> Running: 明示した入口を有効化・拒否確認
    Running --> Maintenance: 保守版へ切替・書込み停止確認
    Maintenance --> Running: Worker版の切り戻し・主要導線確認
    Maintenance --> Restoring: 承認したDB復旧点と互換性を確認
    Restoring --> Invalidating: 復旧完了とアカウントを照合
    Invalidating --> Protected: 全認証状態削除・停止中の整合確認
    Maintenance --> Closed: 結果不明・再開条件未達
    Restoring --> Closed: 失敗または結果不明
```

Workerの版の復帰とD1の時点復旧は別操作です。[切り戻し][rollback]はDBを戻しません。古いschema・Binding・資産・公開設定へ戻る影響を含め確認します。DB復旧では入口だけを閉じても定期処理や既存要求が書き込めるため、[詳細仕様][contract]の停止・排出確認を必要とします。

## 測定と利用枠の判断

現在のKDFパラメーターを維持します。[Workersの制限][limits]はFreeのCPU時間10ms、メモリー128MBを示しますが、仕様上限と今回の処理の実測を区別します。単発の応答成功だけで適合とせず、通常・連続・並行で確認します。失敗時は同じプランのまま結果を記録し、Paidへの変更または構成再検討を本人へ提示します。

要求全体はデプロイWorkerで測定します。KDF単体は同じWorkerへ一時的な測定専用成果物をデプロイして測り、DB・静的資産・cronを接続せず、架空の固定入力だけを使います。別Workerや恒久的な診断APIを作りません。Access保護・結果の確認後、検査済み通常版とBinding・cronを戻し、測定経路が消えて管理認証が動くことまで確認します。この一時切替も実施前の操作了承に含めます。

CPU・メモリーは[Workersのメトリクス][metrics]、壁時計はWorker側とクライアント側を区別して観測します。メモリー指標はisolateの共有使用量であり、KDFだけの厳密なピークと呼びません。サンプリング・集計単位・warm/coldの未制御を明記し、指標が得られなければ判定不能とします。詳細な測定数・停止条件は[詳細仕様][contract]を参照します。

## 検証と実適用の境界

製品仕様は[デプロイ仕様][spec]、操作仕様は[詳細仕様][contract]を参照してください。実装では対象不一致の拒否、ローカルへの誤適用防止、設定生成、停止中にDBへ触れないこと、復旧後の無効化を自動検証し、双方の全テストと必要な品質検査を行います。

設計合意と、実アカウントへの作成・書込み・公開・復旧の許可は区別します。実適用前に具体的な対象・操作・架空データ・無料枠内の測定上限・復旧点を提示し、了承範囲だけ実行します。初回管理者のパスワードは本人が非表示で入力します。実値・適用結果はリポジトリ外の非公開の運用記録に残します。

## 出典

外部仕様は2026-11-30に確認しました。固定Wranglerの実コマンドとデプロイ先での利用可否は実装・適用時にも照合します。

<!-- links -->
[auth]: admin-auth.md
[spec]: ../specs/cloudflare-deployment.md
[contract]: ../detail-specs/cloudflare-deployment.md
[access]: https://developers.cloudflare.com/workers/configuration/cloudflare-access/
[rollback]: https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/
[metrics]: https://developers.cloudflare.com/workers/observability/metrics-and-analytics/
[limits]: https://developers.cloudflare.com/workers/platform/limits/
<!-- /links -->
