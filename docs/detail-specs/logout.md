# ログアウトの詳細仕様

> 採用方式・数値・API・保存の仕様と対象範囲の実装開始は本人了承済みです。実装済みの保証ではありません。[構成と選択理由][architecture]、[利用者向け仕様][spec]を参照します。

## 共通境界

期待Originは固定PUBLIC_ORIGINまたは登録resourceOriginから取得し、Host・転送ヘッダー・入力URLから生成しません。応答はno-store、Referrer-Policy: no-referrerとし、HTMLへ資格情報や生のCookieを埋め込みません。nonce付きCSP、frame-ancestors 'none'、form-actionの固定先を適用します。

画面の明示実行は同一Origin、区分専用Cookie、対象に結び付いた独立CSRFをすべて検証します。Cookie重複、JSON重複・未知項目、不正UTF-8を拒否します。画面用JSONはUTF-8で8KiB、GET queryと標準formは16KiBまでとします。超過413、Content-Type不正415、未対応methodは405とAllowです。機械APIのBasic認証とブラウザーCSRFは別の境界です。

## 標準Logout Endpoint

パスは/oidc/logoutです。[RP-Initiated Logout 1.0][standard]に従い、GET queryとPOST application/x-www-form-urlencodedの双方を受けます。ここへの到達だけでは親セッションを終了しません。要求を検証し、対象を確認する画面を準備します。実行は同一Originの画面用APIへ分けます。

| パラメーター | 仕様 |
| --- | --- |
| id_token_hint | 任意。提供時は番所が発行したRS256署名、issuer・audience・claimsを検証。exp超過だけで一律拒否せず、現在または直近の対象セッションとの対応を調べる。別対象のhintで現在のログインを自動終了しない |
| client_id | 任意。提供時は登録clientに一致。hintとの併記ではaudienceとの一致を必須とする |
| post_logout_redirect_uri | 任意。ログアウト用の事前登録URIとの完全一致だけを受理し、不正時は転送しない。hintなしでは登録clientと現在のOP／準備対象の対応を確認してから転送を許可する |
| state | 任意。1〜512 UTF-8バイト、制御文字なし。指定された場合だけ登録戻り先へ同じ値を返す。終了成功やclient認証の証拠にはしない |
| logout_hint / ui_locales | 任意。総サイズ内で受理するが、追加の対象指定・言語切替へ使用しない。本人確認と画面上の現在対象を優先する |

登録の選択はclient_idまたは署名を確認したhintの単一audで行い、両方あれば一致を要求します。指定がない場合は番所内の確認に限定し、RPへ転送しません。標準要求の短期保管と操作に登録の照合値を保持し、復元・確認・取消・終了・照会・完了で変更済みの登録を拒否します。RPの準備には同じ登録・対象のAccess Tokenの記録を要求します。同じ親を終了すると他RPを含む派生コードとトークンが失効します。別の親と各RPのローカルCookieは対象外です。

標準POSTが別Originから来た場合、SameSite=Laxの一般Cookieが送られないことを前提にします。POST入力の検証後、独立した短命の要求とブラウザー結び付けを保存して303で同じOPの確認用GETへ移し、そこで現在の一般Cookieを確認します。CookieがないPOSTを未認証確定や、hintだけによる自動終了へ読み替えません。303先のURLにhint・Cookie・操作証明を載せません。GET queryも同じ短期保管を経由し、確認先は/oidc/logout/confirm?request=<UUID>です。要求UUID単独は復元能力を持たず、独立32バイトの__Host-bansho_logout_request_<UUID>（Secure/HttpOnly/SameSite=Lax/Path=/、Domainなし、600秒）を照合します。同時8件を超える場合は新しい要求のCookieだけを破棄し、既存操作を追い出しません。standard_logout_requestへUUID・証明SHA-256・封印パラメーター・D1時計の作成/10分後の期限を保存します。パラメーターはAES-GCM（96bit乱数IV、要求UUIDをAAD）で暗号化し、鍵は検証済みの稼働中署名秘密鍵から用途ラベル付きSHA-256で導出します。生のhint/state/証明を保存せず、鍵更新中の未消費要求は失効して入口から再確認します。DELETE RETURNINGで証明と期限を満たす行だけを一度消費し、再利用・時刻逆行・暗号検証不能を拒否します。定期清掃は期限後、復旧時は他の派生認証状態とともに破棄します。

既知項目の重複・不正な符号化を拒否します。未知の拡張項目は総サイズ内で無視し、HTML・設定・終了対象へ渡しません。戻り先検証に失敗したらOP内のエラー案内だけとし、入力先へのエラー転送もしません。hintなし、対象不一致の場合は標準の明示確認を省略せず、不一致の対象を終了する選択肢は提供しません。

番所と連携する第1者RPはID TokenをURLへ載せず、client_id・固定post_logout_redirect_uri・stateでOPへ案内し、Cookieとサーバー側の準備対象を一致させる方式とします。一般の標準要求と第1者の操作証明を分け、標準endpoint自体に独自stateを必須としません。RP連携なしのOP単独終了は「OP終了」として扱い、RP終了まで確認済みとは表示しません。

署名済みhintと親一般セッションを正確に関連付けるため、新規ID Tokenには標準のsid claim（親一般セッション内部ID）を追加します。既存のsidなしhintはsubだけで対象セッションを決めず、現在の一般Cookieに基づく明示確認へ限定します。直近の終了対象と鍵の照合期間は下記の結果保持期限内とし、それより古い／検証不能なhintは拒否します。ID Tokenの期限・鍵保持期間と合わせて受理範囲を検査し、古い鍵が無い場合に署名未確認で受理しません。

## 登録設定とDiscovery

OIDC_LOGOUT_ENABLEDはtrue/false、未指定falseです。OIDC自体の有効化・固定issuer・公開準備の成立を前提とします。OIDC_CONFIGへpostLogoutRedirectUrisを任意追加し、ログアウト有効時だけresourceOrigin内の正準HTTPS URIを1件以上（userinfo・query・fragmentなし、重複不可、独自の準備APIは先頭を選択） を要求します。旧設定のログイン動作は維持します。認可codeのredirectUriと用途を分けます。

公開準備が整った場合だけDiscoveryへend_session_endpoint=issuer＋/oidc/logout、claims_supportedへsidを追加します。Front／Back-Channelの対応metadataは広告しません。標準機能表・登録検査・起動前metadata照合・デプロイ設定生成の期待値を同じ変更で揃えます。設計案だけの段階では既存metadataや対応表の実装事実を変更しません。

## 第1者RPの接続補助API

以下は標準ログアウト仕様の一部とは呼ばない、固定RP/nginxの接続仕様です。OPの固定TLS中継経路へ追加し、client_secret_basicを要求します。パス・methodを完全一致で許可し、再送・3xx追従をしません。ブラウザーからは呼びません。

| 操作 | 入力と結果 |
| --- | --- |
| POST /oidc/logout/requests | 現在のRP authから得たAccess Token。client・audience・親セッションを確認し、対象を束縛した操作ID、独立32バイトのstate・操作証明を一度返す。RP/nginxは証明を専用Cookieへ保存する |
| POST /oidc/logout/status | 操作ID・操作証明、必要時に現在RPのAccess Token。clientと操作証明を照合し、OP対象終了済み／未実行／取消済み／対象変更／確認不能と、RP対象一致を返す。任意のsessionやsubの照会には使えない |
| POST /oidc/logout/complete | 同じ操作ID・証明。nginxが新しい要求でRP Cookieの欠落と内部authの未認証を確認した結果を受け、対象OPの終了を再検証して完了を記録する。別の操作を再実行しない |

32バイト乱数は正準Base64url 43文字です。state・操作証明・CSRFの用途と元値は分離し、保存はSHA-256 hashのみです。公開queryのstateから、操作証明やセッション資格情報を復元できません。RP authのtokenが期限切れ・親不在なら、新しいOP対象へ読み替えず「元のOP対象は既に無効」を扱う準備に分岐し、現在のOPが別のログインなら終了しません。DBで無効と確認できない場合は503です。

nginxは操作ごとの__Host-bansho_logout_<操作UUID>へ操作証明・公開state・独立したRP画面用CSRF（それぞれ正準Base64url、区切りはdot）を保存します。操作証明とCSRFは別々の32バイト乱数で、URLへ載せません。Secure／HttpOnly／SameSite=Lax／Path=/／Domainなし、Max-Age=600、同時進行は最大8件とします。既存RP Cookieと区別し、アプリへ転送しません。上限到達では既存操作を追い出さず、新規操作を拒否して現在の確認を案内します。

準備の応答消失で操作証明を取得できなかった場合、終了処理は実行されていません。自動準備し直さず、現在状態を再確認して本人が入口からやり直せます。未使用の準備行は期限で拒否し、清掃します。

## 画面用APIと管理側

| 操作 | 仕様 |
| --- | --- |
| POST /api/user/logout | 操作ID・CSRF・指定時のstate。一般Cookieと準備対象を一致させ、対象親の削除とOP終了結果を同じbatchで確定。成功後だけ一般Cookie削除・固定RP戻り先を返す |
| POST /api/user/logout/status | 操作ID・独立したOP側の操作Cookie・CSRF・指定時のstateで、同じ対象の結果を確認。未認証と操作結果不明を区別する |
| POST /api/user/logout/cancel | 操作ID・操作Cookie・CSRFを検証し、未実行の確認だけを取り消す。親セッションとCookieは維持 |
| GET /admin/logout | 現在の管理セッションへ専用操作・CSRFを結び付け、確認画面を準備。GETで終了しない |
| POST /api/admin/logout | 管理Cookie・操作ID・専用CSRFを検証。対象管理セッションだけを削除し、結果行と同じbatchで確定。成功後だけ対象管理Cookie削除、nextは固定/admin/login |
| POST /api/admin/logout/cancel | 操作ID・管理専用操作Cookie・CSRFで未実行の確認だけを取り消す。対象管理セッションを保持し、取消後は対象の操作Cookieだけを削除 |
| POST /api/admin/logout/status | 管理専用の操作Cookie・CSRFで同じ操作の結果を照会。削除済み管理セッションを有効認証として再利用しない |

OP側の操作Cookieは一般／管理で別名（__Host-bansho_user_logout_<UUID>／__Host-bansho_admin_logout_<UUID>）、独立32バイト乱数とします。Secure／HttpOnly／SameSite=Lax／Path=/、Domainなし、Max-Age=86400、最大8操作です。通常セッションの削除後でも同じ結果を確認するための能力であり、アカウント操作やログインへ流用しません。期限を過ぎた結果は本人が正規入口から現在状態を確認します。

成功200、要求不正400 INVALID_REQUEST、操作期限切れ403 LOGOUT_REQUEST_EXPIRED、Origin／CSRF不正403 INVALID_REQUEST、現在対象の変更409 LOGOUT_TARGET_CHANGED、確認不能503 LOGOUT_UNAVAILABLEとします。未認証・終了済みは対象と操作証明を検証できた場合だけ200の明示的な状態として返し、一般の認証成功と混同しません。独自JSON errorと標準Logout EndpointのHTML応答を分けます。

実行・結果照会へ渡すstateは、準備時のhashと照合して登録済み戻り先へ正確に返すための公開値です。認証・CSRFの代用にはしません。操作証明やセッション資格情報をstateへ入れません。

## 保存と確定

一般はgeneral_logout_operation／general_logout_decision、管理はadmin_logout_operation／admin_logout_decisionへ分離します。管理結果のsnapshotは対象管理セッションhash・管理主体・操作証明・CSRF・各期限と終了／取消時刻を保持し、一般のRP関連情報を含めません。一般／管理の対象の表やCookieを切り替えて流用しません。migrationで次の操作行を追加し、制約と期限indexを設けます。

| 情報 | 保存・制約 |
| --- | --- |
| 操作ID・区分 | UUID主キー、一般／管理を固定 |
| 対象 | 準備時の対象セッション識別とtokenHash。親へのcascade対象にせず、結果照会のためのsnapshotとして保持。一般／管理のどちらか片方だけを許可 |
| RPの対応 | 登録clientId・元のRP Access Token hash・state hash・ブラウザー操作証明hash。一般RP連携だけで使用 |
| OP操作証明・CSRF | OP側の独立hash。対象セッションの終了後も操作結果確認だけを許可 |
| 時刻 | createdAt、実行期限createdAt＋600000ms、終了時刻、結果保持期限createdAt＋86400000ms。DB時刻を使い、時刻逆行は確認不能 |
| 結果 | PREPARED／CANCELLED／OP_ENDED／COMPLETE。未実行から終了への遷移は一度だけ。結果不明は観測側の状態とし、DBの確定結果へ書き換えない |

固定batchは現在の対象・期限・操作証明を再検証し、判断行・対象親の削除・結果行の更新を原子的に確定します。一般のcascadeで消えるcode/tokenと結果行を分け、管理action tokenのcascadeも確認します。未認証・期限切れで削除対象がない場合は、その観測と結果を区別して確定します。親が別のセッションへ変わった場合は409で、新しい親を削除しません。

保存の応答消失は同じ操作IDの結果を照会します。成功結果を取得できなければCookieを消して成功へ見せず、確認不能を返します。結果照会と完了記録は同じ操作で冪等にし、破壊的処理の自動再送はしません。期限後の要求は清掃前でも拒否します。清掃は既存定期処理へ追加し、結果保持期限後だけ削除します。

通常のバックアップから復旧する場合も、終了済みセッションを復活させて運用再開しません。既存の閉じた保守状態・派生状態破棄に操作行の整合確認を追加します。アカウント情報をログアウトで削除しません。本番migration・清掃・復旧の実行は別途承認です。

## RP Cookie削除と終了確認

RP callbackはstateと専用操作Cookieを照合し、OP statusをclient認証で確認してから処理します。現在のRP authに別tokenがある場合は削除せず409。同じ対象なら内部/oauth2/sign_outへ渡し、任意rdは受けず固定結果画面へ向けます。返されたSet-Cookieは既存RPの名前・分割Cookie・削除属性を検査して中継します。RP以外のCookieは触りません。

その応答を返しただけではRP完了としません。新しい要求でRPのセッションCookie（本体・分割）の欠落とRP内部authの未認証を確認し、OP側も終了結果を再確認します。片方が確認不能なら完了画面を出しません。第三者Cookieのブロック等で操作Cookieが欠けた場合は対象を推測せず、正規入口からの再確認へ案内します。

保留中のログインcallbackは、OPで親が終了済みならcode交換またはcallback後のオンライン確認で拒否し、旧RP Cookieを新たに中継しません。新しいログインと終了の同時進行は、操作Cookieのあるブラウザーで、結果照会からOP_ENDEDかつRP未確認と分かった場合だけstart/callbackを一時停止する仕様とします。未実行の確認画面を開いただけでは新規ログインを止めません。期限超過時は旧対象の再終了をせず、現在の確認へ移ります。終了後の古いcookie値が残っても、既存の全保護要求でIntrospectionを行って拒否します。

## 主要な検証の対応

| 境界 | 確認する条件 |
| --- | --- |
| Domain／D1 | 対象・区分・期限・時刻逆行、終了とcode発行／交換／touch／管理更新の競合、cascadeと結果保持、batch rollback、同じ操作の冪等性 |
| HTTP | GETで終了しない、標準GET／POST、署名・issuer・aud・hintと対象の不整合、client・URIの完全一致、Origin・CSRF・Cookie重複、サイズ上限、不正入力、結果照会の能力分離 |
| RP/nginx | 固定入口・内部sign_outだけ、state／操作Cookie照合、秘密の非転送、別対象の維持、分割Cookie削除、保留callback、OP／RP／TLS／DB障害、遅延・応答消失 |
| ブラウザー結合 | 一般・管理の正常／キャンセル／再認証、通常幅・狭幅、キーボード・処理中、別タブ／別端末・区分維持、片方終了・結果不明・再確認 |

## 実装の公開境界

一般OPはOIDC_LOGOUT_IMPLEMENTATIONをcompleteとして標準確認HTML・JSON API・RP結果画面へ接続します。OIDC_LOGOUT_ENABLEDがtrueかつすべての登録に終了用の戻り先が一つずつある場合だけ、Discoveryへend_session_endpointとsidの対応を広告します。未指定/falseでは経路を503で拒否し、従来のログイン用metadataを維持します。OPの確認画面はHttpOnly証明を埋め込まず、対象の公開ユーザーID・CSRF・公開stateだけを渡します。既知の失効一般Cookieだけを正規化し、有効な別対象は409で保持します。終了/照会応答のnextは登録済みURIと同じstateを画面でも検証し、RP連携なしの終了を全体完了としません。RP結果はAccept:text/htmlで公開HTML、それ以外はJSONです。HTMLは固定の/bansho/logout/assets/admin.js・admin.cssだけを読み、秘密を含まない状態・CSRF・固定Originで起動します。RP未認証だけではOP未認証を断定せず、OP単独の確認入口へ案内します。管理側もADMIN_LOGOUT_IMPLEMENTATIONがfoundationの間は管理ログアウトの経路を503で閉じます。管理UI接続時はcompleteとし、/admin/logoutから専用の確認用HTMLを提供します。確定した終了応答または同じ操作の終了照会にだけ、権限を持たない短命のHttpOnly通知Cookie（__Host-bansho_admin_logout_notice、Secure/SameSite=Lax/Path=/、600秒）を付け、固定/admin/loginで一度だけ完了案内を表示して消去します。この通知は認証・終了結果照会の能力を持ちません。管理の認証・終了・結果照会はOIDCの有効化や一般ログインに依存しません。管理準備のJSON Adapterを表示Adapterから分け、準備だけでは親セッションを終了しません。

## 合意と実証の境界

本書の標準方式と第1者接続補助API、10分の実行期限・24時間の結果保持、Cookie名・API・保存構造は本人了承済みで、製品コードへ反映します。実証で方式が成立しない場合は、保証を下げたり製品を独自改変したりせず、設計案の差分を提示します。

<!-- links -->
[architecture]: ../architecture/logout.md
[spec]: ../specs/logout.md
[standard]: https://openid.net/specs/openid-connect-rpinitiated-1_0.html
<!-- /links -->
