# Webアプリと番所の責務分担

## 採用方式と前提

Webアプリ（アプリA）のFastAPIをOIDCのRelying Party（RP）とし、番所をOpenID Provider（OP）とする。この構成例では、nginxが画面・業務API・認証専用経路をFastAPIへ転送する。共通の静的ファイルだけを直接配信し、HTMLの配信可否はFastAPIで判定する。SPA内の遷移や直接のAPI要求に対しては、HTML配信時の許可を使い回さない。

```mermaid
flowchart LR
  B[ブラウザーとSPA] -->|アプリAのCookie| N[アプリA nginx]
  B -->|番所のCookie・本人確認| O[番所 OP・一般セッション管理]
  N -->|許可した共通静的ファイルのみ| S[静的配信]
  subgraph A[アプリA FastAPI]
    R[RP・サーバー側セッション管理]
    R -->|許可した画面要求| H[固定のSPA HTML]
    R -->|許可したAPI要求| U[業務処理]
  end
  N -->|画面・API・認証入口| R
  R -->|コード交換・要求ごとの有効性照会・終了確認| O
  U --> D[(業務DB)]
```

矢印は要求の向き。ブラウザーは各Originに対応するCookieだけを送る。RPのCookieは不透明な識別子とし、トークンとclient secretはサーバー側に置く。番所は一般ユーザーを認証し、親セッションと発行した資格情報を管理する。アプリAはログイン開始・コールバック、RPセッション、画面配信、業務APIの許否、表示済みデータの破棄、ログアウトの接続を担当する。一般ユーザーと管理ユーザーの認証は独立させる。

認証・終了結果の扱いは[セッション判定案][session]を参照する。

## 方式比較

| 観点 | nginx＋oauth2-proxy | FastAPI内のRP |
| --- | --- | --- |
| SPAとAPI | 既存の静的配信を維持しやすい。画面とAPIの応答の出し分け、直接のAPI到達制限を別に設計する | HTMLと業務APIの入口で同じ判定を使える。nginxのHTML転送とFastAPIの配信処理が必要 |
| 学習 | 標準RPの設定とプロキシ間の信頼境界を追える | 認証要求と応答の対応、失効、業務処理へ進める条件をアプリのテストで追える |
| 運用 | RPプロセス、nginxの内部照会とログアウト連携の設定・更新を管理する | 別プロセスは不要。RPライブラリの更新、セッションの保管・期限管理とCSRF対策をアプリAが引き受ける |
| 障害 | RPと照会用の内部経路の両方で拒否を徹底する | RPストアやOPへの照会が失敗したらHTML配信・業務処理の前で拒否する。FastAPI停止中は画面も開けない |

この例では、直接のAPI要求もアプリ自身で検証できることと、失効時の判定を一か所で追えることを優先する。nginxは許可元とHostの制限・TLS終端・転送を担当し、利用者を示す外部ヘッダーを認証根拠にしない。直接のindex.htmlや汎用のファイル探索による別経路を残さない。内部healthは保護データを返さず、OPの稼働に依存させない。

[一般ログイン契約][oidc]と[ログアウト契約][logout]のoauth2-proxy・nginx固有の処理は既存の検証構成に適用する。アプリAでは同じOPの単一client登録を使い、検証用RPとは環境を分ける。同一OPへの複数RPの同時登録やSSOは扱わない。

<!-- links -->
[session]: ../detail-specs/rp-session.md
[oidc]: ../detail-specs/user-auth.md
[logout]: ../detail-specs/logout.md
<!-- /links -->
