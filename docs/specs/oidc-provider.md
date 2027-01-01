# OIDC Providerの対応範囲

## 概要

番所は、本人所有の事前登録した各クライアントと保護対象に対して、Authorization Code Flowによるログインを提供するOpenID Provider（OP）です。ID・パスワードで一般ユーザーを認証し、認可コードをID Token・Access Tokenへ交換し、UserInfoでユーザー情報を提供します。保護対象側のRelying Party（RP）には既製のoauth2-proxyを使います。

本書は、主要な標準機能に対する番所の対応範囲と制約の索引です。製品全体の目標・完成条件は[製品仕様][product]、利用者の操作と見える結果は[一般ログイン仕様][user-login]、要求・応答・保存の厳密な仕様は[OIDC詳細仕様][contract]を参照してください。構成と選択理由は[一般認証の設計][architecture]を参照してください。

## 表の読み方

- **対応**：その行に記した機能を提供します。関連規格のすべての選択肢への対応を意味しません。
- **限定対応**：方式・属性・用途の一部だけを提供します。利用できる範囲を同行に示します。
- **非対応**：機能を提供しません。対応予定や開発順序を意味しません。

OIDCは[Core][oidc-core]に加え、[Discovery][oidc-discovery]、[動的client登録][oidc-registration]、[ログアウト][oidc-logout]等の関連仕様を持ちます。下表は主要機能を把握するための分類であり、各機能の必須・任意の区分や全規定を網羅する適合性チェックリストではありません。任意機能や別仕様を単純に数えた対応率は示しません。

## OIDCの主要機能と対応範囲

| 主要機能 | 目的 | 対応状況 | 番所が提供する範囲・制約と詳細参照 |
| --- | --- | --- | --- |
| Provider情報の公開（Discovery） | RPが接続先・対応方式を知る | 対応 | 固定issuerの`/.well-known/openid-configuration`でmetadataを公開します。[公開metadata][metadata-contract] |
| Providerの探索（Issuer Discovery） | 利用者の識別子からOPの場所を見つける | 非対応 | WebFingerによる探索は提供しません。RPには固定issuerを設定します。[構成設計][architecture] |
| 認可エンドポイント | 認証要求を受け付け、結果を登録済みRPへ返す | 対応 | client・戻り先・scope・要求を検証し、短期の認可コードを発行します。応答はqueryとform_postです。[認証要求と標準応答][authorization-contract] |
| Authorization Code Flow | 認可コードをサーバー間でトークンへ交換する | 対応 | `response_type=code`、`grant_type=authorization_code`を提供します。コードの一度限りの交換と再利用時の拒否を行います。[Token Endpoint][token-contract] |
| Implicit／Hybrid Flow | 別の応答方式で認証結果を受け取る | 非対応 | Code Flowに限定します。[構成・選択理由][architecture] |
| ユーザーの本人確認 | OPが一般ユーザーを認証する | 限定対応 | ID・パスワードを使います。パスキー・多段階認証・外部ログインは提供しません。認証手段の選択は番所の製品方針であり、OIDCがパスワード認証を必須にする意味ではありません。[利用者向け仕様][user-login]・[製品の対象外][product-exclusions] |
| 既存ログインの再利用・再認証 | 入力省略と再入力の必要性を制御する | 限定対応 | `prompt=none/login`と`max_age`に対応します。`prompt=consent/select_account`等は提供しません。[認証要求と標準応答][authorization-contract] |
| 同意・認可の取得 | clientへ渡す情報の範囲を許可する | 限定対応 | 本人所有の第1者clientを登録時に事前承認します。第三者client向けの対話式同意画面は提供しません。[設定・初期有効化][configuration-contract] |
| Token Endpoint・client認証 | 正当なclientにトークンを発行する | 限定対応 | `authorization_code`と`client_secret_basic`を提供します。公開clientや他のclient認証方式は提供しません。[Token Endpoint][token-contract] |
| ID Token | 認証した主体と認証時刻等を署名付きで伝える | 対応 | RS256署名JWTと`iss/sub/aud/iat/exp/auth_time`、要求に含まれた`nonce`を提供します。他の署名方式・暗号化ID Tokenは提供しません。[Token Endpoint][token-contract] |
| 公開鍵の提供（JWKS） | RPがID Tokenの署名を検証する | 対応 | 現行署名鍵と設定された旧鍵の公開情報だけを返します。鍵交換の設定・保持条件は[署名鍵の仕様][keys-contract]へ集約します。自動鍵交換の提供を意味しません |
| UserInfo・scope・標準属性 | 認証したユーザーの情報をRPへ返す | 限定対応 | `openid`で`sub`、`profile`で`name/preferred_username`を提供します。`email/address/phone`等のscope・属性は提供しません。[UserInfo][userinfo-contract] |
| 詳細な属性要求・属性提供形式 | 必要な属性や認証条件を細かく指定する | 非対応 | `claims`パラメーターによる選択、集約・分散claims、署名・暗号化UserInfo応答を提供しません。[公開metadata][metadata-contract]・[UserInfo][userinfo-contract] |
| 主体識別子の方式 | RPがユーザーを安定して識別する | 限定対応 | public subjectを使い、`sub`は一般ユーザーの不変の内部IDです。pairwise subjectは提供しません。[公開metadata][metadata-contract]・[Token Endpoint][token-contract] |
| Request Object・参照による要求 | 認証要求をJWTや参照先で渡す | 非対応 | `request/request_uri`を受け付けず、対応する標準エラーを返します。[認証要求と標準応答][authorization-contract] |
| client登録 | RPの接続情報・資格情報を登録する | 限定対応 | [管理画面][connected-apps]で最大8件のconfidential clientを事前登録します。動的登録APIは提供しません。[設定・初期有効化][configuration-contract] |
| オフライン利用・Refresh Token | 利用者の再操作なしにトークンを更新する | 非対応 | `offline_access`を受け付けず、Refresh Tokenを発行しません。[公開metadata][metadata-contract]・[認証要求と標準応答][authorization-contract] |
| 標準ログアウト・セッション連携 | RPからのログアウトやRPへの終了通知を行う | 限定対応 | 明示有効化した各登録clientにRP-Initiated LogoutのGET/POST・確認・登録済み戻り先を提供します。Front-Channel／Back-Channel Logout、Session Managementは提供しません。[ログアウト仕様][logout-contract] |

## 関連するOAuth機能と保護対象への適用

以下はOIDC Coreの機能一覧と区別するOAuthの機能、および番所の利用構成です。

| 機能 | 対応状況 | 番所での用途・制約と詳細参照 |
| --- | --- | --- |
| [PKCE][pkce] | 限定対応 | コード横取り対策としてS256を必須にします。plainは受け付けません。[認証要求と標準応答][authorization-contract] |
| Access Tokenの発行 | 対応 | 認可コードの交換で不透明なAccess Tokenを発行し、client・対象・scope・親一般セッションへ対応付けます。ID Tokenと用途を区別します。[Token Endpoint][token-contract] |
| [Token Introspection][introspection] | 対応 | 認証済みclientへAccess Tokenの現在の有効性を返します。期限・親セッション・ユーザーの現在状態を確認し、無効と確認不能を区別します。[Introspection][userinfo-contract] |
| 保護対象への都度確認 | 対応 | nginxがRPの認証結果とIntrospectionの結果を各保護要求で照合します。削除・失効・期限切れ・確認不能では通さず、判断をキャッシュしません。これはOIDCログインに追加する製品構成です。[構成設計][architecture] |

## 適合性・検証との境界

この対応範囲は、事前登録したclientによるログインと、それぞれの保護対象の利用を目的とします。OIDC全仕様への対応、任意のRPとの相互運用、適合性認証の取得を表しません。非対応の標準機能をすべて追加することを、製品の完成条件にはしません。

通常のログアウト操作とOIDCの標準ログアウト連携は別の機能です。[製品仕様][product]の目標・完成条件にあるログアウトを、本書の対応表だけから利用可能と解釈しません。

相互運用と拒否条件の検証方法・証跡の対応は[OIDC結合検証][verification]、既製RPの設定と確認は[RPの設定・起動][rp-operations]を参照してください。ローカルの成功と実際のデプロイ先のCPU予算・到達制限・運用確認を区別します。本書へテスト件数・実行日・IssueやPRの状態を複製しません。

## 更新方針

対応範囲を追加・変更するPRで、本書と対応する仕様・詳細仕様・Discovery metadataを同時に整合させます。厳密な要求・応答・保存条件は詳細仕様へ、選択理由・図は設計へ置き、対応表から参照します。将来候補や未確定の採用方式を「対応予定」として表へ追加しません。作業の範囲・完了条件・進捗はGitHub Issue・PRを参照してください。

<!-- links -->
[logout-contract]: ../detail-specs/logout.md
[product]: ./product.md
[product-exclusions]: ./product.md#初期版の対象外
[user-login]: ./user-login.md
[contract]: ../detail-specs/user-auth.md
[configuration-contract]: ../detail-specs/user-auth.md#設定初期有効化
[keys-contract]: ../detail-specs/user-auth.md#署名鍵とライブラリ
[metadata-contract]: ../detail-specs/user-auth.md#公開metadata
[authorization-contract]: ../detail-specs/user-auth.md#認証要求と標準応答
[token-contract]: ../detail-specs/user-auth.md#token-endpoint
[userinfo-contract]: ../detail-specs/user-auth.md#userinfoとintrospection
[architecture]: ../architecture/user-auth.md
[verification]: ../verification/oidc-integration-verification.md
[rp-operations]: ../operations/oidc-rp-operations.md
[oidc-core]: https://openid.net/specs/openid-connect-core-1_0.html
[oidc-discovery]: https://openid.net/specs/openid-connect-discovery-1_0.html
[oidc-registration]: https://openid.net/specs/openid-connect-registration-1_0.html
[oidc-logout]: https://openid.net/specs/openid-connect-rpinitiated-1_0.html
[pkce]: https://www.rfc-editor.org/rfc/rfc7636.html
[introspection]: https://www.rfc-editor.org/rfc/rfc7662.html
[connected-apps]: ./connected-apps.md
<!-- /links -->
