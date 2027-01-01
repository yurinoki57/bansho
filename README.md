# 番所（Bansho）

番所は、認証と認可の仕組みを学ぶために開発している OpenID Connect（OIDC）Provider です。**開発中のため、本番環境での利用は推奨しません。** 動作確認には架空のアカウントと隔離したデータを使ってください。

管理画面で一般ユーザーや連携アプリを登録し、ユーザーごとにアプリの利用を許可できます。一般ユーザーはIDとパスワードでログインし、許可されたアプリを利用できます。パスキーや多要素認証は今後の構想です。

[MIT License][license]のもとで、個人・法人を問わず商用でも利用できます。

## 仕様と設計

- [製品仕様][product]
- [共通UIと通知の設計][common-ui]
- [連携アプリ管理][connected-apps]・[登録の移行と失効][connected-design]（D1への切り替え後に管理コンソールで利用可能）
- [アプリ利用権限の管理と移行][access]・[認証時の権限判定][authorization]
- [複数アプリでの失効反映の設計][revocation]
- [複数RPの登録・選択と単一登録からの移行設計][multi-rp]
- [複数アプリのシングルサインオン設計][multi-app-sso]・[SSOの検証手順][sso-verified]
- [Webアプリと番所の責務分担][web-rp]・[RP結合検証][rp-verification]・[利用権限と失効の検証][multi-check]
- [管理ユーザーのログイン仕様][admin-spec]
- [メールアドレスの登録][account-email]（配信設定が必要）
- [パスワードを忘れたときの再設定][reset]（確認済みのメールアドレスが必要）
- [アカウント管理][account]・[構成と失効範囲][account-design]・[直接ログイン契約][account-api]
- [一般ログインの仕様][user-login]・[OIDCの契約][user-auth]・[画面接続][user-login-ui]
- [バックエンド技術構成の比較・選択記録][options]
- [フロントエンド構成の比較・選択記録][frontend-options]
- [管理認証の構成・設計][architecture]
- [管理認証の詳細契約][contract]
- [開発・検証設計][development]
- [Cloudflare検証環境の操作][cloudflare-operations]
- [管理経路を保護するCloudflare AccessのTerraform定義（任意）][tf-access]
- [Cloudflare配備の仕様][deployment-spec]・[設計][deployment-architecture]・[詳細契約][deployment-contract]
- [画面操作用の受け入れ条件][features]
- [開発ルール][rules]

## 開発環境

### ローカルで検査する

Git、Node.js 26.13.1（`.nvmrc`）、同梱のnpmを用意し、リポジトリのルートで次の順に実行してください。依存の取得にはネットワーク接続が必要です。Cloudflareのアカウントや実際の鍵、開発用HTTPS設定は不要です。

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

ビルドではフロントエンドを生成し、Workerの配備をドライランします。テストはバックエンド、フロントエンド、運用スクリプトの順に実行します。外部のRPやnginxを使う結合検証は別途[開発・検証設計][development]を参照してください。

### 管理画面を試す

1. [接続設定の例][example]をルートの `.development.local.json` にコピーし、権限を `600` にします。`publicOrigin` を自分の開発用HTTPS Originに変更します。例のドメインはそのまま利用できません。
2. [開発用HTTPSとリバースプロキシ][development]に従い、名前解決、ブラウザーが信頼する証明書、同じ端末の `http://127.0.0.1:8787` への転送を設定します。
3. 新しい検証環境で以下を実行します。初回管理ユーザーは対話で作成します。作成済みなら2行目を省略してください。

```sh
npm run db:migrate:local
npm run admin:create -- --local
npm run dev
```

設定したHTTPS Originの `/admin/login` を開きます。ローカルD1を使用します。外部アプリとのログインには別途RPの設定が必要です。Cloudflareへの配備には利用者自身のアカウントと設定が必要です。

### 管理画面で確認できること

一覧ではユーザーID・表示名・人数を確認できます。一覧・空一覧から一般ユーザーを追加し、保存結果を確認できます。編集画面では現在値を取得してID・表示名を保存できます。競合時は現在値と入力を比較し、結果不明時は再送せず現在状態を確認します。削除画面では対象の現在値を確認して削除でき、最後の1人なら空一覧へ戻ります。競合・対象消失・結果不明を削除成功と混同せず、対象の再確認へ案内します。共通ヘッダーのログアウトから対象を確認し、このブラウザーの管理ログインだけを終了できます。結果不明時は同じ操作を再送せず状態を確認します。テストにはworkerdのD1・暗号APIとReactのDOM実行環境の確認を含みます。

一般ユーザーには管理画面で利用するアプリを明示的に許可してください。移行0019は既存の一般ログインを終了します。受付停止と許可の突合は[移行手順][access]に従ってください。

[個別ログアウトAPI][individual]は、操作元アプリの指定した発行記録だけを終了します。アプリ側の切替は別途必要です。

一般ログアウトは、明示有効化したOPとRP/nginxの固定入口 `/bansho/logout` から、対象確認・終了・両側の結果確認まで操作できます。結果不明時は状態を照会し、RPの処理だけが残れば本人の操作で再開します。管理画面と別セッションのログインを維持します。[ログアウト契約][logout]と[全体の結合検証][logout-verification]を参照してください。

詳細は[開発・検証設計][development]を参照してください。

一般ユーザー管理の一連操作・再起動保持・失敗時の検証分担は[一般ユーザー管理の結合検証][users-verification]を参照してください。

## ライセンス

番所の作者が作成したソースコード、文書、図には [MIT License][license] を適用します。利用、改変、再配布、販売ができます。複製物やソフトウェアの重要な部分には、著作権表示と許諾文を含めてください。番所は無保証で提供されます。

依存パッケージや外部ツールなど第三者の著作物には、それぞれのライセンスが適用されます。依存パッケージを含むビルド成果物を再配布する場合は、各ライセンスの条件も確認してください。

<!-- links -->
[license]: LICENSE
[example]: development.example.json
[authorization]: docs/detail-specs/app-authorization.md
[access]: docs/architecture/app-access.md
[revocation]: docs/architecture/session-revocation.md
[sso-verified]: docs/sso-verification.md
[multi-app-sso]: docs/architecture/multi-app-sso.md
[multi-rp]: docs/architecture/multi-rp-registration.md
[rp-verification]: docs/rp-integration-verification.md
[multi-check]: docs/multi-rp-verification.md
[web-rp]: docs/architecture/web-app-rp.md
[individual]: docs/detail-specs/individual-logout.md
[logout]: docs/detail-specs/logout.md
[logout-verification]: docs/logout-verification.md
[account]: docs/specs/account.md
[account-design]: docs/architecture/account.md
[account-api]: docs/detail-specs/account.md
[user-login]: docs/specs/user-login.md
[user-auth]: docs/detail-specs/user-auth.md
[user-login-ui]: docs/architecture/user-login-ui.md
[users-verification]: docs/admin-users-verification.md
[frontend-options]: docs/architecture/frontend-options.md
[options]: docs/architecture/technology-options.md
[common-ui]: docs/architecture/ui-reference.md
[product]: docs/specs/product.md
[admin-spec]: docs/specs/admin-login.md
[architecture]: docs/architecture/admin-auth.md
[contract]: docs/detail-specs/admin-auth.md
[development]: docs/development.md
[features]: docs/e2e/features/admin-login.feature
[rules]: AGENTS.md
[deployment-spec]: docs/specs/cloudflare-deployment.md
[deployment-architecture]: docs/architecture/cloudflare-deployment.md
[deployment-contract]: docs/detail-specs/cloudflare-deployment.md
[cloudflare-operations]: docs/cloudflare-operations.md
[tf-access]: infrastructure/cloudflare/README.md
[connected-apps]: ./docs/specs/connected-apps.md
[connected-design]: ./docs/architecture/connected-apps.md
<!-- /links -->
[account-email]: docs/specs/email.md

[reset]: docs/specs/password-reset.md
