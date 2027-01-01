# UseCaseの責務別配置

## 目的と配置

`backend/src/application/use_cases/`の直下へ責務別のサブディレクトリを1段追加し、コードの一覧から管理認証・一般ユーザーの本人確認・OIDC要求への対応・一般ユーザー管理・保守を判別できるようにします。ファイル名・クラス名・公開メソッド・Portの仕様と既存の呼び出し境界を維持します。

各行は旧配置の`use_cases/<ファイル名>`からの対応を示します。移動後もファイル名は同じです。

| 移動先（`use_cases/`からの相対パス） | 対象ファイル | 責務 |
| --- | --- | --- |
| `admin-auth/` | `create-admin.ts`、`prepare-admin-login.ts`、`login-admin.ts`、`check-admin-session.ts`、`prepare-admin-action.ts` | 初回管理ユーザー作成、管理認証・管理セッション・更新要求の保護 |
| `general-auth/` | `prepare-general-login.ts`、`login-general-user.ts` | 一般ユーザーのログイン準備とパスワードによる本人確認 |
| `oidc/` | `authorize-oidc.ts`、`continue-oidc.ts`、`exchange-oidc-code.ts`、`get-oidc-discovery.ts`、`get-oidc-jwks.ts`、`get-oidc-userinfo.ts`、`introspect-oidc-token.ts`、`check-oidc-availability.ts` | 認可要求、コード発行・交換、provider情報・公開鍵・主体情報・トークン有効性・可用性の提供 |
| `general-users/` | `create-general-user.ts`、`get-general-user.ts`、`list-general-users.ts`、`edit-general-user.ts`、`delete-general-user.ts` | 一般ユーザーの追加・参照・編集・削除 |
| `maintenance/` | `prune-auth-state.ts` | 保存された認証状態の清掃 |

```mermaid
flowchart TB
    Root["backend/src/application/use_cases/"]
    Root --> Admin["admin-auth/：管理認証（5ファイル）"]
    Root --> General["general-auth/：一般ユーザーの本人確認（2ファイル）"]
    Root --> Oidc["oidc/：OIDC要求への対応（8ファイル）"]
    Root --> Users["general-users/：一般ユーザー管理（5ファイル）"]
    Root --> Maintenance["maintenance/：保守（1ファイル）"]
```

図の矢印はディレクトリの包含関係を示し、実行時の呼び出しや依存方向は表しません。

## 分類と呼び出し境界

`ContinueOidcUseCase`は一般ログイン成功後に元の認可要求を再開し、コード発行へ進むため`oidc/`へ置きます。`PrepareAdminActionUseCase`は一般ユーザーのCRUD本体ではなく、管理セッションに対する更新要求を保護するため`admin-auth/`へ置きます。

これは探索性のための配置であり、一般認証とOIDCの既存依存を完全に分離するものではありません。UseCase間の新しい呼び出し、再export、互換ラッパーは追加しません。Service・Port・Domain・Adapter・DIを同様に分類する変更は含めません。公開境界と共通処理は[バックエンド開発ルール][backend-rules]を参照してください。

## 参照への影響

移動した21ファイル内の相対importを1段深い位置に合わせ、DIとbackendテストからのimportは移動先を参照します。テスト自体の配置・検証内容は維持します。文書のソースリンクや運用・検証スクリプトの文字列参照も含め、移動前のファイルパスを実行・参照に使わないことを確認します。

配置は本書の表で管理します。[バックエンド開発ルール][backend-rules]、[バックエンドレビューガイド][backend-review]、[開発・検証設計][development]へ配置方針と参照を反映します。[管理認証設計][admin-auth]、[一般認証・OIDC設計][user-auth]、[一般ユーザー管理設計][admin-users]からも対応する分類を辿れるようにします。既存の実行順序・信頼境界・データモデルの図の意味は維持します。

## 検証条件

全21ファイルの移動先と旧パスの残存を照合し、import更新以外で処理・仕様・依存先が変わっていないことを差分で確認します。認証・OIDC・管理操作・清掃のHTTP/CLI仕様、セッション・権限・CSRF・期限判定・永続化の効果を維持します。

固定Node.jsとlockfileを使い、[開発・検証設計][development]の全品質検査（format・文書リンク・lint・型検査・backend/frontend/operationsの全テスト・build）を実行します。配置強制テストや検査ツールは追加しません。UI変更とデプロイ・本番データ操作は含みません。

<!-- links -->
[backend-rules]: ../../backend/AGENTS.md
[backend-review]: ../review-guides/backend.md
[development]: ../development.md
[admin-auth]: ./admin-auth.md
[user-auth]: ./user-auth.md
[admin-users]: ./admin-users.md
<!-- /links -->
