# 開発環境とテスト手順

バックエンドは[技術構成の選択記録][options]に従いTypeScript＋Honoを採用します。画面は[フロントエンドの選択記録][frontend-options]に従いReact＋Viteを採用し、[構成・設計][architecture]と[詳細仕様][contract]を検証します。品質コマンドはルートのpackage.jsonを実行入口とします。デプロイと本番の操作は別途承認が必要です。利用者向けの確認条件は[管理ログイン仕様][spec]と[画面操作用Gherkin][features]を参照します。

## ツールと版

| 用途 | 版の候補 |
| --- | --- |
| ローカルNode.js | 26.13.1 |
| HTTP | hono 5.0.3 |
| 型検査 | typescript 7.1.2、strict |
| ブラウザーbuild | vite 8.4.4 |
| テスト | vitest 5.1.2、@cloudflare/vitest-plugin 1.13.0 |
| Worker・D1 | wrangler 4.176.0、compatibility_date 2026-11-30 |
| React | react / react-dom 19.3.1、@types/react 19.3.4、@types/react-dom 19.3.0 |
| React build・検査 | @vitejs/plugin-react 6.3.1、@testing-library/react 16.3.3、@testing-library/dom 10.4.2、@testing-library/user-event 14.6.15 |
| CLI実行 | tsx 4.23.16 |
| 外部境界検証 | zod 4.6.7 |
| lint・整形 | oxlint 1.99.0、oxlint-tsgolint 7.1.2000、prettier 3.10.3 |
| frontend DOM検証 | jsdom 31.3.0 |

版はpackage.jsonとpackage-lock.jsonで固定します。peerDependencies・Node要件とlockfileを確認し、固定依存から導入・全検査を行います。互換性の都合でmajorや構成を変える場合は設計へ戻します。Node26で動くこととWorkersで動くことを分けて検証します。

[Cloudflare公式のVitest連携][cf-vitest]はworkerd内で実行でき、[現行の導入ガイド][cf-test-setup]はVitest 5とplugin 1.4以降の組合せを扱っています。旧vitest-pool-workersを新規採用しません。TypeScript 7系で型検査し、Oxlintで静的検査、Prettierで整形を行います。型情報を使う検査はoxlint-tsgolintで実行します。Vitest pluginのpeerDependenciesと、Vite・Vitest・Oxlint・jsdomのNode要件は候補版で確認しています。依存更新時も固定lockfileからの導入と実行検証を行います。検査を通すためにpeerDependenciesや規約の検査を無効化しません。

## 配置と責務

ルートをnpm workspacesの入口とし、backend・frontendを独立して検査できるようにします。

| 場所 | 責務 |
| --- | --- |
| backend/src/domain/ | 入力値・管理ユーザー・期限の規則 |
| backend/src/application/use_cases/ | 管理認証・一般認証・OIDC・一般ユーザー管理・保守のユースケース。[配置表と構成図][use-case-layout]の5分類へ分ける |
| backend/src/application/ports/inbound/ | 操作単位の検証済み入力・結果 |
| backend/src/application/ports/outbound/ | Repository・UnitOfWork・KDF・乱数・時刻の必要な仕様 |
| backend/src/adapter/inbound/http/ | 経路ごとのDTO検証とHTTP変換、HTML応答 |
| backend/src/adapter/inbound/cli/ | 対話入力・接続先選択・終了コード |
| backend/src/adapter/outbound/ | D1 Binding・D1 REST・node:cryptoの実装 |
| backend/src/di/ | WorkerとCLIの依存組立て |
| frontend/src/features/admin-login/ | 表示、状態・操作制御、API境界、入力検証を分離 |
| frontend/src/features/admin-shell/ | 共通枠、再表示時の状態確認と画面遷移 |
| backend/migrations/ | D1のSQLマイグレーション |

画面入口は依存を接続し、表示へ検証済みの状態と操作を渡します。フォームの表示切替等は局所状態、通信・中止・多重送信・古い応答排除は制御側、JSONの実行時検証はAPI境界が所有します。ReactのHookの責務・命名・型とHooks lintを適用します。共有化は実際の利用に基づき、空の層を先行作成しません。

## コーディング規約への適用

フロントエンドはReact・TypeScriptの条件付き規約を適用し、コンポーネントはPascalCase.tsx、Hook等は小文字ケバブケース.tsを使う。HTTP・Application・Domain等のバックエンドの責務と依存方向をTypeScriptでも維持し、手書きファイルは小文字ケバブケース.tsとする。Python固有のdataclass・snake_case・検査コマンドは適用しない。内部の型とDTOを分け、想定する結果は判別可能なUnionで表す。

D1の確定は固定batchで行うため、UnitOfWorkのPortは操作の原子的な確定を表す。対話的なbegin/commit APIを作らず、Applicationが確定範囲を選び、Adapterがbatchとrollbackを担う。規約との矛盾や、責務を満たすために実用上無理な構造が必要となる場合は、規約を勝手に緩めず本人へ相談する。

## 規約・lint・formatの役割と実行順

書き方の方針は[共通開発ルール][rules]、機械検査はルートの.oxlintrc.json、整形は.prettierrc.jsonを参照してください。Oxlintの`curly: ["error", "all"]`で制御構文本体の波括弧省略を拒否し、PrettierでK&R配置・改行・インデントを整えます。Prettierだけでは省略された波括弧を追加しません。

従来の `no-unused-destructure-type-properties` はOxlint 1.99.0に対応ルールがありません。分割代入で取り出さないプロパティをインライン型に宣言していないか、レビューで確認します。

lintの入口は `npm run lint` です。backend・frontend・scripts配下とルートの `*.config.ts` を対象にし、TypeScript・TSX（テストを含む）とscripts配下のJavaScript（.mjs）へ波括弧のルールを適用します。dist・node_modules・生成Binding型はOxlintの既存除外に従います。Prettierは.prettierignoreに従い、生成物・依存物・lockfile・Markdown・Gherkin等を除外します。規約とレビューでは自動検査できない責務や判断も確認します。

```mermaid
flowchart LR
    Rules["規約：方針・判断基準"] --> Lint["Oxlint --fix：省略した波括弧を追加"]
    Lint --> Format["Prettier：配置・改行・インデントを整形"]
    Format --> Checks["全検査・差分確認・自己レビュー"]
```

自動修正はルートで次の順に実行します。新規worktreeでは先に `npm ci` と `npm run typegen` を実行します。自動修正後は「PR前のローカル品質検査」の全手順を実行します。

```sh
npm run lint -- --fix
npm run format
```

修正差分を確認し、波括弧追加と整形で処理順・条件・返り値を変えていないことを自己レビューします。品質検査では自動修正を行わず、違反があれば失敗として扱います。

## 開発用コマンド

次のルートコマンドをpackage.jsonに定義します。認証・画面機能は各機能の実装で追加し、検査環境のために仮の認証は提供しません。

| コマンド | 対象と合格条件 |
| --- | --- |
| npm ci | 固定lockfileからの導入。製品依存の導入後に使用 |
| npm run format:check | frontend・backendのソースと設定のPrettier。既存Markdownと確認用HTMLは整形対象外 |
| npm run docs:check | Markdownの参照ラベルとローカル参照先の検査 |
| npm run lint | 双方の型情報を使うOxlintとscriptsのJavaScript。テスト・ルートの設定TypeScriptと波括弧省略禁止も検査 |
| npm run typecheck | 双方のtsc --noEmit。生成Binding型を含む |
| npm test | frontend・backend双方の全テスト。watchなし、対象0件を成功扱いしない |
| npm run build | frontendのJS/CSSとWorkerのdry-run build。デプロイを行わない |
| npm run dev | Git外の開発用HTTPS Originを読み、loopback HTTPでWranglerを起動。remote Bindingを無効にする |
| npm run db:migrate:local | ローカルD1へSQL migrationを適用 |
| npm run admin:create -- --local | 同じローカルD1へ初回管理ユーザーを対話作成 |

## PR前のローカル品質検査

PR作成前には、変更領域や文書のみの変更でも次の全手順を作業worktreeのルートで順に実行し、各終了コードと出力から成功を確認します。従来の品質Workflowと同じコマンド・順序を基準とし、Node.jsは.nvmrc（26.13.1）、依存はpackage-lock.jsonに固定します。従来のActions実行環境はubuntu-latestでしたが、ローカルでは実行基盤（ローカル／Actions）とNode.js・npm・workerdの版を結果に記録し、Actions上の実行とは区別します。作業端末のOSやホスト名・実パス等は公開可能なPRへ記載しません。

```sh
npm ci
npm run typegen
npm run format:check
npm run docs:check
npm run lint
npm run typecheck
npm run build
npm test
```

`npm run typecheck`内でもtypegenを実行しますが、最初のtypegenは型情報を使うlintより前に生成Binding型を準備するために維持します。`npm test`はbackend・frontend双方の全テストとoperationsテストを実行します。buildはdry-runでありデプロイを行いません。検査へ本番のD1資格情報を渡しません。

レビュー中のコード更新でも、変更に関係する検査を現在のheadで再実行します。依存・検査設定・共通規約や最新mainの取り込み等、影響が領域をまたぐ場合は全検査を再実行します。PR本文またはコメントへ、検証対象commit、実行環境、コマンド、各結果、未実施と理由を記録します。未実施を成功扱いせず、必要な検査が失敗・未実施のままレビュー可能な完了状態にしません。

外部入出力のDTO検査に加えて、JSON重複キーの一貫した解釈・bodyバイト上限・Cookie重複等の境界処理を明示してテストします。

## Actionsとデプロイ前検査の方針

PRの作成・再オープン・更新等、および通常のmainへのpushでは品質CIを自動起動しません。既存の自動品質Workflowは削除し、Actions全体のrepository設定は無効化しません。マージ判断ではローカル検査の対象commitと結果を確認し、起動しないCIを成功扱いにしません。必須ステータスチェックを設定するときも、起動しない品質チェックを必須にしないよう整合を確認し、PR経由など既存のブランチ保護を維持します。

GitHub Actionsでの品質検査はデプロイ前に実施する方針です。デプロイActionを追加する際には、デプロイ対象と同一commitに対して上記と同等の固定環境・品質検査を行い、成功をデプロイの前提とします。現在デプロイActionは未実装であり、既存のデプロイコマンドによる確認と区別します。ローカル検査の成功だけで、デプロイ前CIやデプロイ先の実環境確認も成功したとは扱いません。

## 初回管理ユーザーの作成

KDFはwrangler.jsoncのvars.PASSWORD_HASH_PROFILEでstandard-v1（既定）またはtest-light-v1を選びます。軽量値はloopbackのローカル隔離テスト・学習専用であり、架空資格情報を使います。devの待受けは127.0.0.1に固定します。開発用リバースプロキシ経由ではstandard-v1を使い、loopback限定の軽量設定を実ホスト名へ拡張しません。Originの検証は接続元IPの証明ではありません。CLIの--localも同じWrangler設定を読むため、作成と照合で設定を揃えます。設定変更後も既存アカウントを上書きせず、記録が一致しない場合は処理不能です。別のローカル保存先を明示して初期化・作成することで分離します。Cloudflareデプロイと--remote作成はstandard-v1を使います。

ローカルでは先に `npm run db:migrate:local`、次に `npm run admin:create -- --local` を実行します。IDとパスワード・確認入力を対話端末から受け、パスワードは表示しません。作成コマンドの終了コードは成功0、入力不正・キャンセル2、既存管理ユーザーあり3、保存失敗・結果確認不能1です。

独立した検証保存先には両コマンドで同じ `--persist-to PATH` を指定します。作成コマンドのremote指定は `--remote --config PATH` です。設定JSONにはenvironment、accountId、databaseId、apiTokenEnvだけを置き、所有者以外に権限を与えないファイルから読みます。apiTokenEnvは管理tokenを読む環境変数名であり、token自体や入力パスワードは設定例・Gitへ入れません。所有者・権限を確認できない環境ではremoteの設定を受理しません。本番の作成・変更は別途承認が必要です。

## ブラウザーの実行成果物

HTMLはWorkerが管理境界を検証して返し、ViteのライブラリbuildはJS/CSSだけを公開します。ブラウザー用buildではprocess.env.NODE_ENVをproductionへ固定し、Nodeのprocessグローバルを必要としない成果物にします。固定した入口名はadmin.jsとadmin.cssです。

## 検証マトリクス

| 境界 | 確認する内容 |
| --- | --- |
| Domain | DBなしで値の生成、ID正規化、パスワードのコードポイント・空白・絵文字・制御文字・不正サロゲート、要求・セッションの期限境界・時刻逆行、試行制限・状態遷移を検査 |
| Application | 作成の重複拒否、KDF失敗・保存失敗・結果不明、成功以外でCookie値を返さない、一般ユーザー区分を管理者へ変換しない |
| HTTP | 型・未知項目・JSON重複キー・壊れたUTF-8・本文上限・Content-Type、Origin/CSRF/認証前Cookie、重複Cookie、未知の経路・メソッド、安定したエラー変換とログ秘匿 |
| D1実接続 | migrations、singletonと外部キー、batch rollback、同一要求の同時成功1件、別要求の5回目制限、成功リセット、期限切れと最終利用更新・削除の競合 |
| 暗号Adapter | Nodeとworkerdのscrypt相互照合、同じsalt・入力の一致と不一致、改変・未知パラメーター拒否、ダミーKDFからの成功禁止、乱数の長さ・符号化・ハッシュ保存 |
| 性能 | KDF単体・ログイン全体を通常・連続・並行で計測。壁時計・CPU・メモリーを区別し、測定不能は未測定と記録。結果と実行環境の制限からFree／Paid・実行予算を判断。KDF実行枠の排他と解放、混雑503、解除後の再試行も確認 |
| frontend | 入力保持・パスワード消去・非表示復帰・フォーカス、多重送信防止、古い応答排除、仕様外応答・通信失敗の変換、next固定、bfcache再表示時の確認 |
| 結合 | CLI作成からログイン・共通枠・再アクセス・直接アクセス拒否、再起動後の保持、期限切れ、秘密情報の非露出、HTML別名と静的配信による迂回拒否 |
| ブラウザー | 通常幅・320px、Tab/Enter/Space、目アイコン、各失敗・再試行、入力支援、成功・再アクセス。Gherkinに沿って確認 |

障害注入と内部状態の検査は自動テストへ置き、Gherkinへテスト専用APIや固定応答を持ち込みません。将来の一般ユーザー認証がない段階でも、架空のCookieと区分違いのデータで管理者境界を検証します。

[Domain設計][domain-design]に従い、Domainの純粋な判断と実D1の確定結果・更新内容を同じ架空状態・固定時刻で比較します。SQLの判断とDomainがずれた場合は失敗とし、DBなしのモデル検査だけで原子性を検証済みと扱いません。

## 開発用HTTPSとリバースプロキシ

ブラウザーは開発用ホスト名のHTTPS入口へ接続し、同じ端末のリバースプロキシが443でTLSを終端します。アプリの待受けはHTTPの127.0.0.1:8787に限定します。DNS・端末IP・証明書発行・プロキシの設定と、アプリの開発起動は所有を分けます。

開発Originの実値はGitへ保存しません。本チェックアウトのルートへ[接続設定の例][development-example]を`.development.local.json`としてコピーし、publicOriginを実際の正準HTTPS Originへ置き換え、権限を600にします。worktreeの起動処理はgit-common-dirから同じ設定を参照します。別の場所を使う場合はBANSHO_DEV_CONFIGへ設定ファイルのパスを明示します。設定が欠落・不正な場合、localhostへ黙って切り替えません。

`npm run dev`は固定した公開OriginをPUBLIC_ORIGINとWranglerのlocal-upstreamへ渡し、Workerの要求URLをプロキシの外側のHTTPS Originに揃えます。Originヘッダー自体は変更せず、別Origin・CSRF不正は従来どおり拒否します。X-Forwarded-HostやX-Forwarded-Protoから期待Originを作りません。開発用設定をWorkerの秘密情報やCloudflareデプロイ設定として使いません。rootのwrangler.jsoncのOriginはテストとdry-runの基準値であり、開発起動の実値は端末設定が所有します。

プロキシ側は対象のserver_nameだけを受理し、画面とAPIを同じ上流へ転送します。例では`bansho.dev.example.com`を使用します。

```nginx
# Wranglerのローカル管理API・診断経路をHTTPS入口へ公開しない。
location ^~ /cdn-cgi/ {
    return 404;
}

location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header Origin $http_origin;
    proxy_set_header Cookie $http_cookie;
}
```

Wranglerはアプリとは別に`/cdn-cgi/local/`のローカル管理APIを持つため、プロキシでは`/cdn-cgi/`全体を転送せず404にします。Hostは公開ホスト名を保持し、OriginとCookieをそのまま渡します。Set-CookieのSecure・HttpOnly・SameSite・Pathや、Location・Cache-Controlを書き換えません。静的ファイルもWorkerへ転送し、管理HTMLを別経路から直接配信しません。8787をLANへ公開せず、プロキシのHTTPS入口だけを使用します。証明書・秘密鍵をアプリのGit管理対象へ置きません。

## ローカル結合検証の再現

本番と分離した空の保存先を1つ決め、migration・作成コマンド・サーバーで同じ保存先を指定します。以下は検証専用の保存先の例です。既存の保存先を削除して初期化しません。

```sh
npm ci
npm run db:migrate:local -- --persist-to /private/tmp/bansho-auth-verification
npm run admin:create -- --local --persist-to /private/tmp/bansho-auth-verification
npm run dev -- --persist-to /private/tmp/bansho-auth-verification
```

新規worktreeで品質検査を行うときは、`npm run typegen`でWorkersの型を生成してからlintを実行します。サーバー実行中に別プロセスからbuildすると、公開成果物の置き換えと配信が競合する場合があるため、品質検査を終えてからサーバーを起動します。

作成コマンドへ架空の資格情報を対話入力し、成功の終了コード0を確認します。パスワードをコマンド引数・記録へ残しません。HTTPSの証明書はリバースプロキシが提示します。Secure CookieとOrigin検証を維持し、ブラウザーの証明書警告を無視して検証済みとは扱いません。

ブラウザーで設定Originの管理ログイン画面を開き、[画面操作用Gherkin][features]の各Scenarioを確認します。認証済みの管理画面から別のページへ移動して戻る操作も行い、再確認が完了するまで管理内容を隠し、成功後に表示が復帰することを確認します。戻る操作でbfcacheが使われない場合は、サーバー側の認証確認になるため、bfcache経路を検証済みと扱いません。

サーバーを停止し、同じコマンド・保存先で再起動します。管理画面を再読み込みして有効なセッションが保持されること、未認証のブラウザーで同じ資格情報からログインできることを確認します。同じ保存先へ作成コマンドを再実行し、終了コード3で上書きを拒否することも確認します。

故障注入・偽造Cookie・区分違い・期限境界・KDFの排他・保存のrollbackは自動テストで確認します。必要な状態を専用ローカルDBで作って画面を確認した場合は、自然な期限経過や実サービスの障害検証と区別して記録します。検証後は注入した故障を戻し、サーバーと検証用タブを閉じます。

結果はPRへ、対象commit・Node/Workers版・保存先の分離・実行コマンド・各条件の結果・未確認の条件を記録します。通常・連続・並行の性能値はKDF単体とログイン全体、壁時計・CPU・メモリーを分け、測定数と環境を添えます。ローカルの応答時間からデプロイ先のCPU使用量やFree／Paidの適合を推定しません。

## 検証環境と実環境の区別

ブラウザー側のHTTPSと設定Originを揃え、Secure Cookieを弱めない状態でブラウザー確認を行います。検証専用の証明書・架空データ・DBを使用し、本番の資格情報を流用しません。テストのD1はケースごとに分離し、CLI・サーバー再起動の保持確認だけが明示した共通の検証保存先を使います。

ローカルworkerdは実D1サービスやデプロイ先のCPU課金環境と完全に同じではありません。クラウドでのKDF予算、DBの競合・応答消失・復旧は、許可済みの独立した検証環境で確認する必要があります。利用可能な検証環境がない場合は未確認として報告し、本番デプロイを代わりに実行しません。

一般ユーザー管理の一連操作・再起動保持・失敗時の検証分担は[一般ユーザー管理の結合検証][users-verification]を参照してください。

## nginxのオンライン確認の隔離検証

固定応答のRP・OPと実nginx/njsによる検証は[nginx判定モジュールの検証][nginx-verification]を参照してください。ブラウザーでのログインや実環境の接続検証とは分けます。設定生成と実OP/RP/Firefoxの隔離接続は[nginxの接続手順][nginx-operations]を参照してください。

## OIDC全体の結合検証

一般ログインから保護対象までの受入条件と証跡の対応は[OIDC結合検証][oidc-integration]を参照してください。

## OIDC RPの隔離検証

標準RPの設定・起動前照合と、実OP/ローカルD1/Firefoxの相互運用は[RPの設定と起動][rp-operations]を参照してください。

<!-- links -->
[use-case-layout]: ./architecture/use-case-layout.md
[oidc-integration]: verification/oidc-integration-verification.md
[nginx-operations]: operations/nginx-operations.md
[nginx-verification]: verification/nginx-auth-verification.md
[rp-operations]: operations/oidc-rp-operations.md
[users-verification]: verification/admin-users-verification.md
[development-example]: ../development.example.json
[domain-design]: ./architecture/admin-auth-domain.md
[rules]: ../AGENTS.md
[frontend-options]: ./architecture/frontend-options.md
[options]: ./architecture/technology-options.md
[architecture]: ./architecture/admin-auth.md
[contract]: ./detail-specs/admin-auth.md
[spec]: ./specs/admin-login.md
[features]: ./e2e/features/admin-login.feature
[cf-vitest]: https://developers.cloudflare.com/workers/testing/vitest-integration/
[cf-test-setup]: https://developers.cloudflare.com/workers/testing/vitest-integration/write-your-first-test/
<!-- /links -->
