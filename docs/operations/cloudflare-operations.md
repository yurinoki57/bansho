# Cloudflare検証環境の操作

本書は[デプロイ仕様][spec]と[操作仕様][contract]に従う実行手順です。実環境への適用は具体的な対象と操作について本人の了承を得てから実施します。実値・適用結果は非公開の運用記録へ記録し、製品リポジトリやPRへ転記しません。

## 準備と非公開の設定

固定Node・依存で `npm ci`、`npm run typegen`、品質検査・build・双方の全テストを実行します。Cloudflare資格情報はこの段階へ供給しません。以下の例は架空値であり、実際のファイルはGit外に置いて所有者だけが読み書きできる0600にします。保管ディレクトリも0700にします。

```json
{
  "environment": "verification",
  "accountId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "accountSubdomain": "example-account",
  "workerName": "example-worker",
  "databaseName": "example-db",
  "databaseId": null,
  "publicOrigin": "https://example-worker.example-account.workers.dev",
  "entryEnabled": false,
  "mode": "maintenance"
}
```

初回はdatabaseIdをnullとします。Worker名・subdomain・Originの完全一致、用途別資格情報のaccountとの一致を検証し、省略や不一致は拒否します。実Workerの公開・停止状態は非公開の設定だけで証明せず、適用前に現物と照合します。

秘密管理ツール等から、デプロイ用のアカウントIDを `CLOUDFLARE_ACCOUNT_ID`、APIトークンを `CLOUDFLARE_API_TOKEN` として、以下の確認済みコマンドの実行時だけ環境変数に設定します。デプロイ用と初回管理者作成用（bootstrap）の権限を分けます。トークンを引数やログに残さず、依存導入・ビルド・未確認のスクリプトには渡しません。

## D1作成と選択

変更前の読み取り確認は `plan-create --config PATH` で行います。同じ設定で直前にも不存在を照合するため、計画確認後に状態が変われば作成を拒否します。

```sh
node /path/to/bansho/scripts/cloudflare-d1.mjs create --config /private/path/initial.json --output /private/path/verification.json
```

同名DBが存在しないことを確認して1回だけ作成します。固定Wranglerに構成ファイルの書換えをさせず、作成後に一覧から名前・IDを照合し、DB ID入りの設定を別の0600ファイルへ保存します。入力ファイルと既存出力は上書きしません。

変更前に出力先を排他的に確保するため、失敗時には未確認のreceiptが残る場合があります。これは有効なデプロイ設定ではありません。作成の応答消失・結果不明・出力失敗では、別名作成や無条件の再実行を行いません。運用者がデプロイ用の環境変数を設定して固定Wranglerの `d1 list --json` と `d1 info NAME --json` を実行し、同名DBの件数と詳細を複数回確認します。DBが存在すればIDを非公開の設定へ明示し、次のinspectで照合します。不存在が確定した場合だけ再作成を判断します。

既存DBを選ぶ場合も名前だけで自動採用せず、承認したIDを非公開の設定へ明示します。

## 照合と初期migration

```sh
node /path/to/bansho/scripts/cloudflare-d1.mjs inspect --config /private/path/verification.json
node /path/to/bansho/scripts/cloudflare-d1.mjs migrate --config /private/path/verification.json
```

inspectは一覧・詳細とSELECTだけを使い、migration台帳を作りません。DB名とIDの一意な一致、対応するD1、適用済みmigrationと実schemaの整合を確認します。未知のmigration・表・index・制約違いでは停止します。対応migration集合と適用順はscripts/cloudflare/d1.mjsで固定し、実schemaと台帳を照合します。

migrateは入口無効・保守状態の設定を必須とし、未適用がある場合だけ固定Wranglerの `d1 migrations list DB --remote` と `d1 migrations apply DB --remote` を実行します。localやpreviewへ切り替えません。適用後も台帳とschemaを検証します。初期化中に既存管理ユーザーがあれば変更を止めます。これは初期化用の入口であり、アカウント作成後のschema更新には実Workerと全書込み元の停止・保全・互換性を別途確認します。

失敗時は一部のmigrationだけが確定している場合もあるため、inspectで実状態を確認します。結果不明を全体rollbackや成功と表現せず、無条件で再適用しません。

## 連携アプリのD1切り替え

1. 旧構成のデプロイ記録から現在の登録、署名鍵、全RPのmanifestと照合用秘密を非公開の領域に確保します。旧方式で入口を閉じた保守版をデプロイし、書き込み停止と退避を確認します。下記の既存DB更新手順で0022まで適用します。
2. 閉鎖保守設定と稼働版を指定し、`npm run cloudflare:worker -- plan-apps` に `--config`、`--expect-version`、`--writers-stopped`、新しい非公開ファイルのパス（`--output`）、従来の `--oidc-config`、`--signing-keys`、`--rp-manifest`、`--previous-oidc-config`、`--previous-signing-keys` を渡します。現行版でログアウト有効なら `--enable-logout` も指定します。移行時は現在と比較元に同一の稼働設定を使い、登録変更を混ぜません。
3. 件数と対象・権限の対応を確認し、同じ停止版・入力で操作名を `initialize-apps`、出力を別の新規ファイルに変えて一度だけ実行します。投入した設定と再読込結果が一致するまで再開しません。通信断では再送せず、初期化行と操作履歴を確認します。
4. 切り替え後の `deploy` では従来の登録・manifest・比較元の指定を外し、`--managed-apps --signing-keys <秘密鍵ファイル>` と従来のログアウト有効化指定を使います。先に閉鎖保守版で照合し、通常の入口再開手順で2件の連携と権限を確認します。登録を全件削除しても初期化行は残ります。登録や操作履歴があるDBには旧形式のデプロイを拒否します。
5. 切り替え後は旧設定の再投入や旧Workerへの切り戻しをしません。復旧時は最新の登録・廃止履歴・権限を照合できるまで入口を停止します。D1の退避にはSecretのハッシュが含まれるため非公開の領域で取り扱います。

## メール配信

0023は既存行を変更せず確認済み・確認待ち・送信履歴の表を追加します。0022適用済みの管理登録を維持して閉鎖保守版へ移り、次節の更新後に通常デプロイします。

配信を有効にする場合は、Resendで送信ドメインを確認して送信専用キーを用意します。Git外の所有者専用JSONを別に作成し、Worker CLIの --managed-apps と併せて --email-config に絶対パスを渡します。公開設定には入れません。初回有効化の前のinspectでは指定せず、有効化するdeploy以降のinspect・render-config・deployには必ず指定します。有効化済みの指定漏れはBinding照合で停止します。未設定の新規環境では送信できません。

0024は再設定手続きと送信制限の表を追加します。0023から次節の手順で更新し、同じメール設定と管理登録を維持します。

## 既存アカウントを保持する更新migration

初期化用migrateの既存アカウント拒否は維持します。既存DBの更新は専用のcloudflare-upgrade.mjsで分けます。先に既存WorkerをentryEnabled=false・maintenance・cronなしへ更新します。この閉鎖保守版だけは、完全適用前の既知schemaにもデプロイでき、DBへ触れず入口を閉じます。未知schemaの照合は省略しません。

全書込み元・進行中のHTTP/定期処理の終了を確認してから、停止版を明示して基準を準備します。--writers-stoppedはその確認であり、入口フラグだけから推測しません。

```sh
node scripts/cloudflare-upgrade.mjs prepare --config /private/closed.json --expect-version STOPPED_VERSION --output /private/upgrade-baseline.json --writers-stopped
node scripts/cloudflare-upgrade.mjs apply --config /private/closed.json --baseline /private/upgrade-baseline.json --output /private/upgrade-result.json --writers-stopped
```

閉鎖保守版の実際の機能に合わせ、OIDC有効なら `--expect-oidc`、一般ログアウトも有効ならさらに `--expect-logout` をprepareとapplyの両方に付けます。旧基準ファイルは再作成します。

prepareは停止版・対象DB/アカウント・適用済み数・migration内容のdigest・アカウント識別項目のfingerprintとTime Travel bookmarkを取得します。password_recordは取得しません。applyは資格情報のない全品質検査後、15分以内の同じ基準・停止版・schema・アカウントを照合して一度だけ更新します。更新後も全schemaと台帳・識別項目・停止版を確認し、入口を自動再開しません。

部分適用や応答消失では、停止を維持してinspectと非公開のデプロイ記録（receipt）を照合します。自動再送・逆migration・Time Travel restoreを行いません。bookmark取得だけで復旧済みとは扱いません。schemaを戻す必要がある場合は[DB復旧手順][recovery]を別操作として適用します。

## OIDCを有効にするデプロイ

登録形式version 2ではrender-config、inspect、deployで `--oidc-config`、`--signing-keys`、`--rp-manifest`、デプロイ記録に対応する `--previous-oidc-config`、`--previous-signing-keys` を指定します。一般ログアウトを使うときだけ `--enable-logout` も指定します。すべてGit外の0600ファイルを絶対パスで渡します。単一旧形式で一般ログアウトも比較も行わない検証環境は設定と鍵の2ファイルで利用できます。[登録移行と復旧][rp-registration-migration]も参照してください。

cloudflare-worker.mjsのrender-config/inspect/deployへ、--oidc-config /private/client.jsonと--signing-keys /private/keys.jsonを組で渡します。client.jsonはOIDC_CONFIG、keys.jsonはOIDC_SIGNING_KEYSに対応するJSONです。どちらもGit外0600通常ファイルとし、OP本体と同じ登録・鍵の検証を通します。

登録JSONと秘密鍵はWranglerの通常varsへ展開せず、一時0600 JSONを--secrets-fileへ渡して同じ版へアップロードします。JSONなのでdotenvの環境変数展開を使いません。従来の検証用RPではOIDC_ENABLED=trueだけを固定varへ置き、デプロイ後は2個のsecret_textと有効化を照合します。一時秘密ファイルは成功/失敗とも削除します。既にOIDCを持つWorkerを、OIDCオプションなしで黙って上書きしません。最初の有効化だけは照合済みの従来Bindingから移行できます。

管理経路のAccessを維持し、一般認証・OIDC・共通資産にAccessの資格情報を要求しないことを確認します。管理API tokenをRPや中継へ渡しません。失敗時の閉鎖も同じOIDC構成で行い、デプロイの再送や秘密の復号取得を行いません。

### 旧CLIからの切り替え

各RPの照合用設定を `settingsFile`、専用秘密を `secretFile` で指定します。最初のRPを含め全件が必要です。照合元を確認できなければ中止します。一般ログアウトを有効にする場合、DB移行には `--expect-oidc --expect-logout`、Worker側には `--enable-logout` を指定します。

`--rp-manifest /private/rps.json` の例です。キーは登録したclientIdと一致させます。照合用ファイル、秘密、マニフェストはGit外の0600ファイルとし、値をログに出しません。

```json
{
  "alpha": {"settingsFile":"/private/a.json","secretFile":"/private/a.key"},
  "bravo": {"settingsFile":"/private/b.json","secretFile":"/private/b.key"},
  "charlie": {"settingsFile":"/private/c.json","secretFile":"/private/c.key"}
}
```

デプロイ記録に対応する設定・鍵を比較元として保存し、render-configで全件照合してからinspectします。継続・期限の変更は対象だけに allowPolicyChange、戻り先の変更は allowCallbackChange を一時的に指定し、反映確認後に外します。0021は閉鎖保守中に上記の手順で適用します。初期状態は空で、共有ログインを一括削除しません。復旧時は入口を閉じて稼働版とDB台帳を確認し、旧設定への変更も同じ比較で照合します。追加RPの削除を伴う復旧や失効済み資格の復活が懸念される場合は停止を維持します。自動でDBを巻き戻しません。

### ファイル登録の例（既存のアプリAにアプリBを追加）

1. デプロイ版と対応する既存のアプリAの登録・署名鍵・RP設定・Worker版・入口の復旧用控えを確保します。アプリAの参照と匿名拒否を確認し、アプリBは外部から閉じたままにします。既存の登録を全項目維持し、version 2のclientsへアプリBを追加します。新しい表示名、ID、Audience、秘密を共用しません。
2. 全登録について独立した照合用JSONと専用秘密を用意し、マニフェストに列挙します。秘密は乱数32バイトをパディングなしbase64urlで表した43文字、改行なし。登録のclientSecretHashはこの文字列のSHA-256の小文字16進表記です。値・ハッシュを出力せず、照合用ファイルをWorkerに渡しません。

```json
{
  "issuer": "https://op.example.invalid",
  "clientId": "rp-b",
  "resourceAudience": "rp-b-api",
  "resourceOrigin": "https://rp-b.example.invalid",
  "redirectUri": "https://rp-b.example.invalid/oauth2/callback",
  "postLogoutRedirectUri": "https://rp-b.example.invalid/bansho/logout/callback",
  "logoutEnabled": true
}
```

3. render-configで事前検査し、inspectで現行版と入口を確認します。登録順は任意です。既存登録や鍵の差、重複、秘密や戻り先の不一致、控え不足、版の変化があれば中止します。アプリBの両公開パス・TLS・直通禁止・匿名拒否・自動照会対応も確認します。
4. 実環境の了承後に限り、確認した版を指定してdeployし、inspectとアプリAの動作を再確認します。アプリBの閉じた入口でpassive応答と失効時の停止を確認してから公開し、同じブラウザーでSSO・Cookie分離・親失効後の再入力を確認します。
5. 異常や結果不明時はアプリBの入口を閉じ、接続中の購読を切断してRPを停止します。直通・匿名配信がないこと、アプリAの本人参照と匿名拒否、番所の稼働版を再確認します。アプリAが正常なら二件の登録と鍵は維持します。通常の復旧で登録を削除したり、全体を旧版へ戻したりしません。アプリAも異常なら保護を維持して受付を止め、非公開の記録と控えを照合し、再送せず復旧操作の承認を得ます。

## 初回管理ユーザーの作成

deploy用途でschemaを照合し、既存CLIへ渡す保護設定を生成します。

```sh
node /path/to/bansho/scripts/cloudflare-d1.mjs bootstrap-config --config /private/path/verification.json --output /private/path/bootstrap.json
```

生成設定にはenvironment・accountId・databaseId・apiTokenEnvだけを置き、apiTokenEnvはCLOUDFLARE_API_TOKENに固定します。token自体をファイルへ保存しません。次はbootstrap用のトークンを同じ環境変数に設定し、固定依存のtsxで既存CLIを起動します。

```sh
node /path/to/bansho/node_modules/tsx/dist/cli.mjs /path/to/bansho/backend/src/adapter/inbound/cli/admin-create.ts --remote --config /private/path/bootstrap.json
```

本人が接続先を確認し、ID・パスワードと確認を非表示の対話で入力します。パスワードをAgentのチャット、引数、環境変数、ファイルへ渡しません。実token・実パスワードでの作成を自動テストへ組み込みません。

成功0、既存管理ユーザーあり3、入力不正/キャンセル2、保存失敗/確認不能1という既存の終了コードを確認します。singletonにより既存アカウントを上書きしません。既存のAdapterは同じ実行中のoperation IDで保存結果を照合しますが、CLI終了後の再実行では別operation IDになるため、結果不明なら先にDBのアカウント件数と稼働状態を確認します。生パスワードやpassword_recordを照合用ログへ出しません。

## Workerのデプロイと再デプロイ

D1初期化と初回管理者作成を確認した後、同じDB IDを保持する設定を使います。初回はentryEnabled=false・mode=maintenanceでデプロイします。以下もデプロイ用の環境変数を設定して実行します。inspectは読み取りだけで、結果は新しい非公開のファイルへ保存します。

```sh
node /path/to/bansho/scripts/cloudflare-worker.mjs inspect --config /private/path/verification.json --output /private/path/worker-before.json
node /path/to/bansho/scripts/cloudflare-worker.mjs deploy --config /private/path/verification.json --expect-version none --output /private/path/worker-created.json
```

初回のnoneは「未デプロイ」を明示する値です。既存Workerがあれば拒否します。デプロイにはcommit済みでcleanな作業ツリーが必要です。固定lockfileからnpm ci --ignore-scriptsを実行し、型生成・整形・文書・lint・型検査・build・全テストを通してからデプロイします。これらの子プロセスにCloudflare資格情報や無関係な環境変数を渡しません。検査中にツリーやGit版が変わった場合もデプロイしません。

DB名・ID・schemaを確認してから、固定Wranglerで同じWorkerへデプロイします。通常状態では管理ユーザーが1件存在することも確認します。初回はworkers.dev無効・preview URL無効・cronなしとし、HTTP・定期処理の保守ガードも有効にします。保守ガードは未設定や未知の値でもHTTPを503・no-storeとし、DBと静的資産に触れません。

初回デプロイ後、Dashboardまたは[任意のTerraform定義][access-terraform]で、対象Workerの /admin と /api/admin および各配下、previewを本人だけに許可します。preview URL自体は無効に保ちます。Zero Trustの利用開始や本人の認証方法の選択が必要なら、本人の操作で完了します。既存deploy tokenへAccess権限を追加しません。追加のroute・custom domain・Service BindingがないこともDashboardで照合します。

入口保護・許可対象と初回管理者を確認した後、非公開の設定の新しい版でentryEnabled=true・mode=normalにします。稼働版は直前のinspect結果のversionIdを明示し、同時に複数のデプロイ・Dashboard編集を行いません。

```sh
node /path/to/bansho/scripts/cloudflare-worker.mjs deploy --config /private/path/verification-open.json --expect-version VERSION_ID --access-confirmed --output /private/path/worker-opened.json
```

--access-confirmedは本人が保護と許可対象を確認したことの明示であり、Access設定を自動作成するオプションではありません。デプロイ後は単一の稼働版、Git版を含むデプロイメッセージ、Origin・Binding・互換設定・公開フラグ・cronと永続ログ/Logpush/外部Tailの無効状態をAPIで照合し、Access未認証の管理要求がAccessログインへ案内されることを確認します。管理API tokenをアプリURLへ送信しません。本人だけを許可するポリシーの確認を、単なるリダイレクト確認で代用しません。

公開デプロイの実行・結果照合・入口確認に失敗した場合は、同じ成果物を入口無効・保守状態でデプロイして閉じ、閉鎖の実設定を確認します。これは成功を偽る再試行ではなく、未確認の入口を残さないための閉鎖です。閉鎖も確認できない場合は運用者が直ちに公開設定を確認します。最初のデプロイを無条件で再送せず、inspectで稼働版と入口を照合します。

出力先は上書きしません。確認前にreceiptを確保するため、失敗時のunconfirmedはデプロイ成功を示しません。成功後の非公開の記録と、本人のブラウザーによるHTTPS・管理ログイン・拒否・再アクセスの確認を組み合わせます。再デプロイも同じ手順で同じDBを使い、アカウントの作り直しを行いません。

## Workerの切り戻し

現在版・正常版・schema互換性・公開停止を確認してから、[Worker切り戻し手順][rollback]に従います。コード版の復帰と、入口/cronの再開を分け、DB復旧を一緒に行いません。

## D1の保全・復旧

[DB復旧手順][recovery]で対象とbookmark、全書込み停止、復旧後の全認証状態の無効化、アカウント保持と再開を確認します。Workerの切り戻しと同じ操作にはしません。

## デプロイ先の結合確認と測定

[デプロイ先の検証手順][verification]で、正常・拒否・確認不能と再デプロイ後の保持、KDF専用版と通常ログイン全体の少数測定、利用枠の判断と通常版への復帰を確認します。

## 検証結果の扱い

自動テストは架空の応答で、接続先不一致・schema不整合・未知migration・資格情報の混入・応答消失・二重送信禁止を検証します。Workerdの全テストは既存の作成・認証・D1原子性を検証します。これらを実Cloudflareへの作成・migration・作成済みアカウントの確認に読み替えません。実適用の対象版・操作・結果と未実施事項は非公開の運用記録から参照します。

<!-- links -->
[rp-registration-migration]: rp-registration-migration.md
[spec]: ../specs/cloudflare-deployment.md
[contract]: ../detail-specs/cloudflare-deployment.md
[rollback]: cloudflare-rollback.md
[recovery]: cloudflare-recovery.md
[verification]: ../verification/cloudflare-verification.md
[access-terraform]: ../../infrastructure/cloudflare/README.md
<!-- /links -->
