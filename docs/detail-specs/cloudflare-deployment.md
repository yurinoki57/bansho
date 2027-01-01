# Cloudflareデプロイの詳細仕様

本書は[デプロイ仕様][spec]を実現するための操作仕様です。実環境変更を許可するものではありません。[構成・選択理由][architecture]と[管理認証仕様][auth]を併せて参照します。

## メール配信用の独立した非公開の入力ファイル

--email-config は管理登録方式でのみ受け付ける。4096バイト以内のUTF-8 JSONに EMAIL_FROM（送信元アドレス）、RESEND_API_KEY（送信専用キー）、EMAIL_CODE_KEY（独立した乱数32バイトを小文字16進数64桁で表現）の3つだけを文字列で置く。OIDCと同じ一時秘密ファイルに含め、3つとも secret_text として照合する。復旧時は未完了の確認手続きと照合鍵の対応を確認し、鍵を交換した場合は再申請を必要とする。

## 非公開の入力ファイルと対象確認

デプロイ入力は所有者だけが読み書きできる非公開のJSONとし、schemaを厳密に検証します。環境名verification、account ID、account subdomain、Worker名、DB名・ID、固定HTTPS Origin、入口状態、運用状態を保持します。API token、パスワード、メールアドレス、Access Cookie・service tokenは含めません。Accessの本人許可対象とポリシーの実値は非公開の運用記録で管理します。

- Originは`https://<worker-name>.<account-subdomain>.workers.dev`の完全一致とし、port・path・query・fragment・userinfo・任意ドメインを拒否する。
- 設定したaccountと環境変数で渡すaccountを照合する。APIでWorker・DBの一覧と詳細を確認し、別名・別ID・複数一致・予期しない既存資源では変更を止める。事前確認が書込み権限の実証ではないことを区別する。
- 初回DB作成は名前と「未作成」を確認してから1回実行する。応答不明なら同じ対象を直接照合し、別名での作成や無条件再送を行わない。確定したDB IDを非公開の設定へ登録して次へ進む。
- 実変更は操作名と明示した非公開の設定を必須にする。環境名省略・設定なし・localへのfallback・暗黙のaccount選択を禁止する。照合用の期待対象と認証先を同じ未検証入力だけから生成しない。
- 生成Wrangler設定は製品テンプレートの許可項目だけから構成し、任意のcommand・entrypoint・Binding・route・secretを非公開のJSONから注入させない。生成物はGit外へ0600で保存し、entrypoint・assets・migrationsはレビュー済みリポジトリの絶対パスへ解決する。

## 実行と設定の固定

ローカルは既存wrangler.jsoncを使い、remote Bindingを無効のまま維持します。デプロイ操作は非公開の設定から生成した専用設定を必ず指定します。WorkerのPUBLIC_ORIGINは固定値で、リクエストから作りません。 PASSWORD_HASH_PROFILEは生成設定でstandard-v1に固定し、非公開のJSONから軽量値や任意のKDF数値を注入させません。設定項目のない従来版は標準設定として扱いますが、軽量・未知のBindingを明示した版はデプロイ前に拒否します。DB Binding名はDB、静的資産はASSETS、全要求でWorkerを先に実行し、HTML別名やSPA fallbackを公開しません。

workers.dev入口は初回・停止時に無効、管理経路の本人限定Accessの確認後だけ有効にします。preview_urlsは常にfalseとし、独立したPreviewsやversion URLも作りません。[version URL][versions]は同じ資源へ到達しうるため、別環境とみなしません。routes・custom domain・Service Binding・自動デプロイは追加しません。

操作に応じてdeploy用またはbootstrap用の資格情報を選び、環境変数で信頼済みの子プロセスへ渡します。操作結果に含まれる実URL・識別子は非公開の記録に留め、tokenや復号内容は出力しません。build中にtokenを渡さず、無関係な環境変数の一括転送やshell評価を行いません。

## DB初期化と更新

固定版Wranglerのd1 create・migrations list/applyを使い、各回でaccount・DB ID・名前・remote指定を照合します。操作入口の固定migration一覧と適用台帳を確認し、既適用migrationを書き換えません。pendingなしは無変更、未知の適用済み版・schema不整合・結果不明では停止します。適用後に台帳・必要な表/制約とアカウント保持を確認します。

初回管理者は既存`admin:create --remote --config PATH`を使います。CLIの保護設定はenvironment・accountId・databaseId・apiTokenEnvで、apiTokenEnvをCLOUDFLARE_API_TOKENに固定します。deployではなくbootstrap資格情報を供給し、本人がIDと非表示のパスワード・確認を入力します。成功0、既存拒否3、入力不正/キャンセル2、保存失敗/不明1という既存仕様を維持します。既存アカウントを更新せず、結果不明ではoperation IDによる既存の結果照合を使います。

schemaの期待値は固定migration一覧を空のSQLiteメモリーDBへ適用して求め、ALTER後の表定義も照合します。実データのコピー・移行や、アカウントを持つDBへの更新許可とは分離します。

更新時は同じDB IDを維持し、アカウントの再作成やDBの入れ替えを行いません。schema変更を伴う版は旧版との互換性と保全・中止条件を先に確認します。

## Workerのデプロイ・停止・切り戻し

固定依存の導入、型生成、format・文書参照・lint・typecheck・build、frontend/backend双方の全テストを、tokenのない環境で実行します。成果物とGit commitを識別してから、固定Wranglerで指定環境へデプロイします。更新時は稼働版、候補版、設定・Binding・資産・cron・Accessの保護状態を記録し、デプロイ後も直接照合します。CLI成功だけで利用可能としません。

OPERATING_MODEはnormalとmaintenanceを受理し、欠落・未知の値も保守状態として扱います。保守状態ではすべてのHTTP要求をDBアクセス前に503・no-storeで拒否し、定期処理もDB操作前に終了します。通常のログイン画面を保守中に動かして成功を偽りません。追加の保守画面は作らず、既存の通信不能時の案内を変更しません。初期化前・復旧中はworkers.devも無効にします。

切り戻しは固定Wranglerのversions/deployments照会で候補を特定し、rollbackで明示した1版へ100%戻します。候補なし、DB非互換、資産不足、対象不明では中止します。Binding・cron・公開設定が版だけでは戻らない場合も現物を照合し、現在の承認済み設定を維持します。DBの逆migration・Time Travel・アカウント再作成を一緒に実行しません。切り戻し後は版・Origin・静的資産・入口保護・ログイン・拒否を確認します。

## D1の保全と復旧

[Time Travel][time-travel]は対応D1で常時有効とされ、Freeでは過去7日、Paidでは30日が保持範囲です。実DBの対応・利用枠・復旧可能bookmarkを確認し、存在未確認の保全を約束しません。長期保全・自動export基盤は追加しません。復旧前にschema互換性と復旧先アカウント情報の整合を確認し、復旧操作そのものを明示了承の対象とします。

1. 現在のWorker版・DB・復旧前bookmarkと、復旧対象bookmarkを非公開の記録へ残す。
2. HTTP入口を閉じて保守状態にし、cronを停止する。停止版の反映を確認し、旧版で実行中のHTTP・scheduled、CLI・その他の書込み元が終了したことを照合する。書込み停止を確認できなければ復旧しない。
3. 固定Wranglerのtime-travel info/restoreで明示したbookmarkへ戻す。失敗・応答不明では停止を維持し、再照会してから再送を判断する。
4. 停止したままschema・migration台帳・アカウントを確認する。互換性がなければ無条件で再migration・再開しない。
5. 固定した原子的batchでoidc_token_decision・oidc_access_token・oidc_authorization_decision・oidc_authorization_code・oidc_authorization_request・general_login_decision・general_login_request・general_login_failure・general_login_limit・general_session・admin_user_mutation_decision・admin_action_token・admin_session・admin_login_request・admin_login_failure・admin_login_limit・auth_decisionの全行を削除する。general_user・admin_accountとmigration台帳は削除しない。いずれか失敗すれば全体をrollbackし、再開しない。
6. 削除対象0件とアカウントの整合を確認する。検証時は通常版をAccessで本人だけに制限して戻し、旧Cookieの拒否、新しいログイン成功を確認する。失敗なら直ちに再び入口を閉じる。確認後だけ通常のcronを再開する。

検証は架空データだけのDBで行います。本番の復旧、アカウント資格情報のリセット、無条件のschema逆適用は含めません。停止・復旧・無効化・検証のどこまで完了したかを独立に記録します。

## 観測と少数負荷検証

Workers Logsの永続収集は初期状態で明示的に無効とし、必要な測定はDashboardメトリクスまたは短時間のLive logsで行います。[リアルタイムログ][live-logs]の生イベントは要求URL・ヘッダー等を含みうるためGitやPRへ保存せず、記録は許可項目だけに変換します。アプリからbody・ID・Cookie・token・DB行をログ出力しません。取得できない指標のためにAPI tokenの権限を自動で増やしません。

測定は同じ固定版・KDF設定で、単発1件、直列10件、最大同時2件の5組までとし、要求全体・KDF単体を別々に測ります。再試行は自動化せず、例外・制限超過・想定外の費用・継続的な503で停止します。誤パスワードの試験は既存の試行制限と区別し、負荷測定には成功可能な架空データと独立した有効要求を使います。

KDF単体の一時成果物は外部入力・DB・cronを持たず、架空固定値と既存KDF実装だけを実行します。通常デプロイ入口からは選べない専用の明示操作とし、Accessと対象確認後にだけデプロイします。終了時は通常版・設定へ戻し、恒久的な計測APIを残しません。

| 指標 | 記録と限界 |
| --- | --- |
| 対象 | Git commit、Worker version、compatibility_date、利用枠、測定時刻・件数・成功/拒否数 |
| CPU | Worker invocationの測定値。KDF専用版とログイン全体を分け、既存処理時間の差を厳密なKDF CPUとしない |
| 壁時計 | クライアントの往復時間とWorker実行時間を区別。Access認証時間・ネットワーク・DB待ちをCPUとみなさない |
| メモリー | 取得可能なisolateの使用量と集計条件。KDF専用ピークや全並行要求での上限保証ではない |
| 拒否・失敗 | アプリの401/403/429/503、Access側の拒否、実行制限のエラーを区別。並行KDFが別isolateで実行される可能性を明記 |
| 費用・利用枠 | DashboardでWorkers・D1の消費・ログ利用を確認。枠超過や測定不能はそのまま記録し、追加課金を伴う変更はしない |

Freeの適合は測定範囲と制約つきで本人へ提示し、Paidまたは構成変更の合意を別に得ます。KDFパラメーターとCPU上限を実測前に変更しません。Freeの実行制限を観測した場合は、通常運用の適合を確認済みとせず、失敗・停止位置と利用者への影響を記録します。本人が既知制約を受け入れ、独立した本人用検証環境の整備までを完了範囲として明示合意した場合は、その範囲で環境と実測記録の完了を判定できます。停止条件による未実施を成功に読み替えず、通常運用の安定性・Paidへの変更と選択後の再検証は区別します。

## 結果と承認の所在

製品リポジトリ・PRは環境非依存の手順・対象Git版・検査結果・制約を持ちます。実account・DB ID・URL・運用者ID・bookmark・デプロイ版と実測の非公開の記録は運用者がリポジトリ外で管理し、製品側には所有先への参照だけを残します。タスクの新規登録や既存TODOの編集は本人の了承なしで行いません。

実適用は、対象の独立検証環境とD1作成・migration・本人の初回入力・Workerデプロイ/再デプロイ・入口公開/閉鎖・切り戻し・DB復旧・一時測定版・少数負荷の範囲を提示した後、本人が了承したものだけを実行します。DNS・課金・共通アカウント設定変更をこの了承へ混ぜません。

<!-- links -->
[spec]: ../specs/cloudflare-deployment.md
[architecture]: ../architecture/cloudflare-deployment.md
[auth]: admin-auth.md
[versions]: https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/
[time-travel]: https://developers.cloudflare.com/d1/reference/time-travel/
[live-logs]: https://developers.cloudflare.com/workers/observability/logs/real-time-logs/
<!-- /links -->
