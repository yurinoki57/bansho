# アプリ利用権限の管理と移行

> 本人了承済みの詳細設計とMock v1。対象は[アプリ利用権限][spec]の管理と保存。[失効反映][revocation]の認可・トークン発行時の照合は別の責務とする。

## 管理者が行う操作

一般ユーザー一覧の「利用権限」から開く。既存の管理認証を使い、別の配備用資格情報や直接SQL操作を日常の変更に使わない。ID・表示名の編集とは分ける。

- アプリごとの許可と、全アプリに優先する利用停止を分ける。停止中も許可を見直せる。解除時に有効になるアプリと、停止時に全端末のログインが終了することを確定前に示す。
- 新規作成では許可なし。一覧から改めて選ぶ。変更確認で差分と影響を確認し、確定後にだけ保存する。取消では保存しない。競合時は未保存の入力と現在値を表示し、現状から選び直す。結果不明時は再送せず、現在値だけを再取得する。

## データの関係

```mermaid
erDiagram
    general_user ||--o{ app_grant : "許可する"
    general_user ||--o{ general_session : "停止時に全件削除"
    registered_app ||--o{ app_grant : "設定で照合"
    general_user {
        text internal_id PK
        integer version
        integer suspended
    }
    app_grant {
        text general_user_id FK
        text client_id
        text grant_id UK
    }
    registered_app {
        text client_id PK
        text display_name
    }
```

登録アプリは[既存の登録設定][registry]から取得する。D1の general_user に suspended（0/1、既定0）を追加する。app_grant は利用者内部IDと client_id の組を主キーとし、利用者削除で連鎖削除する。許可のない組は行なし。付与ごとに新しいUUIDを発行し、変更しない組の grant_id は維持する。剥奪は行を削除し、再付与や同名ユーザーの再作成で旧記録と一致させない。

client_id は同じアプリの間だけ固定し、D1管理では登録廃止時に対象IDの全許可と登録を一括で削除する。廃止済みIDの転用は禁止する。表示名変更・秘密の更新では許可を引き継ぐ。廃止したIDを再登録する場合も新しいIDを割り当てる。

## 更新の境界

```mermaid
sequenceDiagram
    actor A as 管理ユーザー
    participant UI as 管理画面
    participant API as 番所の管理API
    participant DB as D1
    A->>UI: 一覧から利用権限を選択
    UI->>API: 対象の取得と更新用トークン発行
    API-->>UI: 対象・版・停止状態・登録アプリと許可
    A->>UI: 変更内容を確認して確定
    UI->>API: 変更後の希望状態・取得時の版と登録集合
    API->>API: 認証・Origin・入力・登録集合を検証
    API->>DB: 管理セッション・CSRF・版を再検査して一括更新
    alt 確定
        DB-->>API: 変更後の状態
        API-->>UI: 確定した結果
    else 競合
        API-->>UI: 409・再取得して比較
    else 応答消失
        UI->>API: 再送せず現在値を照会
    end
```

- [一般ユーザー管理契約][admin]の認証、Origin、更新用CSRF、no-store、JSON検証、エラーを継承。管理ユーザーに限定する。既存の一覧・編集DTOを変えない。
- GET /api/admin/users/:id/access は user（既存参照DTO）、suspended、apps（各 clientId、displayName、allowed）、registryVersion を返す。registryVersion は表示順に依存しない公開項目とD1管理時の登録全体の版から計算する。秘密や内部の登録照合値は返さない。登録設定が取得不能なら許可を空集合として上書きしない。
- PUT 同経路は expectedVersion、registryVersion、suspended、allowedClientIds（重複なしの登録ID配列）を受け、成功時は200とGETと同形の結果。更新用トークンを X-CSRF-Token に渡す。未登録・重複・型不正は400、対象消失は404、版・登録集合の変更は409。設定変更中は書き込みを停止し、異なる設定版の同時運用を避ける。
- 読取用Queriesと更新UseCaseを分ける。D1の単一batchで管理セッション・操作トークン・版を照合し、差分だけ反映、停止への遷移時は当人の全 general_session を削除し、版更新とトークン消費まで原子的に確定する。既存の外部キーで配下のコード・トークンも失効する。解除時は親を復元しない。変更なしの再適用で付与識別子を変えない。拒否・競合で一部だけ変更しない。保存後の確認不能は503 RESULT_UNKNOWN。操作を再送しない。

## 移行と検証

1. 一般認証と各アプリの受付を止め、処理の終了を確認。復旧用の退避を行う。既存の許可を履歴から推測せず、管理者が利用者と登録アプリの組を事前に確認する。実データをリポジトリへ入れない。
2. スキーマ追加後は全員が未停止・許可なし。少人数のため同じ管理画面から確認済みの組だけを設定する。再開時はGETで確認し一致する対象は飛ばす。未確認の組は許可しない。途中失敗を成功として続行しない。
3. 確認済みの組と実際の許可を双方向で突き合わせる。許可を強制する認証経路が揃うまで一般利用を再開しない。旧一般セッションは切替時に失効させ、管理ログインを維持する。確認に失敗したら受付を止めたまま差分修正・再検算する。復旧時に古い許可や失効前のセッションを復活させない。
4. 隔離データで管理者以外の拒否、停止中の剥奪、再付与、削除と同名再作成、競合、同時送信、途中失敗、応答消失、登録変更と移行再実行を検証する。実環境の移行は含めない。

<!-- links -->
[spec]: ../specs/app-grants.md
[revocation]: ./session-revocation.md
[registry]: ./multi-rp-registration.md
[admin]: ../detail-specs/admin-users.md
<!-- /links -->
