# 番所のドキュメント

[製品仕様][specs/product]に、管理ユーザーと一般ユーザーができることをまとめています。手元で試すときは[開発環境とテスト手順][development]を参照してください。

## 機能から探す

利用者から見える動作は「仕様」、APIの入出力やデータの保存方法は「詳細」、処理の流れや判断理由は「設計」にまとめています。

| 機能 | 仕様 | 詳細 | 設計 |
| --- | --- | --- | --- |
| 管理画面へのログイン | [ログイン操作][specs/admin-login] | [管理用API][detail-specs/admin-auth] | [認証の流れ][architecture/admin-auth]・[データモデル][architecture/admin-auth-domain] |
| 一般ユーザーの管理 | [追加・編集・削除][specs/admin-users] | [ユーザー管理API][detail-specs/admin-users] | [更新処理][architecture/admin-users] |
| アプリの登録 | [連携アプリ][specs/connected-apps] | [登録API][detail-specs/connected-apps] | [登録情報の管理][architecture/connected-apps] |
| アプリの利用許可 | [許可と停止][specs/app-grants] | [認証時の判定][detail-specs/app-authorization] | [権限の管理][architecture/app-access]・[失効の反映][architecture/session-revocation] |
| 一般ユーザーのログイン | [ログインと復帰][specs/user-login]・[OpenID Connect（OIDC）の対応範囲][specs/oidc-provider] | [認証API][detail-specs/user-auth] | [認証の流れ][architecture/user-auth]・[画面][architecture/user-login-ui] |
| アカウント管理 | [アカウント情報][specs/account]・[メール登録の条件][specs/email] | [アカウントAPI][detail-specs/account] | [アカウント管理][architecture/account]・[メール確認][architecture/email] |
| パスワード再設定 | [再設定の条件][specs/password-reset] | [再設定API][detail-specs/password-reset] | [本人確認][architecture/password-reset] |
| ログアウト | [操作と対象][specs/logout]・[全体ログアウト][specs/multi-rp-logout] | [ログアウトAPI][detail-specs/logout]・[個別ログアウトAPI][detail-specs/individual-logout] | [アプリとの連携][architecture/logout] |
| Cloudflareへのデプロイ | [検証環境の範囲][specs/cloudflare-deployment] | [設定とコマンド][detail-specs/cloudflare-deployment] | [構成と運用方針][architecture/cloudflare-deployment] |

## アプリを連携する

番所は認証結果を発行する側（OpenID Provider、OP）です。利用側のアプリ（Relying Party、RP）はその結果を使ってアクセスを制御します。

- [Webアプリと番所の役割][architecture/web-app-rp]と、連携例として検討した[アプリAのセッション判定案][detail-specs/rp-session]
- [複数アプリの登録][architecture/multi-rp-registration]、[ログイン状態の共有][architecture/shared-session]、[シングルサインオン（SSO）][architecture/multi-app-sso]
- [oauth2-proxyの再試行を調べた結果と対策][architecture/oidc-rp-retry-proposal]

## 設定・移行・復旧

- Cloudflare での[デプロイ手順][operations/cloudflare-operations]、[切り戻し][operations/cloudflare-rollback]、[データの復旧][operations/cloudflare-recovery]。管理画面を Cloudflare Access で保護する場合は[Terraformの設定][../infrastructure/cloudflare/README]を参照してください。
- [oauth2-proxyの設定][operations/oidc-rp-operations]と[nginxの接続][operations/nginx-operations]
- [既存アプリの登録移行と復旧][operations/rp-registration-migration]、[アプリ利用権限の移行（0019）][operations/app-access]

## 動作を確認する

[画面操作のシナリオ][e2e/features/]には利用者の操作と期待する結果を記載しています。複数のサービスを組み合わせる場合は、次の検証手順を使います。

- [一般ユーザーの管理][verification/admin-users-verification]・[Cloudflareへのデプロイ][verification/cloudflare-verification]
- [一般ログインから保護対象まで][verification/oidc-integration-verification]・[nginxでの認証][verification/nginx-auth-verification]・[Webアプリとの連携][verification/rp-integration-verification]
- [SSO][verification/sso-verification]・[複数アプリの利用権限と失効][verification/multi-rp-verification]
- [ログアウトの検証][verification/logout-verification]・[nginx経由のログアウト][verification/nginx-logout-verification]

## 開発とレビュー

- 技術選定の記録は[バックエンド][architecture/technology-options]と[フロントエンド][architecture/frontend-options]に分かれています。構成を確認するには[ユースケースの配置][architecture/use-case-layout]と[共通UI設計][architecture/ui-reference]を参照してください。
- [開発ルール][../AGENTS]と、[文書][review-guides/documentation]・[バックエンド][review-guides/backend]・[フロントエンド][review-guides/frontend]のレビュー項目

<!-- links -->
[specs/product]: specs/product.md
[development]: development.md
[specs/admin-login]: specs/admin-login.md
[detail-specs/admin-auth]: detail-specs/admin-auth.md
[architecture/admin-auth]: architecture/admin-auth.md
[architecture/admin-auth-domain]: architecture/admin-auth-domain.md
[specs/admin-users]: specs/admin-users.md
[detail-specs/admin-users]: detail-specs/admin-users.md
[architecture/admin-users]: architecture/admin-users.md
[specs/connected-apps]: specs/connected-apps.md
[detail-specs/connected-apps]: detail-specs/connected-apps.md
[architecture/connected-apps]: architecture/connected-apps.md
[specs/app-grants]: specs/app-grants.md
[detail-specs/app-authorization]: detail-specs/app-authorization.md
[architecture/app-access]: architecture/app-access.md
[architecture/session-revocation]: architecture/session-revocation.md
[specs/user-login]: specs/user-login.md
[specs/oidc-provider]: specs/oidc-provider.md
[detail-specs/user-auth]: detail-specs/user-auth.md
[architecture/user-auth]: architecture/user-auth.md
[architecture/user-login-ui]: architecture/user-login-ui.md
[specs/account]: specs/account.md
[specs/email]: specs/email.md
[detail-specs/account]: detail-specs/account.md
[architecture/account]: architecture/account.md
[architecture/email]: architecture/email.md
[specs/password-reset]: specs/password-reset.md
[detail-specs/password-reset]: detail-specs/password-reset.md
[architecture/password-reset]: architecture/password-reset.md
[specs/logout]: specs/logout.md
[specs/multi-rp-logout]: specs/multi-rp-logout.md
[detail-specs/logout]: detail-specs/logout.md
[detail-specs/individual-logout]: detail-specs/individual-logout.md
[architecture/logout]: architecture/logout.md
[specs/cloudflare-deployment]: specs/cloudflare-deployment.md
[detail-specs/cloudflare-deployment]: detail-specs/cloudflare-deployment.md
[architecture/cloudflare-deployment]: architecture/cloudflare-deployment.md
[architecture/web-app-rp]: architecture/web-app-rp.md
[detail-specs/rp-session]: detail-specs/rp-session.md
[architecture/multi-rp-registration]: architecture/multi-rp-registration.md
[architecture/shared-session]: architecture/shared-session.md
[architecture/multi-app-sso]: architecture/multi-app-sso.md
[architecture/oidc-rp-retry-proposal]: architecture/oidc-rp-retry-proposal.md
[operations/cloudflare-operations]: operations/cloudflare-operations.md
[operations/cloudflare-rollback]: operations/cloudflare-rollback.md
[operations/cloudflare-recovery]: operations/cloudflare-recovery.md
[../infrastructure/cloudflare/README]: ../infrastructure/cloudflare/README.md
[operations/oidc-rp-operations]: operations/oidc-rp-operations.md
[operations/nginx-operations]: operations/nginx-operations.md
[operations/rp-registration-migration]: operations/rp-registration-migration.md
[operations/app-access]: operations/app-access.md
[e2e/features/]: e2e/features/
[verification/admin-users-verification]: verification/admin-users-verification.md
[verification/cloudflare-verification]: verification/cloudflare-verification.md
[verification/oidc-integration-verification]: verification/oidc-integration-verification.md
[verification/nginx-auth-verification]: verification/nginx-auth-verification.md
[verification/rp-integration-verification]: verification/rp-integration-verification.md
[verification/sso-verification]: verification/sso-verification.md
[verification/multi-rp-verification]: verification/multi-rp-verification.md
[verification/logout-verification]: verification/logout-verification.md
[verification/nginx-logout-verification]: verification/nginx-logout-verification.md
[architecture/technology-options]: architecture/technology-options.md
[architecture/frontend-options]: architecture/frontend-options.md
[architecture/use-case-layout]: architecture/use-case-layout.md
[architecture/ui-reference]: architecture/ui-reference.md
[../AGENTS]: ../AGENTS.md
[review-guides/documentation]: review-guides/documentation.md
[review-guides/backend]: review-guides/backend.md
[review-guides/frontend]: review-guides/frontend.md
<!-- /links -->
