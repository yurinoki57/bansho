# Cloudflare検証環境のデプロイ仕様

本書は検証環境に提供するデプロイの振る舞いを定義します。デプロイ済みであることや、実環境操作への許可を示すものではありません。

## 目的と範囲

workers.devの独立した検証環境で、管理ログインを確認しながら継続開発できるようにします。管理経路を運用者本人に限定し、実利用者のデータは扱いません。管理ログイン自体の振る舞いは[管理ログイン仕様][login]を参照してください。DNS・独自ドメイン・Workersの有料プラン・自動デプロイは導入しません。

## 受け入れ条件

```gherkin
Feature: 独立したCloudflare検証環境へのデプロイ

  Scenario: デプロイ前に対象を確認する
    Given 運用者が承認した検証環境の非公開の設定が存在する
    When デプロイまたはDB変更を準備する
    Then 認証先と設定先のアカウントが一致することを確認する
    And WorkerとDBと接続先URLが承認した対象と一致することを確認する
    And 不一致や確認不能では変更を開始しない

  Scenario: 管理画面と管理APIを本人に限定する
    Given 検証環境をデプロイしている
    When 入口保護を通過していない利用者が管理画面または管理APIにアクセスする
    Then アプリケーションへ到達する前に認証を求めるか拒否する
    When 運用者が入口保護を通過する
    Then 管理ログイン画面を利用できる
    And 番所で未認証なら管理内容を表示しない
    And 正しい管理ユーザーの資格情報で共通枠へ進める

  Scenario: 一般認証と管理認証の入口を分ける
    Given 管理経路をCloudflare Accessで保護している
    When 一般ユーザーやRPがログイン・OIDC・共通資産にアクセスする
    Then Cloudflare Accessの資格情報を求めず番所の認証と認可を適用する

  Scenario: 既存のAccess設定を任意でTerraformに取り込む
    Given 既存の本人限定ポリシーと管理経路・previewを保護するアプリがある
    When 同じ設定を専用stateへ取り込む
    Then 通常planで作成・更新・削除がない
    And TerraformとR2を使わない環境でも従来のアプリ開発とデプロイを行える

  Scenario: 追加の公開入口を作らない
    Given 許可したworkers.devの入口が存在する
    When 新しいアプリケーション版をデプロイする
    Then 同じ固定Originで動作する
    And previewとversionの別URLを有効化しない
    And 追加のドメインや経路を作らない

  Scenario: 更新してもアカウントを保持する
    Given 検証用の管理ユーザーが存在する
    When 品質検査済みの版を同じ環境へデプロイする
    Then 同じアカウントで管理ログインできる
    And 管理ユーザーの再作成や上書きを行わない

  Scenario: Workerを正常な版へ切り戻す
    Given 識別済みの正常版が現在のDBと互換性を持つ
    When 運用者がその版への切り戻しを実施する
    Then デプロイ後の版と主要導線を確認する
    And DBを過去時点へ戻さない
    And 互換性や結果を確認できなければ入口を再開しない

  Scenario: DB復旧後に過去の認証を復活させない
    Given 入口と定期処理と運用者のDB書込みを停止している
    When 承認した復旧点へDBを復旧する
    Then アカウントとschemaの整合を確認する
    And 全セッションと認証前状態と試行制限状態を無効化する
    And 復旧前のセッションで管理内容へ到達できないことを確認する
    And 正しい資格情報で新たにログインできることを確認して再開する

  Scenario: Freeの適合を実測で判断する
    Given KDFを変更していない独立した検証環境が存在する
    When 合意した少数の通常と連続と並行の要求を測定する
    Then KDF単体とログイン全体の負荷を区別して記録する
    And 観測できなかった項目を未測定として示す
    And 利用枠を超える場合は停止して運用者へ判断を求める
    And プラン変更やKDFの弱化を自動実行しない
```

具体的な設定・操作と失敗時の扱いは[デプロイの詳細仕様][contract]、選択理由と構成・操作の図は[デプロイ設計][architecture]を参照します。実値・適用結果・費用確認は非公開の運用記録へ置き、製品文書へ複製しません。

<!-- links -->
[login]: admin-login.md
[contract]: ../detail-specs/cloudflare-deployment.md
[architecture]: ../architecture/cloudflare-deployment.md
<!-- /links -->
