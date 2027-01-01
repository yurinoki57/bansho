# 複数アプリのSSO検証

[SSO設計][design]に沿って、[アプリAのセッション][web-app]を維持した状態でアプリBを開く。番所側の認可・交換はルートでの `npm test` に含まれる[複数RPの試験][flow]で確認する。以下の画面・Cookie・通信は外部RPを用意して検証する。

## 準備

[アプリAの結合検証][first]に加え、[登録例][operations]に沿ってアプリBを別ホストに用意する。両RPでissuerを揃え、clientId・秘密・宛先・戻り先を分ける。両方を許可した架空の利用者と独立したブラウザープロファイルを二つ用意する。通信の記録にはCookie・コード・トークンの値を残さない。

## 手順と期待結果

1. 一方のブラウザーでアプリAにログインし、アプリBの保護ページを直接開く。未認証の案内に保護データが含まれず、APIと更新通知も匿名では利用できないことを確認する。
2. アプリBでログインを選ぶ。番所の一般ログインが有効で再認証の指定がなければ、再入力なしで元のページへ戻る。両RPの主体と本人確認時刻が一致し、各Cookieが発行元のホストにだけ送られることを確認する。
3. もう一方のブラウザーでは本人確認が必要になることを確認し、独立したログインを作る。
4. 最初のブラウザーでアプリBから全体ログアウトを確定する。両RPで次の保護要求が401となり、再ログインには本人確認が必要になる。別ブラウザーの利用は継続できる。アプリAを起点にしても同様に確認する。

<!-- links -->
[first]: rp-integration-verification.md
[flow]: ../../backend/tests/multi-rp-flow.test.ts
[operations]: ../operations/cloudflare-operations.md
[design]: ../architecture/multi-app-sso.md
[web-app]: ../detail-specs/rp-session.md
<!-- /links -->
