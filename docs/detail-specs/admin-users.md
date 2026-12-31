# 一般ユーザー管理のAPI・保存契約

> 本人了承済みの契約です。実装の有無は、この契約への記載だけでは示しません。

利用者向け動作は[管理仕様][spec]、責務と図は[設計][architecture]を正本とします。[既存の管理認証契約][auth]のOrigin・Cookie・HTTP本文・エラー秘匿・no-store等を引き継ぎ、ログイン前のCSRFとログイン済みの更新用CSRFは分けます。

利用権限の参照・更新は[アプリ利用権限の管理と移行][access]を参照します。

## 入力と表現

- userIdは既存LoginIdの生成規則を再利用します。保存・応答は小文字の正規化済み値です。
- displayNameは不正サロゲート、Unicode General Category CcおよびU+2028/U+2029を先に拒否し、ECMAScript String.prototype.trimの対象を前後から除去します。その後のUnicodeコードポイント数を1〜100とし、Unicode正規化は行いません。
- passwordは既存InputPasswordとKDFを使います。標準・ローカル隔離用のプリセット条件を変更せず、平文や独自形式を保存しません。
- 一般ユーザーの参照DTOは `{id, userId, displayName, version}` のみ。idは不変のUUID、versionは1以上の安全な整数です。パスワード記録、操作用作業行、管理セッション・CSRFハッシュは公開しません。
- 外部JSONはunknownから検証し、未知項目・入れ子・型違いを拒否します。JSON本文上限4096バイト、重複キーとUTF-8の扱いは既存契約と同じです。変更しないパスワードを編集要求へ含めません。

## HTTP経路

| メソッド・経路 | 要求 | 成功 |
| --- | --- | --- |
| GET /api/admin/users | 管理Cookie | 200 `{users:[参照DTO...]}`。userIdのASCII昇順、0件は空配列 |
| GET /api/admin/users/:id | 管理Cookie、不変UUID | 200 `{user:参照DTO}`。編集・削除の対象確認で共用 |
| GET /api/admin/action-token | 管理Cookie | 200 `{csrfToken, expiresAt}`。更新用の独立トークンを新規発行 |
| POST /api/admin/users | 管理Cookie、X-CSRF-Token、JSON `{userId,displayName,password}` | 201 `{user:参照DTO}` |
| PATCH /api/admin/users/:id | 管理Cookie、X-CSRF-Token、JSON `{userId,displayName,expectedVersion}` | 200 `{user:参照DTO}` |
| DELETE /api/admin/users/:id | 管理Cookie、X-CSRF-Token、JSON `{expectedVersion}` | 204、本文なし |

更新経路はOriginを必須にし、既存の厳密な送信元検証・対応経路とmethodの完全一致を適用します。GETではアカウントの追加・編集・削除を実行しません。更新用トークンは新規のCookieやURL引数へ入れず、X-CSRF-Tokenで受け渡します。

読取りとトークン発行も要求URLのOrigin、重複Cookie、存在する場合のSec-Fetch-Siteを検証し、管理セッションの有効性をサーバーで確認します。許可した取得では最終利用時刻を更新します。CORSは許可せず、トークンをcross-originで取得できる経路を作りません。APIの401・503をHTML転送へ置き換えません。

## エラー

エラー形式は既存と同じ `{error:{code}}` とし、入力エラーだけfieldsにuserId・displayName・passwordとrequired・formatを許可します。内部例外・SQL・アカウント存在の無関係な情報や秘密値は返しません。

| status | code | 意味 |
| --- | --- | --- |
| 400 | INVALID_INPUT | 入力・版・UUID等の形式不正。更新しない |
| 401 | NOT_AUTHENTICATED / SESSION_EXPIRED | 管理認証を満たさない。既知の期限切れだけ区別 |
| 403 | INVALID_REQUEST | Origin・Fetch Metadata・CSRF等の不正、更新用トークンの期限切れ・使用済み |
| 404 | USER_NOT_FOUND | 指定した内部UUIDの一般ユーザーが存在しない |
| 409 | USER_ID_CONFLICT | 一般ユーザーの正規化IDが重複 |
| 409 | VERSION_CONFLICT | 対象はあるが取得時の版と一致しない |
| 413 / 415 | BODY_TOO_LARGE / UNSUPPORTED_MEDIA_TYPE | 既存本文契約への違反 |
| 503 | AUTH_UNAVAILABLE | 保存要求を送る前のDB取得・認証確認・KDF等が処理不能 |
| 503 | RESULT_UNKNOWN | 保存要求を送った後、確定結果を確認できない。応答消失も含み自動再送しない |

通信断や契約に合わない成功応答も、フロントエンドでは結果不明として扱います。DBのエラー応答だけを根拠に、必ずrollbackしたと断定しません。APIから明確な入力不正・重複・競合を返す場合は、その結果がDB内の判断として確認されたものとします。

## 更新用CSRF

- 各フォームの開始時に、独立した32バイト乱数を正準Base64url・paddingなし43文字で発行します。DBにはSHA-256の小文字hexだけを保存し、発行時の管理セッションの保存用ハッシュへ結び付けます。
- 作成から10分有効で、管理セッション自体の期限も毎回検証します。複数タブ・フォームは独立トークンを持ち、別タブの発行で既存トークンを無効にしません。
- 保存が確認できた場合だけ元値を返し、フロントエンドのメモリー内で保持します。URL・localStorage・sessionStorage・ログへ入れません。no-storeと既存CSPを維持します。
- 更新成功時だけアカウント変更と同じbatchで消費します。不正入力・ID重複・競合・対象消失では更新も消費も行いません。期限は延長しません。
- 同じトークンの同時成功を1回に制限します。入力修正後の明示的な再操作では期限内の未消費トークンを使えます。結果不明の後は再送せず、現在状態を読み直し、画面の開き直しで新しいトークンを取得します。
- 期限切れトークンはscheduledの掃除へ加えますが、認証・更新時には掃除を待たず拒否します。管理セッション削除時にも対応トークンを削除します。

## 保存構造

| 表・状態 | 主な項目・制約 |
| --- | --- |
| general_user | internal_idをPK、user_id_normalisedをUNIQUE、display_name、password_record、version、created_at_ms。管理ユーザー表と分離 |
| admin_action_token | token_hashをPK、admin_sessionのtoken_hashへの外部キー、created_at_ms、expires_at_ms。セッション削除でCASCADE |
| admin_user_mutation_decision | operation_idをPK、操作種別・対象内部ID・結果種別等の一時判断。固定batch内で作成・取得・削除 |

内部ID・正規化ID・版・期限等にはDBでも可能な制約を設け、入力規則はDomainの生成・復元で検証します。password_recordは既存の保存形式です。新規追加はversion=1、編集成功でversionを1増加させ、内部ID・資格情報・作成時刻を維持します。値が同じ保存も版を進め、古い版の操作を成功扱いにしません。

管理ユーザーの同名IDと一般ユーザーのIDは競合しません。削除は一般ユーザー表の内部UUIDを条件とし、管理アカウントを対象にできないPort・SQLにします。編集・削除のexpectedVersionを最新行に対して比較し、0件更新をそのまま成功へ変換しません。版が安全な整数の範囲を超える場合は更新せず処理不能とします。

既存migrationは書き換えず、追加migrationを使います。新規DBと既存管理アカウント・セッションを持つDBの双方で検証し、認証状態を初期化しません。今回一般セッション表は作りません。

表・migrationの一覧を照合する既存の配備・復旧補助も、対応する表を導入する実装で整合させます。復旧の契約では管理・一般ユーザーのアカウントを維持し、更新用CSRF等の派生状態は認証状態と同様に消去する扱いに揃えます。この設計作業で復旧や実配備は実行しません。

## 保存時の再検証と原子性

1. HTTP境界で送信元・形式を確認し、Applicationが保存状態を取得してDomainで要求・権限・入力・版の候補を判断します。追加では必要なKDFを行います。
2. 確定時のDB時刻で、管理アカウントの存在、管理セッションの有効性、更新用トークンの対応・期限・未消費を再検証します。入力に含まれる権限フラグを信用しません。
3. 最新の一般ユーザーの存在・版・ID一意性を検証し、同じ固定batchで判断行を作ります。アカウント変更・成功時のトークン消費・成功時の管理セッション利用時刻更新を、同じ判断行に基づいて行います。
4. 結果を取得し、判断行を削除してbatchを確定します。Applicationは保存結果を確認できた場合だけ成功を返します。

更新操作の事前認証確認は読み取りに留め、拒否された更新要求から利用期限を延ばしません。取得時やKDF開始時に有効でも、確定時に期限切れ・アカウント消失・トークン消費済みなら更新しません。DB時刻の逆行は確認不能として拒否します。一般ユーザーの変更、トークン消費、利用更新の片方だけをcommitしません。

Domainの判断とSQL条件の対応を設計・比較テストで維持します。D1の固定batchを使い、KDF中の対話的トランザクションや、事前取得結果を使った無条件更新は行いません。

本契約では更新の自動再送・永続的な操作結果照会API・冪等性キーによる再実行を導入しません。operation_idは固定batch内の判断を結び付けるサーバー生成UUIDであり、クライアントの再送キーや成功receiptではありません。結果不明後に一覧・対象を取得しても、直前操作の実行者や成功を証明したことにはなりません。

## 一般ログインとのデータ契約

一般ユーザーの将来のログイン・セッションはinternal_idへ関連付けます。ID変更は同じUUID・資格情報を保ちます。削除後に同じIDを再利用しても別UUIDであり、以前の認証状態を引き継ぎません。

一般認証を実装するときは、確認ごとに一般ユーザーの存在とセッション期限を検証し、削除済みなら拒否します。一般セッション表の外部キー・削除伝播と認証経路をその実装で確認します。今回の削除検証は一覧・対象取得・保存状態と管理認証の分離までであり、未実装の一般ログイン失効を確認済みとはしません。

<!-- links -->
[access]: ../architecture/app-access.md
[spec]: ../specs/admin-users.md
[architecture]: ../architecture/admin-users.md
[auth]: ./admin-auth.md
<!-- /links -->
