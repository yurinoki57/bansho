# 検証D1の保全と復旧

[デプロイ仕様][contract]に従い、架空データだけを使う許可済み検証環境で復旧を演習します。本番DBの復旧・アカウントのリセット・長期保全基盤の新設は含めません。実DB・bookmark・資源版・実行結果は非公開の運用記録へ記録します。

## 保全が存在することを確認する

[Time Travel][time-travel]は対応するD1で常時有効ですが、復旧可能な範囲は実DBとプランで確認します。Freeは過去7日、Paidは30日です。固定Wranglerの一般的なhelpに30日と表示されても、Freeの保持期間を30日と読み替えません。期間外・未取得・未確認のbookmarkでの復旧を保証しません。

D1操作入口のinspectでaccount・DB名/ID・productionのD1・schemaを確認します。[デプロイ操作][operations]のrender-configで固定Wrangler用の非公開の設定を生成し、デプロイ用の環境変数を設定して実行します。設定と出力はGit外の保護された場所へ置きます。

```sh
node /path/to/bansho/node_modules/wrangler/bin/wrangler.js d1 time-travel info DB --config PRIVATE_WRANGLER_CONFIG --json
```

取得した現在bookmarkと取得時刻、対象DB・Worker版・schema版を結び付けます。演習では、アカウント作成と管理ログインの確認後に復旧点Aを記録し、A以降の変更を加えてからAへ戻します。アカウントのない時点やmigration前の時点を意図せず選ばないようにします。単に「バックアップがある」と記録せず、実際の対象と復旧可能期間・制約を残します。

SQL dumpの定期exportや別ストレージはこの手順に追加しません。Time Travel期間外の長期復旧は提供範囲外です。

## 書込みを止め、復旧点を選ぶ

1. 同時にデプロイ・schema変更・初回作成CLI・その他のDB編集を行わない。本人が対象DB、復旧点、失われるA以降の変更、停止・無効化・検証・再開の範囲を了承していることを確認する。
2. entryEnabled=false・mode=maintenanceで停止版をデプロイする。実設定の入口無効、保守状態、cron空、版とBindingを照合する。入口だけの停止では不十分で、既に実行中のHTTP/scheduledが終了したことと全書込み元の停止を確認する。
3. 既存処理の終了を確認できない、Accessの保護や対象版が不明、DBやschemaが不一致なら復旧しない。停止設定だけを既存処理の中断証明にしない。
4. 停止後にも復旧前の現在bookmarkを保存する。戻し先Aの時刻・bookmarkと、Aに対応するアカウントとschemaを照合し、稼働するコードとの互換性を確認する。

[cron変更の伝播][cron]は最大15分かかり、既に始まった[scheduled処理][scheduled]にも実行時間があります。停止設定時刻と伝播待ちを記録し、旧処理が終了したことを確認します。APIのcron一覧が空になった直後を、全拠点での停止完了と扱いません。

## 復旧操作と確認

固定Wranglerに復旧点のbookmarkを明示します。timestampや「最新」を暗黙に選びません。このコマンドはremote専用であり、local DBへ適用するものではありません。

```sh
node /path/to/bansho/node_modules/wrangler/bin/wrangler.js d1 time-travel restore DB --bookmark RESTORE_BOOKMARK --config PRIVATE_WRANGLER_CONFIG --json
```

操作結果・完了状態・復旧前後のbookmarkを非公開の記録へ残します。復旧は新しい履歴点を作りうるため、現在bookmarkの文字列が復旧指定と同じことだけを成功条件にしません。DB名/ID、migration台帳、schema、アカウントの整合を停止中に確認します。古いschemaへ戻った場合は自動migrationやコード切り戻しを重ねず、互換性と対応を確認します。

失敗・応答消失は停止を維持し、実DBと復旧操作の結果を取り直します。無条件でrestoreを再送しません。復旧前のbookmarkを取り直す操作が、元のデータへの復帰そのものではないことにも注意します。

## 全認証状態を無効化する

復旧後も入口とcronを止めたまま、固定の復旧SQLに列挙した認証状態を削除します。パスワード再設定中のコードと変更権限も無効にし、確認済みメールアドレスは保持します。admin_accountとmigration台帳は削除・再作成しません。復旧前のCookieを残したブラウザーを検証に使い、再開後に拒否されることを確認します。

```sh
node /path/to/bansho/scripts/cloudflare-recovery.mjs clear-auth-state --config /private/path/verification-closed.json --expect-version STOPPED_VERSION_ID --output /private/path/recovery-result.json --writers-stopped
```

デプロイ用の環境変数を設定して実行します。--writers-stoppedは運用者が既存処理・CLI等の停止を確認したことを表し、停止を自動実行するフラグではありません。ツールも実Workerの入口・保守状態・cronと期待版、DB名/ID・schemaを照合し、状態が変われば中止します。

削除は[REST queryのbatch形式][rest-query]で1要求として送ります。いずれかの認証表に行がある場合は、同じDBへ削除と既存singletonの重複INSERTを1 batchで送り、実行時の一意制約失敗後に削除前の行が残ることを確認してから本削除に進みます。重複作成を成功させたり、アカウントを上書きしたりしません。SQL準備時の拒否だけで原子性を確認済みにせず、remoteでのrollbackを確認できなければ停止します。

管理者の前後照合はsingleton・内部ID・正規化ID・初回作成operation ID・作成時刻に限定し、password_recordを取得しません。一般ユーザーは内部ID・正規化ID・表示名・版・作成時刻を前後照合し、password_recordは取得しません。資格情報列の保持は、schemaガードで未知のtrigger等を拒否し、固定SQLが管理者・一般ユーザーを更新・削除しないことと併せて確認します。重複INSERTのprobeもDB内部だけで実行し、管理者行を結果へ返しません。

その後、admin_user_mutation_decision・admin_action_token・admin_session・admin_login_request・admin_login_failure・admin_login_limit・auth_decisionを固定batchで削除し、7表が空、アカウントが処理前と同じ、schemaが整合していることを確認します。生パスワード・Cookie・password_record・DB行をログや結果ファイルへ出しません。全表が既に空なら変更せず、その場合はatomicityVerified=falseとして測定を実施したとは表現しません。

出力ファイルは既存のものを上書きせず、probe/purgeの試行前と確認後の段階を保護されたreceiptへ記録します。unconfirmedや読み取れないreceiptは成功ではありません。応答不明・部分反映・アカウント不一致では再開せず、実状態を照合します。同じ変更を自動再送しません。

## 再開と演習の判定

本人限定Accessのまま、互換な通常版と同じDBで再開します。[コードの切り戻し][rollback]を行った場合は、通常deployによる別版への上書きを避けます。復旧前の管理Cookie・認証前要求が拒否され、新しい画面から正しい資格情報でログインできること、アカウントが保持されることを確認します。確認できなければ入口を再び閉じます。主要導線の確認後だけ通常cronを再開し、最終版・入口・cronを照合します。

ローカルD1では固定削除batchの途中失敗rollbackとアカウント保持を自動検証します。remote REST batch、Time Travelの実復旧、旧Cookie・更新用CSRFトークンの拒否、再ログインとcron再開は実環境の演習結果として別に記録します。未実施をローカル検査の成功で埋めず、復旧・無効化・検証・再開の到達段階と残作業を区別します。

<!-- links -->
[contract]: ../detail-specs/cloudflare-deployment.md
[operations]: cloudflare-operations.md
[rollback]: cloudflare-rollback.md
[time-travel]: https://developers.cloudflare.com/d1/reference/time-travel/
[rest-query]: https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/
[cron]: https://developers.cloudflare.com/workers/configuration/cron-triggers/
[scheduled]: https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/
<!-- /links -->
