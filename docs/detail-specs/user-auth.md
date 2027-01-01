# 一般ログイン・OIDC Provider・RPの詳細仕様

> OP/RP連携の詳細仕様です。RPはoauth2-proxy、毎回のオンライン確認はnginx njs、Access越しの到達はnginxの専用TLS中継を使います。実際のデプロイの設定・資格情報は含みません。

構成・選択理由・図は[設計][architecture]、利用者向けの約束は[一般ログイン仕様][spec]です。各endpointは以下の[OIDC Core][oidc]・[OAuth 2.0][oauth]・拡張仕様に対応します。一般的なOP全機能の実装や認定取得を意味しません。

## 設定・初期有効化

OPのissuerは固定PUBLIC_ORIGINと同じ正準HTTPS Originです。要求Hostや転送ヘッダー、preview URLから組み立てません。ローカル隔離構成では明示したHTTPS Originと架空データだけを使い、実環境の設定値をGitへ入れません。

OIDC_ENABLEDは文字列true/false、未指定はfalseです。OP一式が未完成の間はコード内の実装状態をfoundationに固定し、環境変数だけで有効化できません。authorize・token・UserInfo・Introspectionと一般ログインが揃った変更でcompleteへ切り替えます。falseでは一般ログイン・OIDCの全経路をDB処理前に503・no-storeとし、metadataで未完成の機能を公開しません。trueでも以下の設定/鍵が欠落・不正ならOIDC経路だけを503で拒否し、既存管理経路は独立して維持します。OPERATING_MODEの既存保守状態は引き続き全体を拒否します。一般認証の各HTTP入口で固定issuer・設定/鍵・実装状態を事前確認し、DB処理へ進めるかを判定します。静的な設定/鍵の成功読取りだけを最大1設定分保持し、issuer・有効化・設定・鍵の元値が変われば交換します。確認不能を保持し続けず、ユーザー存在・セッション・Introspectionの現在状態はこの保持対象に含めません。

OIDC_CONFIGはCloudflare WorkersのSecretにJSONで保存します。従来の単一登録、または version が2で clients が次の登録を1〜8件含むオブジェクトを受け付けます。[登録集合の制約][registry]に従って全件を検証し、ログアウト有効時は全件に終了用URIを必須とします。共通のDiscoveryとJWKSを使い、各経路で登録を選択します。未知フィールド、欠落・エスケープ別表記を含む重複JSONキー、不正Unicodeを拒否します。設定JSONの上限はUTF-8で16KiBです。

| 項目 | 仕様 |
| --- | --- |
| clientId | 1〜64文字のASCII英数字・ハイフン・アンダースコア |
| clientSecretHash | 独立した32バイト乱数を正準Base64urlにしたclient secretのSHA-256、小文字hex 64文字 |
| displayName | 1〜100 Unicodeコードポイント。制御文字・不正サロゲートを拒否。画面へ安全なテキストとして表示 |
| redirectUri または redirectUris | 単一文字列または重複のない1件以上の配列。resourceOrigin内の任意パス。HTTPS絶対URL、userinfo・query・fragmentなし、正準表現で完全一致 |
| resourceOrigin | 正準HTTPS Origin。一つの保護対象。ローカル隔離以外は非既定ポートを使わない |
| resourceAudience | 対象識別子。1〜64文字のASCII英数字・ハイフン・アンダースコア。clientIdと用途を区別 |

scopeはopenid/profileに固定し、本人所有の第1者clientを登録時点で承認する方針です。第三者clientの同意UI・動的登録は提供しません。RPへはclient secretの元値を所有者限定のGit外ファイルで渡します。OPはhashを固定長の定数時間比較で照合し、パスワードKDFには渡しません。

## 署名鍵とライブラリ

OPのJWT/JWKはjose 6.3.1を使います。追加時は全推移依存をlockfileに固定します。RPはoauth2-proxy v7.15.6の公式配布物とdigestを固定し、標準OIDC providerを無改変で使います。自作gatewayやRP用Node workspaceは作りません。

OIDC_SIGNING_KEYSはSecretの厳密なJSON {activePrivateJwk, previousPublicJwks} です。鍵JSONの上限はUTF-8で64KiBです。RSA整数は正準Base64urlUInt、鍵の用途/alg/key_opsは署名・検証に限定し、未知項目や指定kidとthumbprintの不一致を拒否します。activePrivateJwkはRS256用の2048〜8192ビットのRSA秘密JWKで、標準ライブラリがimport/署名できること、公開情報との対応を起動時の署名・検証で確認します。秘密鍵は非抽出のCryptoKeyとして保持し、metadata/JWKSへ渡しません。kidは公開JWKのSHA-256 thumbprintとし、同じkidで異なる鍵を受理しません。previousPublicJwksは最大2件のRSA公開JWKだけで、秘密パラメーターを一つでも含めたら拒否します。JWKSにはactiveの公開情報とpreviousの公開情報だけを返し、alg=RS256・use=sigを固定します。[JWK Set][jwk]の形式を使います。

通常の鍵交換では新しいactiveと旧公開鍵を同じ設定版で切り替えます。新規署名は新鍵だけとし、旧鍵は最後のID Token発行から305秒以上保持します。短時間に3回以上の交換が必要なら旧ID Tokenの期限を待ち、保持数制限のために未期限切れの公開鍵を黙って消しません。漏洩時は入口を止め、派生状態を破棄して新鍵へ切り替えます。これは運用ルールであり、実鍵生成・Secrets登録・実復旧は別途承認です。

## 公開metadata

GET /.well-known/openid-configuration は[Discovery][discovery]と[metadata][metadata]に従うJSONです。全endpointはissuerと同じOriginの以下の固定URLとし、外部URLを設定できません。JWKS以外のOIDC応答・HTML・エラーはno-store、JWKSも初期版はno-storeとします。RPライブラリの公開鍵キャッシュは署名検証用であり、認証可否のキャッシュとは区別します。

| metadata | 値 |
| --- | --- |
| issuer | 固定PUBLIC_ORIGIN |
| authorization_endpoint / token_endpoint | issuer＋/oidc/authorize、issuer＋/oidc/token |
| jwks_uri / userinfo_endpoint | issuer＋/oidc/jwks、issuer＋/oidc/userinfo |
| introspection_endpoint | issuer＋/oidc/introspect |
| end_session_endpoint | ログアウト有効化と登録済み戻り先がある場合だけissuer＋/oidc/logout |
| response_types_supported / grant_types_supported | code、authorization_codeだけ |
| response_modes_supported | query、form_post |
| subject_types_supported / id_token_signing_alg_values_supported | public、RS256だけ |
| token_endpoint_auth_methods_supported / introspection_endpoint_auth_methods_supported | client_secret_basicだけ |
| code_challenge_methods_supported | S256だけ |
| scopes_supported | openid、profile |
| claims_supported | iss、sub、aud、iat、exp、auth_time、nonce、name、preferred_username。ログアウトの公開条件が成立した場合はsidも広告 |
| authorization_response_iss_parameter_supported | true（[issuer identification][issuer-id]） |
| claims_parameter_supported / request_parameter_supported / request_uri_parameter_supported | false |

未対応のRefresh Token・Implicit/Password grant・動的登録は広告しません。ログアウトの有効化・標準入口・第1者RP連携は[ログアウト仕様][logout-contract]へ分け、未有効化時はログアウトendpointを広告しません。公開Originが不一致・未有効化・設定不正の場合はmetadata/JWKSも503です。GET以外は405・Allow: GETとし、JWKSへCookie・秘密値・内部例外を混入させません。

## 認証要求と標準応答

/oidc/authorize はGET queryとPOST application/x-www-form-urlencodedを受け、UTF-8本文/queryを8KiBまで、項目数32までとします。既知項目の重複、不正percent encoding/UTF-8、長さ超過はinvalid_requestです。標準の拡張規則に従い、未知の項目は総サイズ内で無視し、設定・claimsやHTMLへ流しません。

| 項目 | 検証 |
| --- | --- |
| client_id / redirect_uri | 登録clientと正確なcallbackに一致。欠落・不正ではそのURLへエラー転送もしない |
| response_type / scope | codeだけ。scopeは重複なしのopenidまたはopenid profile。未知scope・offline_accessはinvalid_scope |
| response_mode | 省略は標準のquery。query/form_postだけ。oauth2-proxyは標準queryを基準とする |
| state / nonce | Coreでは任意。指定時は1〜512 UTF-8バイト・制御文字なしで保持し、stateを標準応答へ、nonceをID Tokenへ正確に反映。今回のRPは両方を必ず発行/検証 |
| code_challenge / code_challenge_method | 正準Base64url 43文字のSHA-256値とS256を必須にする。省略・plain・不正はinvalid_request |
| prompt | 未指定、none、loginに対応。noneと他値の併記は拒否。他の値は選択プロファイルではinvalid_request |
| max_age | 指定時は0〜43200の正準非負整数秒。0は再認証、超過したセッションも再認証。prompt=noneならlogin_required |
| request / request_uri / registration | 指定された場合は対応する標準のrequest_not_supported / request_uri_not_supported / registration_not_supportedを返す |

有効な一般セッションなら入力を省略してcode発行へ進み、親の開始時刻は維持します。prompt=login・max_age超過・未認証なら同一Originの一般ログインへ渡します。prompt=noneで認証が必要ならUIを出さずlogin_requiredです。scopeを第1者clientの事前許可以上へ拡張しません。

Authorization Requestはサーバー生成のUUIDで識別し、client・redirect_uri・scope・state・nonce・challenge・認証方式・作成時刻・10分期限をD1に保存します。認証が必要な場合は独立した一般ログイン要求hashへ関連付けます。同じqueryで新しいGETを受けた場合は別の認可要求ですが、RPは一つのstateに対する成功callbackを一度だけ受け付けます。ログイン画面の同じ要求IDから成功セッションを重複作成しません。

一般ログインはGET /login?request=<認可要求UUID> とPOST /api/user/loginを使用します。GETは不正・期限切れの認可要求でフォームを返しません。POSTはuserId/password/requestId/csrfTokenだけのJSON、16KiBまで（超過413、Content-Type不正415）、未知/重複項目・不正UTF-8を拒否します。固定Origin・一般用認証前Cookie・要求ID/CSRF・10分期限を検証し、入力/KDF/試行制限は了承済み一般ログイン仕様に従います。成功は200 {next:"/oidc/continue?request=<UUID>"} と一般Cookie、入力不正400、不一致401、要求不正403 INVALID_REQUEST、対応する未消費・未失効の要求の操作期限切れ403 LOGIN_REQUEST_EXPIRED、制限429、確認不能503です。任意のnextを受けません。

一般ログイン要求にbrowserHash/requestHash/csrfHash、認可要求UUIDとその期限、作成/期限/消費/失効時刻、成功時の一般セッション内部IDを保持します。APIのrequestIdはこの一般ログイン要求の独立した43文字の元値で、URLの認可要求UUIDと区別します。要求の期限は作成から10分と認可要求の期限の早い方です。Authorization Request側がこの要求へ関連付くため、一般ログインの確定とcode発行は別の操作として一意に結び付けられます。UseCase間呼出しで連結しません。GET /oidc/continue は同じ認可要求と成功した一般セッションCookieを確認し、別タブのCookieで別の主体へ変わっていれば拒否します。

認可要求はoidc_authorization_requestへ既知の検証済みパラメーターだけをJSONとして保存し、browser hash・固定作成/期限・現在の一般ログイン要求hash・発行済みcode hash・親セッションIDを結び付けます。authorizeは入力省略の可否をDB現在時刻の最新親状態とprompt/max_ageから再検証します。既知の有効な認証前browser hashは別タブでも引き継ぎ、任意のCookie値をそのまま登録しません。GETのフォーム準備は元のbrowser hashを必須とし、古いフォームの失効・新しい要求/CSRF保存・認可要求の関連更新を同じbatchで確定します。元の認可要求期限を数え直しません。continueは同じbrowser hash、現在の要求に結び付いた消費済み一般ログイン、そこで成立した親セッションを再検証します。

認可開始でclient_idを一意に選択し、要求のparameters_jsonに登録の照合値と対象を保存します。フォーム復元時に現登録と照合し、継続時は同じID・戻り先・照合値・対象の組が現登録にあることをD1の発行判定内で検査します。親の再利用時も同じ保存経路でコードへ照合値と対象を転記します。旧記録は再認可を必要とします。

codeは独立32バイト乱数の正準Base64url 43文字、DBはSHA-256小文字hex 64文字だけを保存します。期限は作成+60秒・認可要求の10分期限・親セッション絶対期限の最も早い値です。client・redirect_uri・scope・nonce・challenge・親セッションと対応し、同じ認可要求からの発行は1件だけです。状態はwaiting→authenticated→code-issued→exchanged、またはexpired/failedで、期限を延長して復活させません。 認可コードはoidc_authorization_codeに保存し、親一般セッションだけへ外部キーで結び付けます。認可要求UUIDは一意な対応として保持しますが短期要求の削除へcascadeしません。codeの交換期限と保持期限を分け、retain_until_msは親の絶対期限です。掃除では短期の認可要求を10分期限で削除し、codeの再送判定用情報は親期限まで残します。親の無操作期限・削除・失効による破棄はこの保持期限を待ちません。

成功応答はcode、指定されたstate、issです。queryは登録callbackへ302し、form_postは[標準仕様][form-post]に従う自動POST HTMLを返します。code・state・nonceはHTML属性やURLへ正しくエスケープ/符号化し、codeを表示文やログへ出しません。form_postのform-actionは固定callback、scriptは要求ごとのnonce、外部資産なし、frame-ancestors 'none'・base-uri 'none'・Referrer-Policy: no-referrerです。JavaScript無効時にも標準POSTの送信ボタンで処理できるようにし、この表示は実装前の差分Mockで確認します。

安全なclient/redirect_uriを確定できる場合だけ、選択modeでerrorと指定state、issを返します。error_descriptionは固定文言、元の入力を反射しません。client/redirect_uri不正、未知response_modeでは番所内の400を返し、未知の転送先へ救済しません。codeのquery通過は標準の一度限りの受渡しであり、ID/Access Token・パスワード・client secret・verifierをURLへ載せる許可ではありません。


form_postは登録済みcallbackをactionとする標準application/x-www-form-urlencodedのHTMLフォームです。登録対象名・code/error・state・issをHTMLエスケープし、動的値をscriptへ埋め込みません。応答ごとのnonceで自動送信scriptとstyleだけを許可し、form-actionを登録callbackへ限定します。JavaScript無効時も「続ける」で送信できます。query応答ではこのフォームを表示しません。



GET /loginは認可要求UUIDと元のbrowserの対応を確認してから、対象名・登録resourceOrigin・独立したログイン要求/CSRF・認可要求UUIDをHTMLのbootstrapへ渡します。未使用の要求についてサーバーで期限切れを確認できた場合だけ、フォームなしの403と登録対象トップへのやり直し操作を提供します。要求不正は400でフォーム・転送操作なし、確認不能は503で再確認だけです。未知query・重複request・不正UTF-8を拒否し、reason/next/Refererから状態や戻り先を作りません。

migration 0010のoidc_authorization_request.reauth_reasonは認可開始時に既存親セッションの絶対/無操作期限切れを確認できた場合だけexpiredを保存します。Cookie欠落・未登録token・ユーザー削除・prompt/max_ageによる再入力を期限切れへ読み替えません。入力省略の認証判断と、表示用の過去の期限切れ理由を分けます。GET準備はこの保存値を表示するだけで、一般セッションを作成・延長しません。

送信時にIDを保持してパスワードを消去・非表示に戻し、二重送信を防ぎます。通信/応答不正・中断では結果不明とし、資格情報を自動再送せず、登録対象トップで現在の状態を確認する操作を提供します。成功時のnextは同じ認可要求の固定continue経路に一致する場合だけ遷移します。履歴の保存済み画面へ復帰した場合は再読込みし、古いフォームを使い続けません。

## Token Endpoint

POST /oidc/token はapplication/x-www-form-urlencoded、8KiBまでです。client_secret_basicを必須とし、[OAuthのBasic認証][oauth]どおりURL符号化されたclient ID/secretを復号して照合します。認証情報の重複・別方式の併記はinvalid_request、client認証失敗は401 invalid_clientとBasicのWWW-Authenticate、それ以外の標準エラーは原則400です。grant_typeはauthorization_codeだけで、それ以外はunsupported_grant_typeです。

Token Endpointではqueryによるパラメーター受渡しを拒否します。client_id/client_secret/client_assertion等を本文へ併記する別方式や重複認証もinvalid_requestです。GET等は405・Allow: POST、本文やformの不正は400 invalid_request、確認不能は503 temporarily_unavailableです。

code・redirect_uri・code_verifierを必須にします。verifierは[RFC 7636][pkce]の43〜128文字のunreserved形式、S256でchallengeと一致させます。client・code・redirect_uri・用途・期限・親セッション/一般ユーザーの有効性を交換確定時にも検証し、失敗はinvalid_grantです。未知の拡張項目はサイズ内で無視します。成功は200 JSON {access_token, token_type:"Bearer", expires_in, id_token, scope}、no-store/Pragma: no-cacheです。Refresh Tokenは返しません。

Access Tokenは独立32バイト乱数の43文字、DBはhashだけです。client・resourceAudience・scope・親一般セッション・codeHash・作成時刻へ関連付け、絶対期限は親と同じ、expires_inは確定時刻から残り秒の切捨てです。無操作・削除・失効で期限前に無効になるため、保護要求側で毎回Introspectionを行う必要があります（nginx njsで照合）。残り秒が0以下なら発行しません。

ID TokenはRS256署名のJWTです。iss=固定issuer、sub=不変の一般ユーザー内部UUID、aud=clientId、iat=発行時刻の整数秒、exp=min(iat+300, 親の絶対期限秒)、auth_time=親認証時刻の整数秒、認可要求にnonceがあれば同じnonceを含めます。ログアウトで親セッションを正確に識別するため、sidには親一般セッションの内部IDを含めます。JWT headerのalg/kidを固定し、none/HS系や入力から選んだalgを使いません。名前/ユーザーIDはUserInfoへ分け、ID Tokenにメールや管理権限を含めません。RPの時計許容は製品の検証動作を確認し、OP/Introspectionの期限判定には猶予を設けません。

署名は保存前に行い、署名失敗ではcodeを消費しません。DB時刻を事前観測して署名を作り、確定時には同じ親/要求/状態と期限を再検証し、観測から5秒を超えれば処理不能にします。code消費・Access Token作成・親の利用更新・判断行を一つの固定batchで確定します。JWTのiatとDB確定時刻の差を同じ値と偽らず、Access Tokenの期限/残り秒は確定結果を使います。

Access Tokenはoidc_access_tokenにtoken hash・code hash（一意）・親セッションID・client/対象/scope・作成/親絶対期限・失効時刻を保存します。親セッションへON DELETE CASCADEで結び付け、codeの短期要求へ外部キーで依存させません。交換はoidc_token_decisionの一つの判断にINSERT・code消費・親利用更新・正当な再送時の失効を対応付けます。重要な更新の不成立は同じbatchのCHECK制約でrollbackします。署名前に観測したcodeのnonce/scope/期限/認可要求IDと親の不変ID・認証時刻の対応も保存時に照合します。JWTとAccess Tokenの元値はDBに保存しません。

Basicで認証した登録の照合値とresourceAudienceを署名前およびD1での交換確定時にコードと照合します。不一致・旧記録はinvalid_grantとし、コードを消費せず、関連トークンも失効させません。成功時はコードの照合値をAccess Tokenの発行記録に引き継ぎます。

同じcodeの並行交換は一つだけを成功させます。正当な並行要求の敗者は消費済みcodeの再送となるため、先行交換の関連Access Tokenも失効します。既に消費したcodeについて同じ正当client・redirect_uri・verifierが再送された場合はinvalid_grantとし、関連Access Tokenを失効させます。不正client/verifierだけで既存の正当tokenを失効させません。結果不明では成功/未実行を断定しません。固定RPの認証方式判定による追加POSTは発生しますが、専用TLS中継はBasicのない追加試行をOP転送前に401で拒否し、OPへ届く交換要求を最大1回にします。中継がBasicを補ったり、自動再送・3xx追従を行ったりしません。commit後に応答が失われたtokenの元値をDBから取り出す再発行APIは設けません。

## UserInfoとIntrospection

GET/POST /oidc/userinfo はAuthorization: BearerのAccess Tokenだけを受理します。tokenをqueryへ渡す方式は受理しません。POST本文は空だけとし、管理Cookie・ID Tokenは使いません。UserInfoはopenid scopeを必須にし、現在のユーザー・親一般セッション・client/対象・期限を確認します。有効なら200 JSON {sub}、profile scopeがあればname（表示名）とpreferred_username（現在のログイン用ID）を加えます。email/email_verifiedを作りません。無効は401 invalid_token、不足scopeは403 insufficient_scope、確認不能は503です。成功時だけ親の利用を更新します。

UserInfoとオンライン確認の現在状態検証は同じApplication ServiceとAccess Token Repositoryを使用します。HTTP側はUseCaseのInbound Portだけを呼び、別UseCaseを連結しません。通常の利用時はscope/対象/失効/親期限/ユーザー存在を条件にしたUPDATE RETURNINGで親の利用を更新します。現在の公開属性を事前に復元し、属性・版の競合や不正では更新しません。UPDATE不成立後の追加SELECTは拒否理由の判別だけに使用し、有効に見えても許可へ変更しません。確認結果・claims・activeをキャッシュしません。DBで有効性と利用更新を確定しても応答を失う場合は、呼出元では確認不能として拒否し、自動的に成功へ読み替えません。

Introspectionは認証した登録だけ、UserInfoは発行記録から特定した登録だけを許可します。発行時のID・対象・照合値を親セッションの利用更新時にも検査し、別RP・登録変更・削除・旧記録では最終利用時刻を更新せず、主体情報を返しません。

POST /oidc/introspect は[RFC 7662][introspection]のform-urlencoded、8KiBまで、client_secret_basicを必須とします。tokenを必須、token_type_hintは任意で、未知hintは無視します。tokenは1〜4096文字、正準の発行形式でない値やID Tokenを含む未知/無効/対象外/削除・失効/期限切れは、正当clientの要求であれば200 {active:false}だけを返します。client認証失敗401、要求形式不正400、DB/設定確認不能503と区別します。

番所独自の任意フォーム項目 `bansho_activity` は `passive` のみ許可し、空・未知値・重複は400 invalid_requestです。省略時は通常照会です。passiveは自動通信向けで、同じRP認証後、DB時刻・発行記録・親・利用者を単一SELECTで取得して登録・対象・失効・期限・scopeを検証し、親の最終利用を更新しません。active=trueのときだけ応答に `"bansho_activity":"passive"` を追加します。要求した側は明示のない成功を受理せず、通常照会へ切り替えません。

Introspectionのqueryパラメーター、重複token/token_type_hint、本文への別client認証方式の併記を400 invalid_requestで拒否します。POST以外は405・Allow: POST、不正clientは401 invalid_clientとBasicのWWW-Authenticate、確認不能は503 temporarily_unavailableです。成功・inactive・エラーともCache-Control: no-storeとPragma: no-cacheを返します。

有効な場合は200 JSON {active:true, client_id, sub, aud, scope, exp, idle_expires_at, iat, token_type:"Bearer"} を返し、問い合わせ元がそのclient/対象へ許可されていることを確認します。expはAccess Tokenの絶対期限の整数秒で、idle_expires_atは同じDB判定で得た親の最終利用（通常照会では更新後、passiveでは更新なし）に4時間を加えたUnix秒（端数切り捨て）です。無効応答には含めません。各RPは両期限と既知のトークン期限の最短を上限とし、期限の欠落・不正・確認不能で延長しません。保護要求を判定するオンライン確認側はactive=trueだけでなくclient_id・aud・sub・scope・expも期待値と照合する必要があります。この処理はnginx njsの内部判定経路が担当します。結果はキャッシュせず、通常照会の成功時だけ親の利用を更新します。HTTP 200をそのままnginxの許可にしません。

## 時刻・保存と削除

一般セッションはgeneral_sessionへ保存し、internal_id（不変UUID）とtoken_hash（正準SHA-256、小文字hex 64文字）を分離します。general_user_idは一般ユーザー内部UUIDへの外部キーでON DELETE CASCADEとし、ユーザー削除と同じ確定で派生状態を破棄します。ログイン用IDを結び付けに使いません。

発行準備は独立した32バイト乱数のCookie値・hash・内部UUIDを作るだけで、保存・認証成立を行いません。発行確定のINSERTはログイン要求消費・制限状態更新と同じbatchで行い、DB確定時刻から最大12時間を計算します。保存元にはCookie値を渡しません。

一般セッションの検証はユーザー存在・現在時刻・固定絶対期限・無操作期限を条件とするUPDATE RETURNINGで最終利用を更新し、Domainの判定とも照合します。更新不成立後のSELECTは拒否理由だけに使い、有効に見えても許可へ変更しません。管理セッションの表・Cookie・主体へ読み替えません。公開HTTPの検証経路やログアウト操作はこの内部保存仕様と分けます。

一般ユーザー、OP一般セッション、ログイン要求、認可要求、code、Access Token、一般用試行制限を同じD1に保持します。一般ログインの要求・失敗・制限・一時判断行はgeneral_login_request/failure/limit/decisionへ分離します。認証前候補の生成は保存を行わず、認可要求の準備操作が要求との関連・既存要求の失効・browser hashの選択と一緒に確定します。管理用の表・状態と分離し、一般セッションは不変の一般ユーザー内部UUIDへ外部キーで結び付けます。派生状態を削除/失効時に再関連付けせず、ID再利用でも新しいUUIDにします。state・nonce等の標準要求データは応答に必要な値を保持しますが、session/code/Access Token/CSRFの元値は保存しません。

最大12時間・無操作4時間はDBの現在時刻で判定し、同時または期限後は無効です。時刻が作成/最終利用より前へ逆行した場合は確認不能とし、許可や期限延長をしません。利用更新はユーザー存在・token/親の対応・期限を条件にした原子的UPDATE RETURNINGで行います。拒否理由を調べる追加SELECTを許可への判定変更に使いません。

ログイン確定はログイン要求消費・一般セッション発行・試行制限更新を一つのbatchにします。code発行と交換もそれぞれ一つの判断行(operationId)へ対応付け、成功に条件付けたINSERT/UPDATE/消費だけを行います。0件更新を自動rollbackと思わず、同じ判定で後続書込みを抑止します。一般ログインではセッション/要求消費・成功時リセット・失敗計数/制限保存の対応を同じbatchで確認し、不成立なら判断行のCHECK制約を使ってbatch全体をrollbackします。KDF前の事前確認は読取りだけで、確定時には用いたユーザー内部ID・資格情報と現在値の一致も再検証します。Domainの候補判断とDBの確定判断を同じ状態・時刻で比較テストします。

削除との競合はDB確定順で扱い、一般ユーザー削除の確定後に始まる新たな検証を拒否します。既に許可した応答・長時間streamを遡って取り消す保証はしません。成功前提の再試行や利用者IDの文字列による復活を行いません。

既存の1日1回の掃除に、各導入表の期限切れと派生状態・作業判断行を加えます。schema照合・migration・復旧対象はその表を導入する変更と同時に更新し、中間版で存在しない表を操作しません。復旧ではユーザーを保ち、一般/管理の全派生認証状態を破棄します。実復旧・停止/再開は別途承認です。

## oauth2-proxyとnginxの境界

RPはoauth2-proxy v7.15.6の標準OIDC providerとし、nginxからloopbackへ接続します。callbackは固定resourceOrigin＋/oauth2/callbackです。自作RPのメモリーストア、独自transaction/session Cookie、独自callback APIは導入しません。

| 設定候補 | 値・条件 |
| --- | --- |
| provider / oidc_issuer_url | oidc / 固定OP issuer。issuer・TLS・署名検証を省略しない |
| scope / code_challenge_method | openid profile / S256 |
| insecure_oidc_skip_nonce | falseを明示する |
| oidc_email_claim / email_domains | sub / *。製品内部Email欄への対応付けであり、メール所有の確認や個別認可には使わない |
| redirect_url | 登録済みの固定callback |
| response mode | 標準queryを基準。form_post時のCSRF Cookieは別に検証 |
| session_store_type | 標準cookieを基準。暗号化・認証付きCookieの秘密はGit外で管理し、上流アプリへ認証Cookie・tokenを渡さない |
| Cookie | Secure・HttpOnly・SameSite=Lax・Path=/・Domainなし。CSRF Cookie、期限、分割・容量・再起動時の詳細は実製品で検証して固定 |
| cookie_refresh / cookie_expire | 0 / 12h。毎回の親期限・失効の確認はIntrospectionで行う |
| cookie_name / cookie_csrf_expire | __Host-bansho_rp / 10m。CSRFはper-request、合計8件。固定版は既存分保持数なので設定値7＋新規1件 |
| set_xauthrequest / pass_access_token | true / true。内部確認だけでAccess Tokenとsubを取得し、ブラウザー・保護対象への転送は抑止 |

OPの認証前Cookieは__Host-bansho_user_prelogin（Max-Age=600）、一般Cookieは__Host-bansho_user_session（Max-Age=43200）とし、いずれもSecure・HttpOnly・SameSite=Lax・Path=/・Domainなしです。一般Cookieを利用や入力省略で再発行しません。

元ページは同じ固定Originの許可されたページパスとqueryだけとし、nginxとRPで外部への戻り先やヘッダー偽造を拒否します。ブラウザー入力から公開Originを決めません。元の更新本文は保持・自動再送しません。nginxからの転送ヘッダーをRPが信頼する境界をloopbackへ限定します。

nginxのauth_requestはinternalのnjs確認経路一つへ向けます。njsは先にinternalのRP経路をsubrequestし、oauth2-proxyの/oauth2/authが202なら、その応答のX-Auth-Request-Access-TokenとX-Auth-Request-User（sub）を取得します。ブラウザーの同名ヘッダーは除去します。RPの401/403は拒否、202以外の応答・ヘッダー欠落/重複/不正は障害とします。

次に固定internalのIntrospection経路へPOSTします。本文はtokenとtoken_type_hint=access_tokenだけ、client_secret_basicは非公開の設定から付けます。tokenをURI・queryへ入れず、要求本文やブラウザーのAuthorization/Cookieも引き継ぎません。Access用資格情報は固定OPへの送信時だけnginxが付けます。subrequestの応答上限16KiB、判定するJSON上限8KiB、接続/送信/読取りは各5秒、自動再送・結果キャッシュ・stale許可を無効にします。

HTTP 200・application/json・JSON object、activeがbooleanであることを検証します。active=falseは401、trueならclient_id=登録client、sub=RP応答の不変sub、aud=固定resourceAudience、scopeにopenid、expが有限整数かつ現在秒より未来であることを要求します。主体・client・aud・scopeの不一致は403、期限切れは401です。不正JSON・未知status/HTML/3xx/通信失敗・必須項目の型不正は503です。例外でも許可せず、全条件成立時だけ204を返します。DB・親の無操作期限・ユーザー削除の確認はOPのIntrospectionが所有します。

認証subrequestの503はauth_requestにより本要求の500になるため、この確認経路に由来するエラーだけを503へ変換します。保護対象のproxy_intercept_errorsはoffとし、アプリ本体の401/500をログインや認証障害へ変換しません。保護対象へは認証Cookie・Authorization・RPのtoken/ID/メール/認証ヘッダーを渡しません。更新要求の元本文も確認処理へ送りません。

401を受けた元要求のうち、GET・登録ページパス・Sec-Fetch-Mode=navigate・Sec-Fetch-Dest=documentがすべて成立する場合だけログインへ案内します。API/静的資産/更新や判別不能は401、403/障害はログインへ変換しません。アプリ自身の401はinterceptせず返します。全保護経路・別名にも検査を適用し、satisfy any・別ポート・upstream直アクセスで迂回しません。/oauth2/は必要な公開経路だけを許可し、確認経路はinternalにします。

詳細な再試行の境界と実測は[コード交換の再試行境界][retry-boundary]を参照します。

## 機械通信・秘密非露出

既存nginxの専用TLS入口はloopbackだけで待受け、固定OPのDiscovery、JWKS、token、UserInfo、Introspectionの完全一致パスだけを中継します。未知パスは404、許可外methodは405とします。一般ログイン・authorize・管理経路はこの中継から公開しません。OP向けHost・TLS SNI・CA検証を固定し、proxy_ssl_verifyをon、自動再送・キャッシュをoffにします。上流の3xxは503へ変換し、Locationを追わせません。

token経路はclient_secret_basicの形式を満たさない要求を401で拒否し、本文認証の追加試行へBasicを付け直しません。OP自身もclient認証を検証します。

中継は入力のCookie・Access用ヘッダー・転送ヘッダーを引き継がず、RPのBasic/Bearer、固定Content-Typeと必要な本文だけをOPへ送ります。Accessサービス資格情報の2ヘッダーは権限制限したGit外ファイルから固定OP向けに付けます。OPのclient認証やUserInfoのBearer検証を引き続き実施します。

Accessモードでは、起動前に中継を通してDiscoveryを取得し、issuer・authorization/token/JWKS/UserInfo/IntrospectionのURLと対応能力を本書の固定登録値へ照合します。失敗・不一致なら有効化しません。確認した公開issuerと公開authorizeを維持し、oauth2-proxyはskip_oidc_discovery=true、token/JWKS/UserInfoは専用TLS中継の固定URLへ設定します。署名・issuer・audience・nonce検証は有効のままです。RP自身がDiscoveryを自動利用する直接接続モードは、隔離した相互運用検証で別に確認します。OPが返すmetadataを中継用URLへ書き換えません。

中継TLSの名前を検証し、必要なCAだけをRPのprovider_ca_filesへ渡します。システムの信頼ストアやDNSは変更しません。固定接続先設定と秘密の受渡し・設定検査は製品側の再現可能な手順にまとめます。プロセス引数・標準出力へ秘密値を出しません。

ローカル隔離構成は架空資格情報を使います。実環境への適用前に、OP/保護対象の接続先、nginx/oauth2-proxyの版と設定差分、Accessの対象パス/ポリシー、秘密値の受渡し先、検証と戻す手順を具体化します。実鍵・Secrets登録・Access変更・デプロイは未実施です。管理入口の保護を維持します。

番所・RP・nginxの認証経路と保護要求は通常URLログを抑止します。queryのcode/state、POST本文、Cookie、Authorization、Access値、ユーザーID、鍵、DBパラメーター、例外の生文字列を出しません。RPの標準ログもメール欄に対応付けたsubを漏らさない設定を検証します。認証HTMLはno-store/no-referrer・外部資産なしです。ブラウザー履歴やメモリーから完全に消去できるとは主張しません。

## 検証条件

- 既存RPを無改変で使い、Discovery→認証→標準query callback→token交換→公開鍵署名/claims検証→UserInfo→元ページを確認する。OPの標準form_post応答は別にHTTP境界で検証する。
- issuer/署名/alg/kid/audience/nonce/state/redirect_uri/PKCE、code再利用・同時交換、用途・client認証・scope・期限/時刻逆行・削除/ID再利用、DB失敗/結果不明を担当層の自動テストで確認する。
- メールなしsub対応付け、Cookie制限・初回/複数タブ・再起動・遅い応答・結果不明の動作を実ブラウザーで確認する。追加UIは先にMock合意を得る。
- 実nginxで全保護経路・upstreamの401・未知2xx・障害・直アクセス・ヘッダー偽造と秘密非露出を確認し、ID編集後の維持、削除/期限/確認不能の拒否、管理ログイン/CRUD回帰を確認する。

架空OP・実nginx/njs・oauth2-proxyによる接続プローブの結果は設計に記載します。番所OPとの結合と実際のデプロイは別に確認し、文書の全品質検査で代用しません。Cloudflare Freeの既知の実行制限で止まる場合、KDFを弱めず未確認と影響を記録します。


<!-- links -->
[registry]: ../architecture/multi-rp-registration.md
[logout-contract]: ./logout.md
[retry-boundary]: ../architecture/oidc-rp-retry-proposal.md
[architecture]: ../architecture/user-auth.md
[spec]: ../specs/user-login.md
[oidc]: https://openid.net/specs/openid-connect-core-1_0.html
[discovery]: https://openid.net/specs/openid-connect-discovery-1_0.html
[oauth]: https://www.rfc-editor.org/rfc/rfc6749.html
[pkce]: https://www.rfc-editor.org/rfc/rfc7636.html
[introspection]: https://www.rfc-editor.org/rfc/rfc7662.html
[metadata]: https://www.rfc-editor.org/rfc/rfc8414.html
[issuer-id]: https://www.rfc-editor.org/rfc/rfc9207.html
[form-post]: https://openid.net/specs/oauth-v2-form-post-response-mode-1_0.html
[jwk]: https://www.rfc-editor.org/rfc/rfc7517.html
<!-- /links -->

## 登録ごとの期限

任意の sessionPolicy は idleSeconds（1〜259200、必須）と absoluteSeconds（1〜31536000、省略時は上限なし）を整数秒で指定する。OP共有の72時間と短期資格情報の上限も引き続き適用する。browserContinuation は短期セッション終了後にも共有ログインを再利用するかを指定する。defaultMaxAge は0〜43200秒。要求の max_age が優先し、0は毎回認証する。認証からの経過時間はブラウザーで実際に認証した時刻を基準にする。いずれの設定変更も登録照合値に含める。
