# 管理ユーザーのログイン仕様とAPI

バックエンドは[技術構成の選択記録][options]に従いTypeScript＋Honoを採用します。画面は[フロントエンドの選択記録][frontend-options]に従いReact＋Viteを採用します。[管理ログイン仕様][spec]の振る舞いを、[構成・信頼境界][architecture]に沿って実現する要求・保存・拒否・障害の境界を定義します。

## 共通の要求検証

- デプロイ時に `PUBLIC_ORIGIN` をHTTPSの単一Originとして設定する。説明用の例は `https://bansho.example.com`。HostやX-Forwarded-Hostから期待Originを組み立てない。
- 管理HTML・APIは設定Originと要求URLのOriginが一致する場合だけ受理し、別ホストの入口から管理状態を取得・更新できないようにする。
- POSTはOriginヘッダーを必須とし、URLとして正規化したscheme・host・実効portを設定値と完全一致で検証する。欠落・null・複数値・不正形式を拒否し、Refererへfallbackしない。
- Sec-Fetch-Siteがある場合はsame-originだけを受理する。ヘッダー欠落でもOriginとCSRFを省かない。CORSの許可ヘッダーを返さず、cross-originのpreflightも拒否する。
- POSTは `application/json`（任意のcharset=utf-8のみ）とし、bodyはstreamの実バイト数で4096バイトを上限にする。Content-Lengthだけを信頼しない。不正UTF-8・JSON・未知フィールド・型違い・入れ子の値を拒否する。JSONはHTTP境界で一度だけ解析し、重複キーはJSON.parseの最後の値を採る規則に統一する。以後は検証済みの値だけを渡し、別のパーサーや生bodyによる再解釈を行わない。
- 同名の管理Cookieが複数ある場合は拒否し、最初または最後の値を勝手に採用しない。認証前Cookieも同様。
- ルート・メソッドを完全一致で配線し、未知の経路は404、対応しないメソッドは405とAllowを返す。GETでログインを成立させない。

## 画面の配信と起動

Honoは外部のmodule scriptとCSSを参照するHTMLを返し、Reactはマウント先へ描画する。Reactのサーバー描画とhydrationは行わない。公開するbuild成果物は/assets/のJS/CSSだけとし、SPA fallbackを使用しない。ViteのライブラリbuildでJS/CSSの入口名を固定し、入口にはno-cacheを付ける。Static Assetsの条件付き再検証による304は、本文なしでvalidatorを保持して返す。304ではContent-Typeの省略を許すが、200はJS/CSSのMIME検証を必須とし、HTMLや未知経路を公開しない。内部chunkにhashを付けても、公開物に認証状態や個人データを入れない。ブラウザー初期値の検証が失敗した場合は認証処理を始めず、画面の再表示を案内する。

## HTTP経路

| メソッド・経路 | 要求 | 成功 | 拒否・障害 |
| --- | --- | --- | --- |
| GET /admin/login | 管理Cookie、任意の認証前Cookie | 有効管理ログインなら302 /admin。未認証なら要求を保存しHTML 200 | DB等の確認不能は503。保存失敗では使用可能な要求情報を返さない |
| POST /api/admin/login | Origin、認証前Cookie、下記JSON | 200 JSONと管理Cookie。nextは固定の/admin | 下記のエラー表。成功以外で管理Cookieを発行しない |
| GET /admin | 管理Cookie | 状態確認・最終利用更新後に管理HTML 200 | 未認証等は302 /admin/login。既知の期限切れは固定のreason=expiredを付ける。確認不能は503 HTML |
| GET /api/admin/session | 管理Cookie | 200 JSON `{"authenticated":true,"kind":"admin"}` | 無効401。確認不能503。転送しない |
| GET /assets/... | 公開build成果物の厳密な経路 | 200でJS/CSS、条件付き再検証で304 | 存在しないファイル・HTML別名は404 |

ログインJSONは `userId`、`password`、`requestId`、`csrfToken` の4つの文字列だけを必須とします。成功は `{"next":"/admin"}`。任意のreturn_toや転送先を受け付けません。ブラウザー側は成功応答を検証してから固定の管理画面へ通常のページ遷移を行います。fetchのPOSTへHTMLの303を返す構成にはしません。

エラーは `{"error":{"code":"..."}}` だけを返し、表示文言は画面側で仕様の案内へ変換します。フィールドエラーだけ `fields` にuserId・passwordとrequired・formatの列挙値を許可します。例外文・照合対象・ハッシュ・SQLを返しません。

| status | code | 条件と再操作 |
| --- | --- | --- |
| 400 | INVALID_INPUT | 形式・入力規則不正。未入力だけ欄別案内とし、形式・長さの違反は資格情報不一致と同じ表示 |
| 401 | INVALID_CREDENTIALS | ID不存在と不一致を区別しない。期限内の同じ要求で再入力可能 |
| 403 | INVALID_REQUEST | Origin・CSRF・Cookie・要求IDの不正、期限切れ・使用済み。画面を開き直す |
| 413 | BODY_TOO_LARGE | body上限超過。認証しない |
| 415 | UNSUPPORTED_MEDIA_TYPE | JSON以外。認証しない |
| 429 | LOGIN_LIMITED | 5回目の失敗・制限中。Retry-Afterに解除までの秒数を切り上げて返す。計数・解除時刻を延長しない |
| 503 | AUTH_UNAVAILABLE | KDF混雑・DB障害・保存結果不明。自動再送せず、時間をおいて利用者が再操作 |

管理状態APIの401はNOT_AUTHENTICATED、期限切れレコードを確認できた場合はSESSION_EXPIREDとします。管理Cookieがなくなった場合は期限切れと断定しません。HTMLの `reason=expired` は案内だけを選び、認証根拠・任意の転送先・画面への生文字列として使いません。DB障害のHTMLは確認できない旨と同じ経路への再試行を表示し、ログインを強制しません。

## 応答・ブラウザー保存

- 管理HTML・認証APIは `Cache-Control: no-store`。認証判定にCDN・Worker Cacheを使わない。画面をbfcacheから再表示した際は一旦管理内容を隠して状態APIで確認し、成功時だけ表示する。
- Reactの起動用scriptのnonce属性に同じ応答のスタイル用nonceを渡す。script-srcは変更しない。
- HTMLには `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'nonce-{応答ごとの乱数}'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff` を返す。inline script・inline event handler・外部フォント・外部JSを使わない。
- HTMLの動的値は属性・本文それぞれの文脈でエスケープし、ブラウザー側の案内はReactのテキストとして表示し、dangerouslySetInnerHTMLを使わない。HTML入口のマウント要素へdata-page、data-request-id、data-csrf-token、data-reasonの定義済み属性だけを渡す。起動時に値を検証してからReactのPropsへ渡す。CSRFと要求IDはメモリー内で扱い、URL・localStorage・sessionStorageへ保存しない。
- Cookie属性は以下の表を基準にする。正式CookieのMax-Ageは発行時の43200秒で固定し、最終利用更新で再発行・延長しない。サーバー期限が常に優先する。

| 用途 | 名前 | 値・属性 |
| --- | --- | --- |
| 管理セッション | __Host-bansho_admin_session | 32バイトの暗号用乱数。Base64url・paddingなし43文字。Secure・HttpOnly・SameSite=Lax・Path=/・Domainなし・Max-Age=43200 |
| 認証前ブラウザー識別 | __Host-bansho_admin_login | 独立の32バイト乱数・43文字。Secure・HttpOnly・SameSite=Lax・Path=/・Domainなし・Max-Age=600 |

値の比較・検索前に、長さ・アルファベット・復号後32バイト・正準符号化を検証します。DBには乱数そのものではなくSHA-256の小文字hex（64文字）だけを保存します。要求ID・CSRFも独立の32バイト乱数で同じ符号化・ハッシュ保存とし、値を用途間で流用しません。高速ハッシュを使うのは推測困難な乱数です。パスワードの保存方式とは分けます。

## 入力とパスワードレコード

- IDは仕様のASCII範囲を検証してからASCII小文字化し、照合・保存・試行計数のキーに使う。Unicodeのcase foldingやtrimは行わない。
- パスワードはUnicodeコードポイントで15〜128。サロゲートの不正な並びとUnicode General Category Ccを拒否し、空白は保持する。NFC等の正規化なしでUTF-8へ符号化する。UIとサーバーで同じ規則を検証し、HTML maxlengthのUTF-16単位だけに依存しない。
- 保存表現はversion=1、algorithm=scrypt、選択した固定プリセットのN/r/p、salt=16バイト、derivedKey=32バイトを構造化して保存する。saltとderivedKeyはpaddingなしBase64url。[用途別KDF設定][auth-architecture]に従い、standard-v1は32768/8/3、ローカル隔離専用test-light-v1は1024/8/1とする。入力レコードから任意のコストを実行せず、選択中のプリセットと完全一致するversion・値・長さだけを受理する。不一致はAUTH_UNAVAILABLEとし、設定変更による既存記録の自動変換・削除・弱化を行わない。
- NodeとWorkersで同じUTF-8バイト列とパラメーターを使い、derivedKeyは固定長のtimingSafeEqualで比較する。不存在IDには同じパラメーターのダミーレコードで照合する。ダミー計算が一致しても、アカウントが存在しなければ成功しない。
- パスワード・生トークンの保持時間を操作中に限定し、可能なバッファは使用後に消去する。JSの文字列やGCによる完全消去を保証するとは記載しない。

## 保存制約

管理ユーザーのsingleton_slotはCHECKで1に固定し、内部IDと正規化IDはUNIQUEとする。管理セッションのadmin_idは内部IDへの外部キーとし、親が存在しなければ保存しない。各hashは長さ・小文字hex、時刻は非負整数、絶対期限は作成時刻+43200000、要求期限は作成時刻+600000をCHECKする。セッションの最終利用は作成以上・絶対期限未満とする。失敗行には(user_id_normalised, failed_at_ms)、要求にはbrowser_hashとexpires_at_ms、セッションには期限の索引を設ける。AUTH_DECISIONのoutcomeは仕様の列挙値だけを許可する。マイグレーションとAdapterの入出力検証を両方用い、保存済みデータも型注釈だけで信頼しない。

## 認証前要求の発行・消費

GETで有効な管理ログインを確認した場合は新しい要求を作らず、最終利用を更新して302を返します。未認証なら、未期限切れ要求に紐づく認証前Cookieを再利用し、なければ新しいCookie値を生成します。要求IDとCSRFは画面ごとに新しく生成し、そのブラウザーハッシュと10分期限へ結び付けて保存します。保存成功後だけHTMLを返します。Cookie保持を更新しても個別要求の期限は延長しません。

初回にCookieのない複数タブを同時に開いた場合、最後に保存されたCookieと合わない画面はINVALID_REQUESTになり、開き直しを案内します。同じ認証前Cookieを持つ複数の有効要求は独立です。同じ管理ユーザーへのログインはそれぞれ成功可能とし、同じ要求IDでの成功だけを1回に制限します。Cookie値は認証成功後も期限まで残し、対応する要求だけを消費します。正式セッションへの昇格・値の流用はしません。

## D1確定処理と競合

Domainの入力・要求・試行制限・セッションの規則と保存側の条件は[Domain設計][domain-design]で対応づけます。事前取得は要求・制限・資格情報・DB時刻の検証済み値を返し、ApplicationがDomainで判定します。保存時の再検証・固定batchの順序と外部応答の仕様は以下のとおり維持します。

D1は[batch全体の原子性][d1-api]を利用します。Applicationは事前取得→KDF→確定Port呼び出しの順に進め、確定Portは次の固定batchを1回で送信します。対話的なBEGIN・外部KDF待ちをD1トランザクションの内部へ置きません。

1. 新規のoperation_idでAUTH_DECISION行を1件作る。DB内で現在時刻を1回採り、要求のハッシュ3種・期限、最新のblocked_until、資格情報レコードの同一性を再検証し、INVALID_REQUEST・LOGIN_LIMITED・INVALID_CREDENTIALS・SUCCESS・AUTH_UNAVAILABLEの結果を決める。5回目の不一致はLOGIN_LIMITEDとし、失敗計数を行うフラグも保持する。KDFに用いた資格情報が変わった・消えた場合はAUTH_UNAVAILABLEとし、照合結果を流用しない。
2. SUCCESSの判断行がある場合だけ、新規token_hashの管理セッションをINSERTする。作成・絶対期限・最終利用は判断時刻から設定する。
3. 同じSUCCESSの場合だけ、対応する認証前要求をDELETEし、対象IDの失敗行と制限行をDELETEする。
4. 不一致の計数フラグがある場合だけ、失敗行を1件INSERTする。対象は `now - 300000 < failed_at <= now` の直近失敗で、5回目ならblocked_untilをnow+300000とする。制限中・要求不正・障害ではINSERTも解除延長もしない。
5. 判断結果・必要な解除時刻をSELECTして呼び出し側の結果に含める。
6. このoperation_idのAUTH_DECISION行をDELETEする。

すべての更新はoperation_idに対応する同じ判断行を条件にし、0件更新を外側で見てから別の操作を成功扱いする実装を避けます。途中のSQL失敗は判断行も含めてrollbackされます。SUCCESSのセッションINSERTが失敗した場合も要求を消費しません。DB側での直列順序により、同じ要求の後続batchは未消費条件を満たせず、別要求の並行失敗も5回目の制限を見落としません。この成立はworkerd・実D1接続を使う自動テストで検証する条件であり、設計文書だけで実証したものではありません。

AUTH_DECISIONのoutcome・失敗計数フラグ・内部ID・セッションhash・制限時刻・判断時刻はAdapterの作業データとし、生パスワード・生セッション・CSRFの元値を保存しません。operation_idは外部から受け取らず乱数UUIDで生成します。

### 時刻とセッション確認

DBのUnix時刻をミリ秒整数として使用します。事前の画面判定やKDF前チェックにWorker時刻を使っても、許可の確定はDB時刻で再判定します。

管理状態確認は単一の条件付きUPDATEとRETURNINGで、管理ユーザーの存在・token_hash・絶対期限・無操作期限を同時に検証し、last_used_atを現在値との大きい方へ更新します。該当なしなら許可しません。必要な拒否理由を得るSELECTは、許可への判定変更に使いません。セッション検証を成功した通信だけが利用時刻を進めます。

### 結果不明

DBエラーは確定したrollbackと応答消失による不明を区別します。成功が確認できなければ管理Cookieを新規発行せず、同じPOSTを自動再送しません。commit後にCookie応答が失われたセッションは到達できないレコードとして期限まで残り得ます。ブラウザーがCookieを受信済みなら再アクセスで有効性を検証できます。未受信なら画面を開き直して新しい要求で再認証します。生セッション値をDBから取り出して再発行する結果照会機能は設けません。

## 初回作成コマンド

コマンドは対話端末でユーザーID・パスワードと確認入力を受けます。パスワードはエコーせず、引数・環境変数・一時ファイル・shell履歴から渡しません。キャンセル・入力不一致・形式不正では保存しません。共有作成ユースケースが検証・KDF・UUID作成を行い、保存Portがsingleton制約付きでINSERTします。既存行をUPDATE・REPLACEしません。

ローカルはWranglerの[getPlatformProxy][wrangler-api]をremoteBindings=falseで使い、開発サーバーと明示した同じローカル保存先を使います。終了時にdisposeします。remoteは[D1 REST API][d1-rest]のパラメーター付きINSERTを使う専用Adapterとし、接続先の環境名・account・DB IDを事前に確認します。API tokenは必要なD1権限のみに限定し、環境別の保護された設定から読み込みます。パスワードは端末内でハッシュ化し、remoteへ送るのはハッシュ化済みのレコードです。

本番のアカウント作成・DB変更は別の明示許可を必要とします。remote選択が省略された場合に本番へ接続する既定値を作りません。応答不明では自動再INSERTせず、同じbootstrap_operation_idと内部IDを照合して成功・競合・確認不能を表示します。照合は元のINSERTを繰り返さずSELECTだけで行い、同じIDの別の操作を成功と読み替えません。成功時は資格情報を出力せず、終了コード0。入力不正2、既存管理ユーザーとの競合3、保存失敗・確認不能1とします。

## 削除・保全・ログ

- 期限切れ要求・セッションと5分窓外の失敗行、解除済み制限行を1日1回のscheduled入口から削除する。認証前要求は10分、正式セッションは絶対期限または無操作期限の早い方を基準にする。掃除失敗でも認証時の拒否を変えない。
- 現在時刻が要求・セッションの作成時刻やセッションの最終利用時刻より前ならAUTH_UNAVAILABLEとして許可・利用時刻更新を行わない。時刻の逆行を理由に期限を延ばさず、テストでは時刻の境界と逆行を明示して扱う。削除は期限切れ条件をSQL内でも評価し、利用更新と競合して有効なセッションを削除しない。
- SQLマイグレーションは通常の作成・ログイン処理と分ける。D1 Time Travel等の保全手段を使用し、[公式の復旧特性][d1-backup]を確認する。DB復旧時はアカウントを維持しつつ、セッション・認証前状態・制限状態を全削除してからサービスを再開し、過去のログインを復活させない。実行・復旧訓練は検証環境で確認し、本番復旧は別途承認する。
- ログはサーバー生成の追跡ID・経路の定型名・結果種別・時間だけとし、body・Cookie・Authorization・userId・DBパラメーター・ハッシュ・例外の生文字列を出力しない。追跡IDは認証前要求IDと分ける。プラットフォームのリクエストログにも秘密情報を含むURLを作らない。

<!-- links -->
[domain-design]: ../architecture/admin-auth-domain.md
[frontend-options]: ../architecture/frontend-options.md
[options]: ../architecture/technology-options.md
[spec]: ../specs/admin-login.md
[architecture]: ../architecture/admin-auth.md
[d1-api]: https://developers.cloudflare.com/d1/worker-api/d1-database/
[wrangler-api]: https://developers.cloudflare.com/workers/wrangler/api/
[d1-rest]: https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/
[d1-backup]: https://developers.cloudflare.com/d1/reference/time-travel/
[auth-architecture]: ../architecture/admin-auth.md
<!-- /links -->
