# 資産管理RPのセッション判定案

[責務分担][architecture]に従い、[一般ログイン契約][login]のOPと[ログアウト契約][logout]の第1者向けAPIを使う。以下は資産管理のサーバーが下す判断で、検証用oauth2-proxyの設定は適用しない。

## 開始と終了

```mermaid
sequenceDiagram
  participant B as ブラウザー
  participant R as 資産管理RP
  participant O as 番所OP
  B->>R: ログイン開始
  R-->>B: 認可先へ転送（state、nonce、S256）
  B->>O: 認可要求
  O->>O: 一般セッションを確認または本人確認して作成
  O-->>B: 登録済みの戻り先へ転送
  B->>R: code、state、iss
  R->>O: 開始要求を照合しコードを一度だけ交換
  O-->>R: ID Token と Access Token
  R->>R: ID Token 検証
  R->>O: Introspection
  O-->>R: 現在の有効性と対象
  R-->>B: 全条件成立時だけ新しいRP Cookie
  loop 保護要求ごと
    B->>R: RP Cookie
    R->>O: 有効なRP記録に対応するAccess Tokenを照会
    R->>R: 判定表に従い今回の許否を決定
  end
  B->>R: ログアウト開始
  R->>O: requests で対象を固定
  R-->>B: OPの確認へ転送
  B->>O: 本人が終了を確定
  O->>O: 対象の親を終了し結果を保持
  O-->>B: 登録した終了用の戻り先へ転送
  B->>R: state
  R->>O: status で同一操作の結果を照会
  alt ended かつ対象一致
    R->>R: 対象RP記録を無効化
    R-->>B: 対象Cookieを削除
    B->>R: 別要求で削除を確認
    R->>O: complete で完了を記録
    O-->>R: 完了確認
  else 結果不明
    R->>R: 対象の利用を止め、同じ操作を照会
  end
```

開始時に独立した乱数のstate・nonceとPKCE verifierをブラウザーに結び付けて短期保持する。固定issuer、登録した /oauth2/callback、scope openid、認可コード方式を使う。コールバックのissとstateを照合し、未消費の開始要求を一度だけ取得する。重複値やエラーとcodeの併記を拒否する。固定の接続先へTLS検証付きで接続し、交換・有効性照会・終了補助APIはclient_secret_basicを使う。転送先の追従、資格情報のログ出力、コード交換の再送をしない。

## 認証結果と判定

| 観測した結果 | RPの判断 |
| --- | --- |
| 認可拒否、開始要求の期限切れ・不一致、invalid_grant | 開始失敗。セッションを発行せず、新規の開始要求からやり直す |
| 交換成功 | Bearerと正の残存秒数、scope、固定JWKSによるRS256署名・kid、iss、aud（clientId）、sub、nonce、iat・exp・auth_timeを検証。欠落・不正なら発行しない |
| 初回の有効性照会も許可 | 新しい不透明なCookie識別子を発行。サーバー側で主体・Access Token・期限を結び付ける。CookieはSecure、HttpOnly、SameSite=Lax、Path=/、Domainなし |
| RP Cookieや対応記録がない、RP期限切れ | 未認証。古い識別子を再利用しない |
| 照会が200のJSONでactiveが真、client_id・aud（resourceAudience）・subが登録値と検証済み主体に一致、scopeにopenidを含み、整数のexpが未来 | 今回だけ許可。更新系では別途OriginとCSRFも検証する |
| activeが偽、または期限到達 | 無効。対象RP記録を失効させる。削除・無操作期限・明示失効のどれかを推測しない |
| 正しい型で主体・client・対象・scopeが不一致 | 拒否。対象RP記録を無効にし、自動ログインで不一致を隠さない |
| RP保存先障害、OPのclient認証失敗、通信断、想定外のHTTP応答、必須値欠落・型不正など判定不能 | 許可しない。過去の成功で代用せず、未認証と断定しない。回復後に現在状態を照会する |

ID Tokenの期限はログイン検証に使う。RP記録の有効期限はAccess Tokenの絶対期限を超えず、更新用トークンは使わない。資産管理の通常のIntrospection成功は親の最終利用を更新するため、無操作中の定期照会でログインを延命しない。結果はキャッシュせず、処理開始前に対象RP記録が終了していないことも確認する。

## ログアウト結果と判定

開始時のAccess Tokenで対象を固定し、操作ID・browserProof・stateと元のRP記録の対応を通常のログインとは独立に保つ。終了用の /bansho/logout/callback ではブラウザーとの結び付けとstateを照合する。戻った事実だけで終了を確定しない。

| 同じ操作の結果 | RPの判断 |
| --- | --- |
| prepared / cancelled | 未実行 / 取消。終了を報告しない。利用再開には通常の有効性判定が必要 |
| 対象変更、targetMatchesが偽 | 別のログインを維持し、終了処理を止める。現在のAccess Tokenを省略した照会の真値だけでは対象一致を証明できない |
| ended | OPだけ終了済み。元のRP記録だけを無効化し、同じ対象のCookieを消す。新たな要求でCookieの欠落と対象記録の無効を確認してからcompleteを呼ぶ |
| completeの確定応答、またはstatusでcompleteを再確認 | 元のRP終了も確認できた場合だけ両側の終了を報告する。別のログインに結果を適用しない |
| 応答消失・結果不明 | 対象の利用を保留。終了要求を自動再送せず、同じ操作のstatusを照会する。OP終了後のRP処理が残れば本人の操作で再開する |
| 証明不正・結果保持期限超過 | 成功を報告しない。古い操作で終了せず、正規入口から現在状態を確認する |

終了中に発行された別のセッションや管理セッションを削除しない。OP終了後にRPの処理が残る間は同じブラウザーの新規開始・コールバックを保留する。OP単独終了や単なるトークン無効は、両側のログアウト完了を示さない。

<!-- links -->
[architecture]: ../architecture/asset-management-rp.md
[login]: user-auth.md
[logout]: logout.md
<!-- /links -->
