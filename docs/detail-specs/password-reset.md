# パスワード再設定のHTTP仕様

[画面仕様][spec]と[設計][design]に従う。固定Originの GET /password-reset は初期HTMLに csrfToken を設定し、専用の __Host-bansho_reset Cookie を発行する。Cookie は Path=/、Secure、HttpOnly、SameSite=Strict、最長900秒。期限判定はサーバーで行う。

各POSTは Origin の一致、同一サイト情報があれば same-origin を要求する。クエリなし、application/json、UTF-8、4096バイト以内、重複・余分なキーは不可。下表の入力はすべて文字列で csrfToken を必須とする。結果は200のJSON。pending と verified だけ新しい Cookie と対応する csrfToken を返す。

| POST | 追加入力 | kind |
| --- | --- | --- |
| /password-reset/request | userId（一般ログインID、再送も同じ） | pending |
| /password-reset/verify | code（半角数字8桁） | verified、wrong、expired |
| /password-reset/complete | password（一般ログインと同じ規則） | done、same、invalid、expired |

wrong は再入力、expired はやり直し、same は現在値と同一、invalid は入力規則違反。done でCookieを削除する。すべて no-store。エラーは error.code で返す。形式不正400、Origin・証明不一致403、メソッド不一致405、サイズ413、メディア型415、処理不能503。ネットワーク障害や不正な応答では自動再送しない。

[spec]: ../specs/password-reset.md
[design]: ../architecture/password-reset.md
