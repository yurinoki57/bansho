# Webアプリと番所の結合検証

番所をOP、業務APIを持つWebアプリをRP（アプリA）とする。[セッション判定][session]に沿って、番所単体で検査できる範囲と外部RPでの確認を分ける。

## 番所の自動試験

リポジトリのルートで[開発手順][setup]に従って依存導入からビルドまで済ませ、`npm test` を実行する。

- [Introspection試験][introspection]で無操作期限の直前と到達時、失効時の応答と最終利用時刻を確認する。
- [一般ログアウト試験][logout]で対象の親に結び付いたコードとトークンが使えなくなり、独立した一般セッションと管理セッションが残ることを確認する。
- [単一登録の移行][registration]と[複数登録][multi]では、既存登録の保持と、別RPのコード・秘密・戻り先の混用拒否を確認する。

## 外部RPでの確認

別途、隔離したHTTPS環境にアプリAを用意する。上記の登録例のURLを検証用のものに置き換え、番所とRPでissuer・clientId・宛先・両戻り先を照合する。架空の利用者にアプリAの利用を許可し、空のテスト用DBを用いる。

1. 未認証で保護画面を開くとログインへ進み、業務APIのGET・POSTは401になることを確認する。内部の稼働確認を外部へ公開しない。
2. 本人確認、コード交換、ID Token検証、初回照会の成功後にだけRPセッションが発行されることを確認する。テストデータを1件登録し、再読み込み後の表示と保存件数を照合する。
3. ログアウトを取り消し、戻り先の再読み込みで取消を再送せず利用を続けられることを確認する。次に終了を確定し、旧セッションでのAPI拒否と、別タブや履歴復帰時の保護データ非表示を確認する。
4. 新しいセッションで照会先の応答を一時的に503にする。保護画面・APIが503となり更新が保存されないこと、復旧後に再照会してから利用できることを確認する。障害の再現は隔離環境に限る。

<!-- links -->
[setup]: ../../README.md
[multi]: ../architecture/multi-rp-registration.md
[session]: ../detail-specs/rp-session.md
[registration]: ../operations/rp-registration-migration.md
[introspection]: ../../backend/tests/oidc-introspection.test.ts
[logout]: ../../backend/tests/general-logout.test.ts
<!-- /links -->
