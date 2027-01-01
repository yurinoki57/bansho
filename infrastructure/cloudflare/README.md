# 管理画面と管理APIのCloudflare Access

このディレクトリは独立したTerraformルートです。ローカル開発には不要です。[検証環境の操作][ops]では、Dashboardで管理経路を保護する方法も選べます。Terraformを採用する場合は、移行後の設定変更をこちらに一本化します。

| 管理対象 | 設定 |
| --- | --- |
| Accessアプリ | 指定したworkers.devホストの `/admin` と `/api/admin`（各配下を含む）、同じWorkerのpreview |
| 再利用可能な専用ポリシー | 指定したメールアドレス1件だけを許可。番所の管理ログインは別途必要 |

一般ログイン、OIDC、共通資産はAccessの対象外です。previewの有効化、Worker、D1、Binding、cronは引き続きWranglerが管理します。Zero Trustの初期設定、本人認証方法、トークンとstate保管先は事前に用意します。

## 設定の検査

Terraform 1.10以上の1系を使います。このディレクトリで、実際の資格情報を渡す前に次を実行してください。テストはモックを使います。

```sh
terraform init -backend=false
terraform fmt -check
terraform validate
terraform test
```

## 保存先の選択

初回の取り込み前に決めます。別の環境のstateと混ぜず、既存の管理元がある場合は重複して取り込まないでください。

- **ローカル** — backendの例をコピーせず、所有者だけが読める作業領域で `terraform init` を実行します。stateのバックアップと復元は利用者が管理します。
- **R2** — [Cloudflareの手順][r2]に従い非公開の専用バケットを用意します。`backend.tf.example` を `backend.tf` にコピーし、`r2.hcl.example` の非公開のコピーに対象のバケット、キー、アカウント固有のS3互換エンドポイントを指定します。対象バケットだけにObject Read & Writeを付与し、そのS3互換キーを実行プロセスの `AWS_ACCESS_KEY_ID` と `AWS_SECRET_ACCESS_KEY` に渡します。AWSアカウントは不要です。

```sh
terraform init -backend-config=/private/path/r2.hcl
```

R2では[ロックファイル][lock]を使用します。運用開始前に、同じstateで1つ目のplanがロックを保持している間に別端末から `terraform plan -lock-timeout=0s` を実行し、ロック取得エラー、先行処理終了後の再取得、stateの不変を確認します。競合時は保持者と処理結果を確認し、ロックを無効化して続行しません。

## 既存設定の取り込み

1. 対象アカウントのAccess: Apps and Policies Readを持つ専用トークンを `CLOUDFLARE_API_TOKEN` で渡します。Wranglerのデプロイ用トークンとは分けます。
2. `terraform.tfvars.example` を参考に、Git外の非公開のファイルか `TF_VAR_変数名` で入力します。既存アプリの名前・ホスト・previewのWorker ID、本人専用ポリシーの名前・メールアドレスを照合してください。Worker IDはスクリプト名とは異なります。ポリシーを他のアプリと共有している場合は移行を止め、管理元を確認します。
3. `terraform state list` と保存先を確認します。新規stateで既存の2資源を引き継ぐ場合だけ `imports.tf.example` を `imports.local.tf` としてコピーし、各IDを置き換えます。例のポリシーIDはアプリ内のルールのIDではなく、再利用可能なポリシーのIDです。
4. 以下のplanを確認し、**import 2件、追加・変更・削除すべて0件**のときだけ保存した計画を適用します。差分があれば、現在の設定・対象ID・入力・providerの既定値を照合し、意図しない差分を設定に反映しません。

```sh
terraform plan -out=/private/path/import.tfplan
terraform apply /private/path/import.tfplan
terraform state list
terraform plan -detailed-exitcode
```

5. 2資源の登録と通常planの終了コード0を確認し、取り込み専用のファイルと保存計画を片付けます。管理経路は匿名でAccessへ、一般ユーザーは保護対象アプリから番所のログイン画面へ進むことを確認してください。途中で失敗したら既存stateとクラウド側を再照合します。
6. 後日の変更には別途Accessの書き込み権限と変更内容のレビューが必要です。新規環境の場合も、既存資源がないことを確認してから作成計画を審査します。両資源の削除を防ぐ設定はリソース定義そのものを消す操作までは防ぎません。

## 非公開の情報の扱い

state、保存計画、変数、providerの出力にはメールアドレスやIDが含まれます。既存ポリシーを更新せず取り込むため、メールアドレスはTerraformの表示上の機密属性を付けていません。端末出力やデバッグログを公開せず、共有CIへ実値を渡さないでください。資格情報は環境変数で一時的に渡し、backend設定や引数には含めません。所有者だけがアクセスできるディレクトリは0700、ファイルは0600にします。

<!-- links -->
[ops]: ../../docs/operations/cloudflare-operations.md
[r2]: https://developers.cloudflare.com/terraform/advanced-topics/remote-backend/
[lock]: https://developer.hashicorp.com/terraform/language/backend/s3#state-locking
<!-- /links -->
