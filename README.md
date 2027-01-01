# 番所（Bansho）

番所は、認証と認可の仕組みを学ぶために開発している OpenID Connect（OIDC）Provider です。**開発中のため、本番環境での利用は推奨しません。** 動作確認には架空のアカウントと隔離したデータを使ってください。

管理画面で一般ユーザーや連携アプリを登録し、ユーザーごとにアプリの利用を許可できます。一般ユーザーはIDとパスワードでログインし、許可されたアプリを利用できます。パスキーや多要素認証は今後の構想です。

[MIT License][license]のもとで、個人・法人を問わず商用でも利用できます。

## ドキュメント

- [機能別の仕様・設計・検証手順][docs]から、ログインやアプリ連携など、関心のある機能を選べます。
- [製品仕様][product]には、管理ユーザーと一般ユーザーができること、利用時の制約をまとめています。
- 開発に参加する場合は、[開発ルール][rules]と[開発環境・テスト手順][development]を確認してください。

## ローカルで試す

Git と Node.js 26.13.1（`.nvmrc`）、同梱の npm を用意し、リポジトリのルートで `npm ci` を実行してください。依存パッケージの取得にはネットワーク接続が必要です。ローカルの[品質チェック][development]には Cloudflare アカウントや実際の鍵、開発用の HTTPS 設定は不要です。

### 管理画面を試す

1. [接続設定の例][example]をルートの `.development.local.json` にコピーし、権限を `600` にします。`publicOrigin` を自分の開発用HTTPS Originに変更します。例のドメインはそのまま利用できません。
2. [開発用HTTPSとリバースプロキシ][development]に従い、名前解決、ブラウザーが信頼する証明書、同じ端末の `http://127.0.0.1:8787` への転送を設定します。
3. 新しい検証環境で以下を実行します。初回管理ユーザーは対話で作成します。作成済みなら2行目を省略してください。

```sh
npm run db:migrate:local
npm run admin:create -- --local
npm run dev
```

設定したHTTPS Originの `/admin/login` を開きます。ローカルD1を使用します。外部アプリとのログインには別途RPの設定が必要です。Cloudflareへのデプロイには利用者自身のアカウントと設定が必要です。

### 既存環境を更新する場合

移行 0019 で一般ユーザーの既存のログインが終了します。[移行手順][access]に従って受付を止め、ユーザーごとに利用を許可するアプリを確認してください。

一般ユーザーのログアウトを有効にする場合は、番所と連携アプリの両方で設定が必要です。設定後は `/bansho/logout` から対象を確認し、[ログアウトの動作][logout]を検証してください。

## ライセンス

番所の作者が作成したソースコード、文書、図には [MIT License][license] を適用します。利用、改変、再配布、販売ができます。複製物やソフトウェアの重要な部分には、著作権表示と許諾文を含めてください。番所は無保証で提供されます。

依存パッケージや外部ツールなど第三者の著作物には、それぞれのライセンスが適用されます。依存パッケージを含むビルド成果物を再配布する場合は、各ライセンスの条件も確認してください。

<!-- links -->
[license]: LICENSE
[example]: development.example.json
[docs]: docs/README.md
[product]: docs/specs/product.md
[development]: docs/development.md
[access]: docs/operations/app-access.md
[logout]: docs/verification/logout-verification.md
[rules]: AGENTS.md
<!-- /links -->
