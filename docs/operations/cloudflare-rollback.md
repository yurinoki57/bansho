# 検証Workerの切り戻し

[デプロイ設計][architecture]と[デプロイ仕様][contract]に従い、識別した正常なWorker版へ戻します。D1を過去時点へ戻す操作や逆migrationは含めません。実行対象・停止・切り戻し・再開は本人が許可した検証環境だけに限定します。実値・デプロイ版・結果は非公開の運用記録へ記録します。

## 対象と正常版を確定する

1. 同時にデプロイ・Dashboard編集・DB変更を行わない。デプロイ時の非公開のデプロイ記録（receipt）と実画面の受け入れ確認結果から正常版を選ぶ。version IDだけを見て正常とみなさず、Git commit・確認時刻・利用できた導線を結び付ける。
2. デプロイ用の環境変数を設定して固定Wranglerの `deployments list --config PRIVATE_WRANGLER_CONFIG --json`、`versions view GOOD_VERSION_ID --config PRIVATE_WRANGLER_CONFIG --json` を実行する。候補は実際にデプロイした版とし、未デプロイのupload版・期限切れで取得できない版・所属不明の版は採用しない。省略による「直前の版」への自動選択は使わない。
3. 候補のDB Binding・PUBLIC_ORIGIN・互換設定・OPERATING_MODE、資産を含む版の内容とGit記録を照合する。管理API tokenや別サービスのBindingが含まれる版は対象にしない。通常運用できた版を選び、保守状態の版を正常版と取り違えない。
4. 現在のDBをD1操作入口のinspectで確認する。候補と現在の `backend/migrations/` に差がないことを `git diff GOOD_COMMIT CURRENT_COMMIT -- backend/migrations` で確認し、候補が現在のschema・API・ブラウザー資産と互換であることをレビューする。差がある場合はこの手順では中止し、対応方針を別途合意する。

[Worker versionsの仕様][versions]では版にコード・資産・Binding等が含まれますが、D1のデータは含まれません。[切り戻しの制約][rollbacks]に従い、版と別管理の公開設定・cronも確認します。既に開いているブラウザーは新しい資産を保持しうるため、検証時は画面を再読み込みし、仕様との不一致時は再開しません。

## 停止してから候補へ戻す

最初に通常の[デプロイ操作][operations]を用いてentryEnabled=false・mode=maintenanceへ切り替えます。稼働版を明示して停止版をデプロイし、inspectの結果で入口無効・maintenance・cron空を確認します。既存HTTP・scheduledが終了したことと、他の書込み元を確認します。停止できなければ切り戻しへ進みません。

固定Wranglerへ渡す設定は、非公開の入力ファイルから次の読み取り・生成操作で用意できます。生成自体は資格情報を必要とせず、クラウドへ接続しません。

```sh
node /path/to/bansho/scripts/cloudflare-worker.mjs render-config --config /private/path/verification-closed.json --output /private/path/wrangler-closed.json
```

生成物は0600でGit外に保存し、既存ファイルを上書きしません。entrypoint・資産・DB等の構成はデプロイ操作と同じ固定生成関数を使います。手書きでDBやaccountだけを書き換えた第二の設定ファイルを作りません。

実施直前に停止版の稼働IDが記録と同じことを再確認し、固定Wranglerで候補IDを明示します。以下のWrangler操作にはデプロイ用の環境変数を使用します。PRIVATE_WRANGLER_CONFIGは上の閉鎖設定のパスです。

```sh
node /path/to/bansho/node_modules/wrangler/bin/wrangler.js rollback GOOD_VERSION_ID --config PRIVATE_WRANGLER_CONFIG --yes --message "verified-code-rollback"
```

成功表示だけで完了せず、Worker操作入口のinspectを新しい非公開の出力へ保存します。versionIdが候補と同じ、modeがnormal、entryEnabledがfalse、cronsが空であることを確認します。コードは正常版へ戻っていても、公開とcronはまだ停止した状態です。

切り戻しが失敗・結果不明なら停止を維持し、稼働版を直接取り直します。候補が既に稼働している場合に同じrollbackを繰り返したり、IDを省略して別の版へ戻したりしません。DBのTime Travel・再作成・migrationを続けて実行しません。

## 同じコード版のまま再開する

本人限定のAccessが維持されていることをDashboardで確認します。entryEnabled=true・mode=normalの非公開の入力ファイルから、render-configで再開用のWrangler設定を生成します。候補の稼働IDが変わっていないことを確認してから、固定Wranglerのtriggers操作だけで入口とcronを戻します。

```sh
node /path/to/bansho/node_modules/wrangler/bin/wrangler.js triggers deploy --config PRIVATE_OPEN_WRANGLER_CONFIG
```

ここで通常のdeployを実行すると作業ツリーのコードを再デプロイし、切り戻した候補版を置き換えてしまいます。triggers deployは固定版でexperimentalのため、実施前にhelpと表示された変更範囲を照合し、route/domain追加や予期しない変更があれば中止します。`--dry-run --show-diff`で先に差分を確認できます。

再開後もinspectで候補versionIdが同じ、entryEnabled=true・mode=normal・cronが仕様の1件、preview無効・Origin/DB Binding一致・永続ログ無効を確認します。Access未認証でアプリへ到達できないことと、本人のブラウザーでHTTPS・管理ログイン・再アクセス・未認証拒否が動くことを確認します。アカウントの再作成を成功条件にせず、同じ資格情報とDBを保持します。

拒否・整合・管理ログインを確認できなければ、entryEnabled=falseの閉鎖設定からtriggers deployで入口とcronを閉じ、実設定を確認します。HTTPやcronの実行中処理を止める必要がある場合は保守版もデプロイします。閉鎖を確認できない場合は運用者へ直ちに報告し、確認不能を正常復帰と扱いません。

## 演習と結果

架空データの許可済み検証環境で、正常版Aの受け入れ確認→同じDBで更新版B→停止→Aへ切り戻し→再開と導線確認を行います。DB復旧を混ぜず、各段の稼働版・公開/cron・アカウント保持・失敗時の状態を非公開の記録へ残します。未実施の場合は理由と範囲を明記し、手順の検査やローカルテストをデプロイ先での演習成功に読み替えません。

<!-- links -->
[architecture]: ../architecture/cloudflare-deployment.md
[contract]: ../detail-specs/cloudflare-deployment.md
[operations]: cloudflare-operations.md
[versions]: https://developers.cloudflare.com/workers/versions-and-deployments/
[rollbacks]: https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/
<!-- /links -->
