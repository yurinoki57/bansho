# アカウント管理のHTTP仕様

[画面仕様][spec]と[設計][design]に従う。通常運用中の固定Originと有効なOIDC設定が前提。応答はno-storeとする。

- GET /account はクエリを受け付けない。一般Cookieから browser_login と停止状態を照合し、無操作72時間未満なら本人のユーザーIDと表示名だけをHTMLに渡す。管理Cookieは使わない。照合不能時は503、Cookie重複時は400で情報を返さない。
- 未認証なら専用の __Host-bansho_account_login Cookie（Secure、HttpOnly、Lax、Path=/、600秒）と、HTMLのrequestId・csrfTokenを発行する。一般ログインの要求表と消費・失敗計数を共用する。authorization_request_id は直接ログイン専用のnil UUIDとし、OIDCのUUID v4と区別する。認可要求行や認可コードは作らない。
- POST /account/login は同一OriginでJSONのuserId、password、requestId、csrfTokenだけを受け付ける。一般ログインと同じ資格情報照合・試行制限・失敗応答を使う。要求の用途を照合してから実行し、成功時だけ一般Cookieを発行し200で next に /account を返す。認可の続行先には使わない。

[spec]: ../specs/account.md
[design]: ../architecture/account.md

## メールアドレス

GET /account/email は有効な本人だけに宛先と確認待ちの申請IDを渡す。ほかのアカウント画面は状態だけを受け取る。未登録は宛先・申請IDとも空、確認済みは申請IDが空。本人の版と画面パスに結び付けたCSRFを使い、同一OriginのJSONで version・csrfToken に加えて次の項目だけを送る。

- POST /account/email/send は address と currentPassword を受ける。アドレスは254文字以内、ローカル部は半角英数字と記号（ハイフン、アンダースコア、プラス、ピリオド、パーセント、アポストロフィ）で64文字以内。先頭・末尾のピリオドと連続ピリオドは禁止する。ドメインはASCIIのDNS名で末尾は英字2文字以上。ドメインだけ小文字に変換する。受付時は200で kind が pending。パスワード不一致401、回数制限429、競合409、明示的な配信拒否502。
- POST /account/email/verify は requestId（UUID v4）と code（先頭のゼロを含め半角数字8桁の文字列）を受ける。確定時は200で kind が verified。不一致400（WRONG_CODE）、無効な申請410（INVALID_CODE）。
- 共通で入力不正400、失効401、証明不一致403、設定不備・障害503。配信結果が不明なら再送せずGETで再確認する。

## 表示名

GET /account/profile の編集画面に版と操作別CSRFを渡す。一般Cookieを鍵とし固定の操作パスと版をHMAC-SHA256で結び付ける。POST /account/profile は同一OriginのJSON（displayName、version、csrfToken）だけを受理する。保存時点の一般Cookie・期限・本人の停止状態と版を同時に照合し、表示名と版だけを変更する。成功は200で保存後のdisplayNameを返す。入力不正400、失効401、証明不一致403、競合409、障害503。結果を確認できない場合は再送しない。

## パスワード

GET /account/security と /account/security/password は認証方法と変更フォーム。POST /account/password は後者で発行した版と証明、currentPassword、newPasswordだけを受ける。確認用の再入力はブラウザーで照合する。現在値の照合は一般ログインと試行制限を共用し、不一致401、制限中429。成功時だけ本人の版と保存資格情報を更新し、全ブラウザーと旧一般セッションを同一batchで失効させる。200で kind に changed を返す。他の失敗は表示名と同じ区分。古い応答で別ログインのCookieを消さない。

## このブラウザーの全体ログアウト

画面発行ごとにoperationId（UUID v4）と一般Cookie・操作IDに結び付いたlogoutTokenを用意する。ログアウト有効化設定を必要とする。POST /account/logout と POST /account/logout/status は同一OriginのJSONでoperationIdとその証明（csrfToken）だけを受け付ける。利用者やアプリは指定しない。

確定時は有効な一般Cookieで特定した browser_login の削除と24時間の結果保存を一括実行する。individual_logout_result の client_id は登録できない account: に固定し、RP経由の記録と混同しない。登録情報の代わりに操作証明のハッシュを格納し、保存するCookieと証明はハッシュのみ。照会は同じCookieと証明で記録を読むだけ。200の kind が ended の場合だけ完了。unknown、通信異常、障害は完了扱いせず照会を案内する。Cookieが変わった場合は拒否し、旧操作の応答で新たなログインを消さない。サーバーで失効したCookieは結果照合に使え、認証には使えない。
