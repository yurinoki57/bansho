# デプロイ先の管理認証と実行負荷の確認

許可された独立の検証環境と架空データで、[デプロイ仕様][spec]と[管理ログインのGherkin][features]を確認します。ローカルテスト・設定の存在・Mockの確認を、実環境のログインや利用枠の適合確認へ読み替えません。実値・実行結果は非公開の運用記録へ、環境非依存の制約と参照はPRへ残します。

## 準備と記録

[デプロイ操作][operations]でD1と初回管理者、WorkerとAccessを準備します。正常なデプロイ版・Git commit・schema・Origin/Binding・公開/preview・cron・ログ設定と、本人限定ポリシーを確認します。誤適用や確認不能があれば検証を開始しません。

記録にはUTCの開始/終了時刻、対象版、確認方法、期待値と実結果、失敗・中止理由、未確認項目を含めます。Cookie値、パスワード、API token、CSRF元値、password_recordを記録しません。HAR・生のNetwork要求・未加工のtailを成果物へ保存せず、必要な属性・status・集計値だけにします。

## 機能の結合確認

| 確認 | 実施と結果の判定 |
| --- | --- |
| 入口保護 | Access未認証ではアプリへ到達せず、本人のAccess認証後だけ番所のログインを利用できる。Accessの成功を番所の管理認証と扱わない |
| 正常・再アクセス | 既存Gherkinでログイン→共通枠→再読み込み→ログイン入口からの再案内を確認。通常幅・320px・キーボード・目アイコン・エラー後の再入力も製品画面で確認 |
| 未認証と資格情報不正 | 番所のセッションなしで/adminを開いて拒否。存在しないID・誤パスワード・形式違反・短いパスワードは共通の認証失敗案内、空欄だけ必須案内。Cookieが残っているだけでは許可しない |
| 不正要求と制限 | 新しい認証前要求の元値を不正にした単発のPOSTを403で拒否することを確認。誤資格情報の5回目429と解除は、専用データで少数の試行に限る。KDF実行制限やAccess拒否と混同しない |
| 期限切れ | 合意した自然経過または検証専用状態の準備で、旧Cookieの再アクセスが拒否され、期限切れ案内から再ログインできることを確認。DB時刻の操作は明示した検証用状態だけに限定し、自然に期限が経過した結果とは区別 |
| 確認不能と復旧 | 許可済みの隔離DBでadmin_sessionのUPDATEを失敗させる一時trigger等を使い、GET /adminと状態APIが管理内容を返さず503になることを確認。注入前の正常結果と、trigger除去後の復帰まで確認する。単に保守状態へ切り替えた503を、DB障害の検証と呼ばない |
| 公開とCookie | 実Originが固定値と一致し、Secure/HttpOnly/host-only/SameSite/Path/期限とno-storeを値を転記せず確認する。preview/version URL・HTML別名・未知経路から管理内容へ迂回できないことを確認 |
| 再デプロイ・切り戻し | 同じDBを保持した更新と[切り戻し演習][rollback]後にも同じアカウントでログインでき、稼働版・入口・cronが記録と一致する |
| DB復旧 | [復旧演習][recovery]で過去時点へ戻しても旧セッション/認証前要求を無効化し、新しいログインだけが成立する。コード復帰とDB復旧を別結果として記録 |

故障注入・期限状態の書換え・認証状態の削除は、具体的なSQL・対象・復旧方法を提示して了承された範囲だけ実行します。一時triggerの名称衝突や除去失敗では停止し、schema変更やmigrationで隠しません。障害の再現中はデプロイ前のschemaガードも拒否するため、緊急停止は固定Wranglerの閉鎖設定で行い、注入の除去後に通常の照合へ戻します。

## 測定の条件と停止

KDFパラメーターを変えず、通常アプリのログイン要求全体と、一時KDF専用版の要求を別に測ります。各対象で単発1件、直列10件、最大同時2件の5組、合計最大21測定要求とします。単発→直列→並行の順を守り、失敗の自動再試行は行いません。単発/直列の失敗、並行の両方503、503を含む組が2回連続、他の予期しない拒否・ネットワーク/仕様との不一致で停止します。

503は混雑や処理不能を含むため、statusだけからKDF排他が原因と断定しません。isolateが分かれれば同時要求がどちらも動く場合もあります。大きな負荷試験へ件数を増やさず、枠超過・費用やメトリクスを確認できない場合も結果を残して停止します。

CPUは[Workersのメトリクス][metrics]で、クライアント往復時間やWorkerの壁時計と区別して観測します。メモリーはisolateの共有使用量と集計条件を記録し、KDFだけの厳密なnativeメモリーピークとは扱いません。サンプリング、時計精度、warm/coldの未制御、他の要求やstatic assetsを含む集計の影響を記します。取得できない指標やフェーズ別に分離できない値は未測定・判定不能とします。

## ブラウザーの少数測定

レビュー済みの `scripts/cloudflare-browser-measurement.mjs` を、許可した検証OriginのDevTools Consoleへ読み込んで使います。読み込みだけでは通信しません。非公開の設定の正確なOriginを明示してconfigureし、別サイト・別Workerで実行しません。API tokenやAccess Cookieをコードへ貼らず、本人のブラウザーの同一Origin通信を使います。

```javascript
banshoMeasurements.configure("https://example-worker.example-account.workers.dev")
```

通常ログインの測定は番所のセッションがないログイン画面で、本人が検証用ID・パスワードを入力してから、ボタンを押す前にprepareLoginを実行します。生資格情報は関数の局所状態だけで扱い、レポートへ返しません。

```javascript
await banshoMeasurements.prepareLogin()
await banshoMeasurements.run("login", "single")
await banshoMeasurements.run("login", "serial")
await banshoMeasurements.run("login", "parallel")
banshoMeasurements.report()
banshoMeasurements.finish()
```

prepareLoginは測定とは別に最大21回のGETで独立した認証前要求を先に用意します。成功後のセッションによるログイン画面のredirectを避けるため、POST開始前にまとめて準備します。同じ要求IDを再送せず、認証前Cookieは同じブラウザーのまま使います。準備に失敗した場合も自動再試行しません。CSP等で通信を開始できなかった回も中止として記録し、通常版へ復帰してから原因を直します。修正後の別の測定回は対象・上限を本人に提示して了承された範囲で実施します。認証前要求の10分期限を超えた測定はやり直さず、その回を中止として記録します。

各runの開始/終了時刻と対象版を記録し、メトリクスの時間分解能でフェーズを分けられるようにします。reportはstatus・完了の可否・クライアント時間等だけを返します。終了時にfinishを呼び、画面を再読み込みして入力画面を破棄します。並行測定は通常のフォーム操作の代わりではなく、同じHTTP仕様を通した少数の要求測定です。

## KDF専用版と通常版への復帰

本人の許可を得て、同じ検証Workerを一時的にKDF専用成果物へ切り替えます。D1・static assets・cronを接続せず、固定の架空パスワードとsaltで既存のKDF Adapterだけを呼びます。追加Workerや恒久的な診断APIを作りません。通常のデプロイ入口から測定版を暗黙に選ぶこともありません。

デプロイ用の環境変数を設定して、現在の通常版を明示して実行します。通常版と同じ資格情報のない品質検査を行い、D1の事前照合は測定版のBindingとは別の接続で行います。

```sh
node /path/to/bansho/scripts/cloudflare-measurement.mjs deploy --config /private/path/verification-open.json --expect-version NORMAL_VERSION_ID --output /private/path/kdf-deployed.json --access-confirmed
```

デプロイ後に2個の固定変数だけでDB/資産Bindingなし、cronなし、preview無効、ログ無効、版とGit messageが一致し、Accessで保護されていることを照合します。既存の管理画面を一時的に使えなくなるため、その時間に他の操作を重ねません。

本人のAccess認証済みブラウザーで同じOriginの `/` を開き、同じ測定ドライバーを読み込みます。`/` はKDFを呼ばない空のHTML準備文書です。CSPはdefault-srcをnone、connect-srcだけをselfとし、外部通信・script・form・frameを許可しません。JSON応答の表示文書はブラウザー側のCSPでfetchを拒否する場合があるため、準備に使いません。測定開始前に `/__verification/kdf` を直接開いて追加のKDFを実行しません。一時版では通常の管理画面は404になります。configure後にrunのkindをkdfとして、単発・直列・並行を実行します。入力値を受け付けず、導出鍵やsalt・パスワードを応答へ返しません。KDF専用要求のCPUにも最小のHTTPラッパーが含まれるため、暗号処理だけのCPU時間と断定しません。応答のkdfWallMsもCPU時間ではありません。[Workersのtimer API][timers]はI/O後だけ進むため、暗号処理の前後で同じ時刻となり、kdfWallMsが0でも真の処理時間0msとは判断できません。この値を有効な経過時間として扱えない場合は測定制約として記録し、DashboardのCPU・wallとクライアント往復時間で判断します。

測定を終えたら、現在の測定版IDを明示して通常版へ戻します。

```sh
node /path/to/bansho/scripts/cloudflare-measurement.mjs restore --config /private/path/verification-open.json --expect-version MEASUREMENT_VERSION_ID --output /private/path/kdf-restored.json --access-confirmed
```

通常のBinding・Origin・cron・公開/ログ設定とデプロイ版を照合し、管理ログイン/再アクセスが動き、測定経路が404に戻ることまで確認します。切替・復帰や入口確認が失敗/結果不明なら入口無効の保守版で閉じ、実設定を照合します。測定版を稼働したまま作業終了にしません。

## 利用枠の判断と完了確認

[Workersの制限][limits]と実際のFree表示・消費・実行エラーを照合し、測定の対象と制約つきで適合・不適合・判定不能を区別して本人へ提示します。単発の成功やローカルの応答時間を根拠にFree/Paidを決めず、CPUのrolloverやメトリクスの集計も考慮します。有料プランの利用・CPU上限の変更・KDF弱化は自動で行いません。

最後に最新mainの[ローカル品質検査][development]と対象commit・結果、デプロイActionを使用する場合は同一commitのデプロイ前CI、デプロイ先の正常・拒否・確認不能・再デプロイ・切り戻し・復旧、通常版への復帰、非公開の結果への参照と利用枠に関する本人の合意を照合します。停止条件で打ち切った測定と未確認事項を明記します。本人が既知制約を了承して検証環境の整備までを完了範囲とした場合は、その合意範囲で判定し、Freeでの安定運用まで確認したとは表現しません。合意した範囲の未実施や判断待ちが残れば、完了と表現しません。

<!-- links -->
[development]: ../development.md
[spec]: ../specs/cloudflare-deployment.md
[features]: ../e2e/features/admin-login.feature
[operations]: ../operations/cloudflare-operations.md
[rollback]: ../operations/cloudflare-rollback.md
[recovery]: ../operations/cloudflare-recovery.md
[metrics]: https://developers.cloudflare.com/workers/observability/metrics-and-analytics/
[limits]: https://developers.cloudflare.com/workers/platform/limits/
[timers]: https://developers.cloudflare.com/workers/runtime-apis/performance/
<!-- /links -->
