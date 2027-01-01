# ログアウトの連携設計

> 標準方式・図・詳細仕様・対象API／保存／接続の実装開始は本人了承済みです。UIは別途Mockで確認します。利用者向けの約束は了承済みの[ログアウト仕様][spec]を参照してください。

## 採用する方式

一般ユーザーには[OpenID Connect RP-Initiated Logout 1.0][standard]のLogout Endpointと、固定登録したpost_logout_redirect_uriを採用します。管理ログアウトはOIDCへ混ぜず、同一Originの管理APIで独立して行います。Front-Channel／Back-Channel Logout、Session Management、複数RPへの通知は採用しません。標準の入口と、番所と連携する第1者RP接続で必要な処理結果の照会を区別します。

標準はRPがOPのLogout Endpointへブラウザーを送り、OPが終了後に登録済みRPへ戻すための規則です。RP Cookie削除、Access Token失効、失敗時の表示をすべて規定するものではありません。番所の保存・即時拒否・結果確認の保証は、[詳細仕様][contract]に定める製品固有の仕様です。

| 案 | 評価 |
| --- | --- |
| RPのCookieだけ削除 | OPが残って入力省略で再ログインできるため、仕様を満たさない |
| 独自のOPログアウトだけ | OP終了自体は可能だが、標準の入口・戻り先を学び既製RPと接続する目的にはRP-Initiated Logoutが適する |
| RP-Initiated Logout＋既製RPのCookie終了 | 推奨。OPの明示確認、固定戻り先、RP終了の順に接続する |
| Front／Back-Channelによる複数RPの終了通知 | 保護対象1件の範囲では不要。全端末終了や多サイト展開へ拡張しない |

## 固定RPの能力と処理順の選択

[artifact lock][lock]はoauth2-proxy 7.15.6とsource commitを固定しています。[同じcommitのSignOut実装][rp-source]と[公式endpoint説明][rp-doc]を照合しました。

- /oauth2/sign_outはRP Cookieを消し、rdまたは固定ヘッダーの戻り先へ転送する。
- {id_token}は転送URLへ展開できるが、番所ではID TokenをURLへ入れない。
- backend_logout_urlの失敗はログへ記録されても、RPの終了処理全体の成功と結び付かない。OP終了を確定する手段に使わない。
- 現行nginxは/oauth2/start・callback以外の/oauth2/を404にしている。sign_outを任意のrdとともに公開せず、固定した内部subrequestからだけ使用する。

推奨順序は **OPで確認・終了 → RP Cookie終了 → 新しい要求で両方の終了を確認 → 完了表示** です。RPを先に終了すると、OP確認でキャンセルしても元の状態へ戻れないため、この順序を採りません。RPの独自改変、自作の認証gatewayやRPは作りません。nginx njsが所有する経路・要求保護・Cookie中継に接続処理を加えます。

## 構成と信頼境界

```mermaid
flowchart LR
    B["ブラウザー"] -->|対象確認・明示実行| O["番所OP：標準Logout Endpoint／画面・API"]
    B -->|固定の開始・戻り・結果確認| N["保護対象Origin：nginx njs"]
    N -->|内部subrequest：RP Cookie検証・削除| R["無改変oauth2-proxy"]
    N -->|固定TLS中継・client認証：要求準備／結果照会| O
    O --> D["D1：対象セッション・操作・終了結果"]
    B -->|管理ログアウト| A["管理画面・専用API"]
    A --> D
```

ブラウザーのquery・state・表示名は終了権限を証明しません。OPは現在の一般Cookieと対象セッションを照合し、実行時に同一Origin・CSRF・対象一致を検証します。RP側の結果照会はclient認証とブラウザーの操作証明を要求し、OP一般CookieをRPへ送りません。RP CookieとAccess Tokenを保護対象アプリへ渡さず、既存の都度Introspectionを維持します。

## 一般ログアウトの正常導線

保護対象アプリ本体の改修を前提にしない入口として、保護対象Originの固定パス/bansho/logoutを採用します。配置・操作・表示はMockで確認します。既存アプリのヘッダーへボタンを自動挿入しません。

```mermaid
sequenceDiagram
    participant B as ブラウザー
    participant N as nginx njs
    participant R as oauth2-proxy
    participant O as 番所OP
    participant D as D1
    B->>N: 固定ログアウト入口
    N->>R: 内部authで現在のRPを確認
    N->>O: client認証で対象準備（内部Access Token）
    O->>D: 親一般セッションへ操作を結び付ける
    O-->>N: 操作ID・state・ブラウザー操作証明
    N-->>B: RP Originの操作Cookie＋OPの固定Logout Endpointへ案内
    B->>O: 標準GET/POST要求（POSTのLax Cookieは前提にしない）
    O->>D: 短期要求の封印・証明hashを保存
    O-->>B: 独立HttpOnly Cookie＋303（要求UUIDのみ）
    B->>O: 確認GET（現在の一般Cookie）
    O->>D: 証明・期限を満たす要求を一度だけ消費
    O->>D: 現在のOP Cookieと準備対象を照合
    O-->>B: 対象確認・キャンセル・実行の画面
    B->>O: 同一Origin＋CSRFで明示実行
    O->>D: 対象親の終了と操作結果を原子的に確定
    O-->>B: 対象OP Cookie削除＋登録済みRP戻り先
    B->>N: 固定logout callback（state）
    N->>O: client認証＋操作証明で終了結果と対象を確認
    N->>R: 現在のRPが元の対象か確認後、内部sign_out
    R-->>N: 既製RPのCookie削除応答
    N-->>B: 検査済みCookie削除＋固定結果画面へ
    B->>N: 新しい要求でRP Cookie終了を確認
    N->>O: 対象OPの終了を再確認
    N-->>B: 両方終了の場合だけ完了案内
```

結果照会は標準のstate echoに成功を仮定せず、途中切断・偽造callback・部分完了を区別するための第1者接続の補助仕様です。標準Logout Endpointの一般のstateはRPが任意に指定する値として扱い、内部の操作証明へ読み替えません。

## 原子性と並行処理

一般セッションの削除で、既存の外部キーにより関連する認可要求・コード・Access Tokenを同じD1確定で削除します。操作結果の行は親へのcascadeで消さず、終了対象のhash・時刻とともに残します。原子的な判断行と削除の固定batchを使い、結果不明を単なる成功・失敗へ潰しません。

管理側も対象管理セッションだけを削除し、その区分の操作結果を残します。アカウント全体・別区分・別セッションをWHERE条件に含めて一括削除しません。管理ユーザーの追加・編集・削除の保存時認証と直列化し、ログアウト確定後の新規管理操作を拒否します。

コード発行・交換・Introspectionとログアウトは、D1確定時に親の現在状態を再検証します。先にログアウトが確定すれば後続発行・交換は拒否し、先に発行されてもログアウトで派生状態を失効させます。発行済みID Tokenの署名検証だけでは以後の保護要求を許可しません。

古い画面の操作ID・対象hashと現在のOP Cookieが不一致なら、新しいセッションを削除せず409で止めます。RP callbackでも準備時のRP状態との対応を確認し、別のRPログインへCookie削除を中継しません。OP終了後・RP未確認の同じブラウザーの新規start/callbackは一時停止し、進行中の確認へ案内する方針です。Cookie削除と新しいCookie発行の競合を減らすための接続制御で、別端末へは適用しません。

ブラウザーへの応答配送はD1と原子的にできません。受信済みの古い応答やブラウザー履歴を遠隔で取り消せるとは約束しません。callbackで保護要求と同じオンライン確認をしてから認証Cookieを中継し、遅着した旧状態が残っても次の要求で拒否します。競合で現在状態が変わった場合は完了表示を止め、新しい対象へ終了を読み替えません。

## 状態遷移と回復

```mermaid
stateDiagram-v2
    [*] --> Prepared: 対象と操作を結び付ける
    Prepared --> Cancelled: 本人がキャンセル
    Prepared --> OpEnded: 明示実行とDB確定
    Prepared --> Expired: 操作期限
    OpEnded --> RpPending: RP終了へ接続
    RpPending --> Complete: OP終了とRP Cookie欠落を新しい要求で確認
    RpPending --> CheckRequired: 通信・部分失敗・対象変更
    CheckRequired --> RpPending: 本人が対象を再確認して未完了部分を実行
    CheckRequired --> Complete: 両方の終了を確認
    CheckRequired --> CheckRequired: 確認不能
```

DB失敗は親削除と結果行をともにrollbackします。応答消失時は同じ操作の結果照会だけを行い、別の操作IDで自動再送しません。OP終了後にRPへ到達できなければ「OP終了・RP未確認」で停止します。再確認は同じ対象に限り、終了済みのログインを再作成しません。操作期限が切れても終了結果を復活・成功へ変更せず、本人が現在状態を確認して新しい操作へ進みます。

## 責務の分離と公開順

- Domainは対象区分・同一性・期限と終了／拒否／確認不能の判断を持つ。
- Applicationは準備・確認・確定・結果照会をそれぞれ単一UseCaseとし、UseCaseから別のUseCaseを呼ばない。共通検証はServiceに置く。
- Outbound Portは対象の条件付き削除・結果記録の原子的な確定と、結果の観測を分ける。D1 AdapterがSQL・時刻・固定batchを所有する。
- HTTP Adapterは標準要求、画面用JSON、client認証の補助APIを区別する。Cookie削除・応答変換は対象のHTTP境界で行う。
- RP/nginx接続は既製RPのCookie処理と、固定経路・操作証明・終了確認の接続だけを所有する。

OP終了処理・管理APIが揃っても、未了承の画面を公開しません。OIDC_LOGOUT_ENABLED（未指定false）とコード上の公開準備状態を分け、OP・RP接続・UIが整うまでDiscoveryへend_session_endpointを広告しません。既存のログイン・管理CRUDを止める設定変更はしません。旧OIDC_CONFIGへ新しい必須項目を黙って要求せず、ログアウト有効化時だけ追加登録を検証します。

## 検証条件

正常・キャンセル・期限切れ・重複、OP/RPの不一致、他端末・区分の維持、旧コード・Access Tokenの拒否、一般／管理の並行終了を確認します。保存失敗・確定後応答消失・RP到達失敗、終了済みと確認不能の区別、偽造state・操作Cookie欠落、未許可戻り先、署名・issuer・audience不正、旧hint・新しい対象、Cookie分割を含めます。

実OP・D1・固定版RP・実nginx/njs・Firefoxで、通常幅・狭幅とログアウトから再アクセスまで確認します。固定応答・独自クライアントだけでは相互運用済みとしません。本番設定適用・秘密登録・デプロイとWorkers Freeへの適合は別に確認します。

## 合意した範囲

1. 一般側はRP-Initiated Logoutを採用し、OPでの明示確認・終了を先に行う。
2. 既製RPを改変せず、nginxの固定入口と結果確認でつなぐ。処理結果照会は標準外の第1者補助仕様と区別する。
3. 管理側は同一Origin APIで独立して終了する。
4. 同じブラウザーでOP終了後・RP未確認の間は新規ログイン開始・callbackを一時停止し、現在の確認へ案内する。

これらと[詳細仕様][contract]は本人了承済みで、対象API・保存・接続の製品実装へ進みます。UIの配置・文面・操作は別途Mockで確認します。

<!-- links -->
[spec]: ../specs/logout.md
[contract]: ../detail-specs/logout.md
[standard]: https://openid.net/specs/openid-connect-rpinitiated-1_0.html
[rp-doc]: https://oauth2-proxy.github.io/oauth2-proxy/features/endpoints/
[rp-source]: https://github.com/oauth2-proxy/oauth2-proxy/blob/ea755ac07aa200acc22e02f95d25b91de6c9fe20/oauthproxy.go
[lock]: ../../scripts/oidc/oauth2-proxy.lock.json
<!-- /links -->
