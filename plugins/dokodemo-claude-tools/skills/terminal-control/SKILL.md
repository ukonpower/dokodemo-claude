---
name: terminal-control
description: This skill should be used when the user asks to "create a terminal", "run a command in a terminal", "ターミナルを作成", "ターミナルでコマンド実行", "ターミナルの出力を取得", "全ワークツリーで〜を実行して", "全てのワークツリーで npm run dev して", "各ワークツリーでコマンドを実行", "terminal-control", or when Claude Code needs to create, send input to, read output from, or close interactive terminals (PTY) through the dokodemo-claude backend — including running the same command across every worktree's terminal.
---

# terminal-control

dokodemo-claude のバックエンドを通してターミナル（PTY）を作り、コマンドを送り、出力を読むスキル。作ったターミナルは Web UI のタブに出るので、ユーザーも同じ画面を見て操作できる。`npm run dev` のように動かし続けるものや、ユーザーに見せたいコマンドに使う。結果を自分が読むだけで済むコマンドは Bash でよい。

操作は `dokodemo-claude-tools` プラグインの MCP サーバ `api` のツール（`mcp__plugin_dokodemo-claude-tools_api__<名前>`。以下は短縮名）で行う。前提は、dokodemo-claude のバックエンドが起動していて、対象が dokodemo-claude で管理されているリポジトリであること。

## 手順

1. `repository_id` に作業ディレクトリの絶対パスを渡して `rid` を取る
2. `terminal_create` に `rid` を渡して作り、応答の `terminal.id` を控える。ワークツリーで開きたいときは、`rid` にそのワークツリーの wtid を渡す。既存のターミナルを使うなら `terminal_list` で探す
3. `terminal_input` でコマンドを送る。`enter: true` を付けないと、文字が入力されるだけで実行されない
4. 数秒待ってから `terminal_output` で読む。出力は非同期で、完了の通知は無い。長いコマンドは間隔を空けて読み直し、プロンプトが戻ったか、終了や起動のログが出たかで判断する
5. 用が済んだら `terminal_close` で閉じる。常駐させるものや、ユーザーが続けて使うものは残す

実行中のコマンドだけを止めるなら、`terminal_signal` に `SIGINT`（Ctrl-C 相当）を送る。

## 全ワークツリーで同じコマンドを実行する

1. `worktree_list` で一覧を取り、`isMain` が false の要素の `rid`（wtid）を集める。main でも走らせるなら除外しない
2. wtid ごとに `terminal_create` → `terminal_input`（`enter: true`）
3. 数秒待って各ターミナルの `terminal_output` を読み、起動できたかを確かめて報告する

dev サーバを並べるときは、ポートの衝突に気を付ける。コマンドではなく AI への指示を配るなら `worktree-manage` スキルの `prompt_broadcast` を使う。

## ハマりどころ

- ID（rid / wtid / terminalId）はサーバが返した値をそのまま使う。手で組まない
- 「ターミナルが見つかりません」は、ID の取り違えか、すでに終了したターミナル。終了すると出力も破棄されるので、必要な出力は閉じる前に読む
- 接続できないときは dokodemo-claude-api が起動しているかを見る
