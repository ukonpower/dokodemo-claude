---
name: dokodemo-md
description: This skill should be used when the user asks to "dokodemo-md", "send markdown to dokodemo-claude", "dokodemo-claudeにmdで送る", "dokodemoclaudeにmarkdownで出力", "mdで返して", "markdownで送って", "mdとして送信", "markdownで結果を共有", or when Claude Code needs to share a long-form text result (summary, plan, log, table, code snippets) to the user as rendered Markdown in the dokodemo-claude web interface instead of leaving it in the noisy xterm output.
---

# dokodemo-md

Markdown の本文を dokodemo-claude の受信タブへ送るスキル。ユーザーは整形済みのビューアで読み、「本文をコピー」で丸ごとコピーできる。ターミナルでは崩れて読みにくい長文、表、コードブロックを渡すときに使う。

- 向いているもの: 実装サマリ、調査結果、PR 説明文の下書き、手順書やチェックリスト、整形したコマンド出力
- 向いていないもの: 数行で済む返答。そのまま返せばよい

操作は `dokodemo-claude-tools` プラグインの MCP サーバ `api` のツール（`mcp__plugin_dokodemo-claude-tools_api__<名前>`。以下は短縮名）で行う。前提は、dokodemo-claude のバックエンドが起動していて、対象が dokodemo-claude で管理されているリポジトリであること。

## 手順

1. `repository_id` に作業ディレクトリの絶対パスを渡して `rid` を取る
2. `markdown_send` に `rid` と `content`（本文）を渡す。`title` はカードとビューアの見出しになるので、中身が分かるものを毎回付ける
3. 送ったことと要点を短く返す。本文をターミナルにもう一度書かない

## ハマりどころ

- 本文は文字列のまま渡す。ファイルに書き出す必要も、エスケープする必要もない
- 上限は 1MB。超えるときは分けて送る
- 同じ `title` で送り直しても上書きされず、別のカードとして並ぶ。直して送り直したときは、どれが最新かをユーザーに伝える
- 接続できないときは dokodemo-claude-api が起動しているかを見る
