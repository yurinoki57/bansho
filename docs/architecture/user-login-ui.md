# 一般ログイン画面の接続

[一般ログインの仕様][contract]と[画面仕様][login-spec]を基準とします。管理ログインとは状態・API・bootstrapを分離し、Brand、PasswordInput、資格情報の入力規則だけを共有します。外部UI依存は追加しません。

```mermaid
flowchart LR
  Browser[ブラウザー] --> GET[GET /login]
  GET --> Prepare[PrepareGeneralLogin Port / UseCase]
  Prepare --> Batch[D1: 元browser・要求・期限の確認とフォーム差替え]
  Batch --> Initial[HTML bootstrap: 検証済み対象・要求/CSRF・表示理由]
  Initial --> Entry[main: page配線]
  Entry --> View[UserLoginPage: 表示・フォーカス]
  View --> Hook[useUserLogin: 状態・排他・中断]
  Hook --> API[api: 要求と応答の検証]
  API --> POST[POST /api/user/login]
  POST --> Login[LoginGeneralUser Port / UseCase]
  Login --> DB[D1: 消費・セッション保存の確定]
  DB --> Next[固定continue経路]
  Next --> OP[標準query / form_post]
```

GETの期限切れ分類は元browser・未使用の要求・現在の登録設定を再検証し、フォームの再発行や期限延長を行いません。POSTの期限切れ分類もbrowser/CSRFが一致し未消費・未失効の要求だけに限定し、KDF後の最終DB時刻で期限を再評価します。失敗回数やセッションを増やしません。

親期限切れの表示理由は認可開始時にサーバーで確認して保存します。任意のURLフラグから作らず、親が存在しないことを期限切れと断定しません。表示用の理由を認証成功や権限付与の根拠にしません。

```mermaid
stateDiagram-v2
  [*] --> Ready: 有効な要求
  [*] --> Expired: 対応する期限切れを確認
  [*] --> Invalid: 要求不正
  [*] --> Unavailable: 確認不能
  Ready --> Submitting: 入力検証・排他
  Submitting --> Ready: 不一致 / 制限
  Submitting --> Expired: 対応する期限切れ
  Submitting --> Invalid: 要求不正
  Submitting --> Unknown: 通信失敗 / 応答不正 / 確認不能
  Submitting --> Continue: 固定nextを検証
  Unknown --> Submitting: 利用者が再入力して明示送信
  Unknown --> ResourceTop: 現在状態の確認
  Expired --> ResourceTop: 新規ログインを開始
  Unavailable --> Unavailable: GETを再確認
```

送信したパスワードは表示状態から消去し、目アイコンを非表示へ戻します。秘密値はReactの一時状態とその要求の本文だけで扱い、ブラウザー保存領域やログへ保存しません。JavaScript/ブラウザー履歴のメモリーから完全消去できるとは主張しません。遅い応答・履歴復帰・unmountでは古い結果を適用しません。

OIDCの実装状態はcompleteにし、明示的なOIDC_ENABLED=trueと固定issuer/登録/鍵が有効な場合だけ公開します。無効化・設定不正・Origin不一致はD1の前で拒否します。これは実際のデプロイの有効化や既存RPとの結合検証を意味しません。

<!-- links -->
[contract]: ../detail-specs/user-auth.md
[login-spec]: ../specs/user-login.md
<!-- /links -->
