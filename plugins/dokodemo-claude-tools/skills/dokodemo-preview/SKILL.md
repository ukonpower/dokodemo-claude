---
name: dokodemo-preview
description: This skill should be used when the user asks to "dokodemo-preview", "preview with dokodemo", "dokodemo-claudeでプレビュー", "dokodemoclaudeでプレビュー", "upload image to dokodemo-claude", "register screenshot", "send image to web interface", "dokodemo-previewでプレビュー", "プレビューしたい", "画像をdokodemo-claudeに登録", "スクリーンショットをアップロード", "画像を送信". Also use it to show the user a file that is not sent automatically, such as a video or PDF. Images Claude opens with the Read tool are already sent to the 受信 panel automatically by a dokodemo-claude hook, so for images use this skill only when the user explicitly asks for it.
---

# dokodemo-preview

ローカルのファイルを dokodemo-claude の受信へ載せ、ユーザーが Web UI で見られるようにするスキル。

Read で開いた画像（png / jpg / gif / webp）は dokodemo-claude の hook が自動で受信へ載せる。だからこのスキルを使うのは次の 2 つの場合。

- 動画・PDF・SVG など、自動では載らないファイルをユーザーに見せる
- ユーザーが明示的に頼んだ（Web UI の Preview ボタンから呼ばれた場合を含む）

自分の判断でスクショを見せたいだけなら Read で足りる。すでに Read した画像をアップロードすると二重に並ぶので、頼まれた画像がもう受信に載っているなら、そのことを伝える。UI を起動して撮るところからなら `dokodemo-ui-capture` スキルを使う。

操作は `dokodemo-claude-tools` プラグインの MCP サーバ `api` のツール（`mcp__plugin_dokodemo-claude-tools_api__<名前>`。以下は短縮名）で行う。前提は、dokodemo-claude のバックエンドが起動していて、対象が dokodemo-claude で管理されているリポジトリであること。

## 手順

1. 見せるファイルを決める。指定が無ければ、直前の作業で作ったものから選ぶ
2. `repository_id` に作業ディレクトリの絶対パスを渡して `rid` を取る
3. `preview_upload` に `rid` と `filePath` を渡す。何のファイルか分かる `title` を付け、見どころがあれば `description` に書く
4. 何を送ったかを報告する

## ハマりどころ

- `filePath` は絶対パス。サーバがそのパスを直接読むので、相対パスでは見つからない
- 上限は 50MB。超える動画は圧縮するか、短く切ってから送る
- git が追跡している画像は、Read しても自動では載らない。見せたいときはこのスキルで送る
- 接続できないときは dokodemo-claude-api が起動しているかを見る
