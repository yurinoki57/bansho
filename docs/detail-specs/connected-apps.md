# 連携アプリ管理の詳細契約

> [画面仕様][spec]と[設計][design]に対応する本人了承済みの契約です。

## 管理API

全操作で有効な管理セッションを要求し、応答に `Cache-Control: no-store` を付けます。変更は同一Origin、対象と操作に結び付いたCSRF検証、操作IDを要求します。一般ユーザーや連携先アプリからの登録は受け付けません。

| 操作 | 入力 | 成功応答 |
| --- | --- | --- |
| GET /api/admin/apps | なし | 200。登録一覧、各登録の版、全体の版 |
| POST /api/admin/apps | 全体の版、表示名、オリジン、両方の戻り先配列 | 201。新規登録と初回のClient Secret |
| PATCH /api/admin/apps/{clientId} | 対象の版、表示名、両方の戻り先配列 | 200。更新した登録 |
| DELETE /api/admin/apps/{clientId} | 対象の版 | 204。本文なし |

公開する登録項目はClient ID、Audience、表示名、オリジン、順序付きの両方の戻り先配列、版と以下の追加項目に限ります。Secretのハッシュは返しません。変更可能な項目以外の入力を拒否します。入力不正は400、未ログインは401、操作権限やCSRFの不備は403、対象なしは404、版・一意性・上限・操作IDの競合は409、登録を読み出せないときは503とします。通信断や成功応答の喪失を未実行と断定しません。同じ操作IDでの再実行もSecretの再送も行いません。

## 登録の追加項目

GET・POST・PATCHの登録表現とPOST・PATCH入力に以下の任意項目を加えます。保存結果の照合は未設定・false・0を区別します。

- `browserContinuation` は真偽値。未設定なら無効です。
- `sessionPolicy` は整数秒の `idleSeconds`（1〜259200、必須）と `absoluteSeconds`（1〜31536000、任意）だけを持ちます。
- `defaultMaxAge` は整数秒（0〜43200）。0は毎回認証し、要求の `max_age` が優先します。

POSTでの省略は未設定です。PATCHでの省略は保持、上記3項目の明示的なnullは解除です。sessionPolicyは全体を置換します。保存と応答では未設定項目を省略します。型・範囲・未知のキーの違反は400です。

## 送受信と照合

- 一覧の応答は `{revision, apps}`、登録は `{app, clientSecret}`、編集は `{app}` です。登録の公開項目は `clientId, resourceAudience, displayName, resourceOrigin, redirectUris, postLogoutRedirectUris, version` と上記の任意項目です。移行した登録は版0で開始します。
- 確認時に `GET /api/admin/app-action?method=PATCH&clientId=対象ID` のようにHTTPメソッドと対象を指定し、応答の `csrfToken` を `X-CSRF-Token` に付けます。POSTでは対象IDを空にします。管理セッションに結び付けた10分有効のトークンを確定時に消費します。
- 更新のJSON本文は20,000バイトまでです。共通項目はUUIDの `operationId` と `expectedVersion` です。登録は一覧のrevision、編集・削除は対象のversionを送ります。登録・編集は表示名、両配列と必要な追加項目を送り、登録時だけオリジンも渡します。削除は共通項目だけです。
- 401の `SESSION_EXPIRED` と `NOT_AUTHENTICATED` は管理共通処理に渡します。503の `AUTH_UNAVAILABLE` は認証確認不能、`REGISTRY_UNAVAILABLE` は登録情報取得不能、`RESULT_UNKNOWN` は確定結果不明です。送信後の通信断・不正応答も確定結果不明として扱います。

## 保存時の制約

- 既存の複数RP検証を共用し、登録全体で8件まで、従来のv2設定換算でUTF-8の16,384バイトまでとします。移行後の空集合は初期化済みの場合だけ認めます。
- 表示名は前後の空白を除き1〜100 Unicodeコードポイントで一意とし、制御文字と不正なサロゲートを拒否します。
- オリジンは発行者と異なる正規形のHTTPSオリジンです。各配列は新規登録時に1件以上、配列内で重複不可とします。戻り先は同じオリジンの正規形の絶対URLに限定し、クエリ、フラグメント、ワイルドカード指定を拒否します。連携時は登録値との完全一致で照合します。
- 新規IDは乱数から生成し、既存のID・Audience・廃止済みIDと衝突させません。新規のブラウザー継続は無効とし、セッションポリシーは既定値を使います。編集で既存の固有設定を上書きしません。
- 初回Secretはサーバーで暗号学的乱数から生成し、既存の検証形式に従ったハッシュだけを保存します。生の値を操作記録、ログ、URL、ブラウザーの永続領域に残しません。

[spec]: ../specs/connected-apps.md
[design]: ../architecture/connected-apps.md
