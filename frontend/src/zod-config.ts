import { z } from "zod";

// スキーマの初期化より前に、CSPで許可しない動的コード生成の試行を止める。
z.config({ jitless: true });
