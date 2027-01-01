# バックエンド開発ルール

[共通ルール][common-rules]、対象の仕様・詳細仕様・アーキテクチャ設計を前提とする。[バックエンドレビューガイド][review-guide]で遵守を確認する。Python・FastAPI・Pydantic・SQLite等への言及は、その技術を採用した場合の規約であり、採用そのものを意味しない。

## 1. 構成と責務

- Inbound AdapterはHTTP等の入力検証と応答への変換を担当する。認証・認可・ユーザー管理の業務規則と、DBへの読み書きを経路関数に混在させない。
- Domainは業務上の値・規則を持ち、Application・Adapter・フレームワークへ依存しない。
- 入力値の不変条件はDomainの生成処理で守り、Applicationが検証済みモデルを作って判断を呼ぶ。複数モデルにまたがる規則は必要なポリシーに置く。暗号・乱数等のPortはApplicationが所有し、Domainへ値・照合結果・時刻を明示的に渡す。
- 保存時の再検証・原子性が必要な規則は、Domainの事前判断だけで確定しない。SQLの条件とDomain規則の対応を設計へ明記し、同じ状態・時刻に対する判断と保存結果の比較で不整合を検出する。技術的な保存形式・DB行はAdapterで変換する。
- Applicationはユースケースを実行し、必要なRepository等のインターフェースを所有する。SQL、DB接続・例外・行型、HTTPの型を内側へ漏らさない。
- 依存は`Inbound Adapter → Application → Domain`、`Outbound Adapter → ApplicationのOutbound Port`（必要ならDomain）とする。DI・起動入口が具体的な実装を組み合わせる。グローバルなDB接続等を経路やユースケースから暗黙に取得しない。
- 入力側AdapterはInbound Portを介してユースケースを呼び、ユースケースはOutbound Portを介して外部処理を呼ぶ。PortはApplicationが所有し、入力と出力の方向を分ける。
- 未使用のDomain、Repository、Port、Adapterや空のディレクトリを先行作成しない。規約のために未使用の抽象を追加しない。
- 複数の操作窓口を提供する場合は共通のユースケースを通し、窓口ごとに異なる更新規則や認可判定を持たせない。

### UseCaseの公開境界と共通処理

- UseCaseクラスの公開業務メソッドは1つだけとする。生成・初期化用コンストラクタは数えず、内部補助メソッドは非公開にする。
- 本番コードで公開業務メソッドを呼ぶのは、Inbound Portを介するInbound Adapterだけとする。HTTP・CLI・定期実行等の入力を受ける役割で判断し、DIによる生成・注入とテストの検証呼び出しは業務呼び出しから区別する。起動入口がAdapterを兼ねる場合も、入力の変換・結果の扱いと依存組立てを区別する。
- UseCaseから別のUseCaseを呼ばない。具象クラスへの直接呼び出しだけでなく、Inbound Port・コールバック等を介した間接呼び出しも禁止する。
- 複数UseCaseの共通処理は`application/services/`のServiceクラスへ切り出し、各UseCaseから呼ぶ。Service経由で別のUseCaseを呼ぶ迂回も禁止する。ServiceはApplication内の共通手順を所有し、Domainの業務規則やOutbound Portとの境界を維持する。
- Inbound AdapterがServiceを直接呼んだり、複数操作をまとめたファサードでUseCaseの単一公開メソッドを形だけ守ったりしない。共通処理がない場合は未使用Serviceを先行追加しない。
- Serviceの入力・結果はServiceが所有し、Inbound Portの型を内部共通DTOとして使い回さない。同じ形でもUseCaseが自身の境界の結果へ明示変換する。認証の事前確認と保存時の再検証・原子性を共有化の都合で統合・省略しない。

### Repository・Queries・参照ユースケース

- ドメインモデルの保存・復元を担う仕様は`<対象>Repository`、画面等に合わせた参照用データ取得は`<対象>Queries`とする。参照用データの取得に更新処理・HTTP処理・ユースケースの制御を混在させない。
- RepositoryとQueriesは責務と返すデータで区別し、GET／POSTだけで分けない。ドメインモデルの復元は参照操作でもRepositoryの責務とする。同じ役割に`Reader`や`QueryRepository`等の別名を増やさない。
- Repository・Queriesの仕様はOutbound Port、その外部技術による実装はOutbound Adapter、参照ユースケースはApplicationへ置く。参照要件を満たすためだけにDomainモデルの復元を強制しない。
- Outbound Portの取得結果、Inbound Portのユースケース入出力、HTTPエンドポイントのDTOは各境界で所有する。同じ形でも異なる境界間で型を使い回さず、入れ子や成功・失敗の結果型も境界を越える際に明示的に変換する。共有DTOのための`application/models/`を作らない。

### コードとテストの配置

以下は責務の配置を表す。実際のソースルート、パッケージ名、拡張子は言語・配布方式の設計で決定する。

| 論理配置 | 所有する処理 |
| --- | --- |
| `adapter/inbound/http/<機能>/` | エンドポイントの経路、外部入出力の検証・変換 |
| `application/use_cases/<責務>/` | 単一の公開業務メソッドを持つユースケース。責務別の5分類は[UseCaseの配置設計][use-case-layout]に従う |
| `application/services/` | 複数UseCaseが呼ぶ共通手順。別UseCaseを呼ばない |
| `application/ports/inbound/` | ユースケースの入力側仕様と結果型 |
| `application/ports/outbound/` | 外部処理に求めるインターフェース |
| `domain/` | 業務上の値・規則 |
| `adapter/outbound/<技術>/` | 永続化等の外部処理の具体実装 |
| `di/`・起動入口 | 設定検証と依存の組み立て |

- Pythonを採用する場合はAdapterの方向を`inbound`／`outbound`と綴る。実行コードは合意したパッケージへ収め、開発cloneやPYTHONPATHに依存しない起動・配布方法はデプロイ設計で決める。
- UseCaseは`use_cases/`の下を責務別の1段で分類する。ファイル名・クラス名・公開仕様と呼び出し境界は分類と区別し、配置の都合でUseCase間呼び出しや再export・互換ラッパーを追加しない。
- 単一モジュールのテストは対象の近く、複数の層を通すテストはテスト用ディレクトリへ分ける。必要な処理とテストを作るときに配置を具体化する。

## 2. 入出力の境界

- path・query・header・body・起動設定を外部入力として検証する。受理する形式、必須項目、未知フィールドの扱いを詳細仕様に記す。Pydanticを採用した場合は外部の構造化入出力に使い、内部モデルへ持ち込まない。
- HTTP経路はエンドポイントごとにファイルを分け、入出力DTOも各エンドポイントが所有する。Application・Domainや永続化のDTOをHTTPの検証モデルとして使い回さない。
- 入力不正、認証失敗、権限不足、対象なし、競合、保存失敗等を意味ごとに区別する。具体的なHTTP status・エラー形式は詳細仕様で合意し、規約で未決の値を固定しない。
- 例外を広く握りつぶさない。内部例外・認証情報・個人データ・DB内容を応答やログへ露出させない。ログに必要な情報と秘匿対象は設計で定める。

## 3. 型と命名

- 公開する関数・メソッドの入出力に型を付ける。意味の異なる成功・失敗・状態を明確な型で表し、真偽値やnullへ押し込めない。必要な分岐の網羅性を型検査で確認する。
- 内部データ型とHTTP等の検証用モデルを分ける。新規・変更するデータ型は原則として不変にし、入れ子の可変値も考慮する。可変性が必要なら責務と理由を明示する。
- ユースケース・Adapterで想定される失敗は成功値とエラー値の直和型で返し、呼び出し側で判別してHTTP等の境界で応答へ変換する。想定外の仕様違反・不具合は通常の例外として扱う。
- Pythonを採用した場合、内部型は標準ライブラリの`dataclass`を基本とし、`frozen=True`を原則とする。境界のPydanticを採用した場合は`ConfigDict(frozen=True)`を使う。結果型はUnion・Literal・Enum等で表し、呼び出し側の`match`で判別する。
- Pythonのモジュール・関数・変数・ファイルはsnake_case、クラスはPascalCase、定数はUPPER_SNAKE_CASEとする。Black・isort・flake8・strictなmypyを検査の参照とし、採用する検査と設定は開発環境設計で定める。
- 型検査の抑制、`Any`、`noqa`等は必要な外部境界に限定し、対象と理由を明示する。ファイル全体の一括無効化や、違反を隠す除外をしない。

## 4. 永続化とデータ保護

- 複数の更新を一つの操作として確定する範囲はApplicationのユースケースが決める。必要なトランザクションのインターフェースを`UnitOfWork`とし、具体的な開始・commit・rollback・解放はOutbound Adapterへ閉じ込める。
- 同じ操作で使うRepositoryは同じトランザクションへ参加する。RepositoryやHTTP経路が独自にcommitせず、途中失敗で部分更新を残さない。読取りだけの処理へ不要な抽象を強制しない。
- 同時更新・ロック待ち・競合を考慮し、先に行われた更新を黙って上書きしない。具体的な競合検出・再送の仕様は詳細設計で定める。
- SQLを使う場合はパラメータを束縛し、入力値をSQLへ連結しない。SQLiteを採用した場合は接続ごとの外部キーとトランザクション制御を明示し、更新トランザクションを短く保つ。
- マイグレーションと通常更新を分ける。認証用データの保存・破棄・更新・バックアップ・復旧を設計し、稼働中のDBファイルの単純コピーに依存しない。本番のデータや資格情報をテストに使わない。

## 5. 検証

- 共通ルールの検査方針に従う。Pythonを採用し検査環境を整えた場合は、モジュール近傍のテストを含むソースとテストにisort・Black・flake8・mypy・pytestを実行する。自動修正はisort → Blackとし、修正後に全検査を行う。実コマンドは開発手順と設定ファイルに置く。
- 最低対応の実行環境と固定依存で導入・検査を確認し、未整備・未実施のものと理由を明示する。別リポジトリの対象バージョンやコマンドを無条件に移さない。
- Domainの規則、Applicationの判断、HTTPの入出力と変換、永続化の整合性・原子性を適切な境界で検証する。
- 必要に応じてFakeのRepository・UnitOfWorkで確定・中止の判断を確認し、永続化Adapterは一時DBの実接続で原子性・rollback・接続解放を確認する。テスト間で状態を共有しない。
- 正常系と、対象機能に必要な入力不正・認証失敗・権限不足・対象なし・競合・保存失敗・復旧を検証する。管理UIとAPIの権限、信頼境界を検証し、数値やファイル配置だけを目的とするテストを増やさない。

<!-- links -->
[use-case-layout]: ../docs/architecture/use-case-layout.md
[common-rules]: ../AGENTS.md
[review-guide]: ../docs/review-guides/backend.md
<!-- /links -->
