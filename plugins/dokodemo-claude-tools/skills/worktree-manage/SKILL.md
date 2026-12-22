---
name: worktree-manage
description: dokodemo-claude のバックエンド経由で git ワークツリーを作成・一覧・削除し、説明（メモ）を付ける。タスクごとにワークツリーを切り、そのワークツリーの AI へ作業を委譲するところまでと、全ワークツリーへの同じプロンプトの一斉送信を受け持つ。Use when the user asks to create / list / delete a worktree or set its description ("ワークツリーを作って", "ワークツリー一覧", "ワークツリー消して", "ワークツリーにメモを付けて"), asks to split tasks into worktrees and let each run on its own ("タスクごとにワークツリーを作って実装", "ワークツリーを切って対応して", "各タスクを別ワークツリーで自走させて"), asks to send the same prompt to all or several worktrees ("broadcast a prompt to all worktrees", "broadcast prompt", "全ワークツリーにプロンプト送信", "各ワークツリーに一斉送信", "ワークツリーにまとめて指示"), or when a prompt arrives prefixed with /dokodemo-claude-tools:worktree-manage (the Worktree button). Use this instead of raw `git worktree` in repositories managed by dokodemo-claude.
---

# worktree-manage

dokodemo-claude のバックエンドを通して git ワークツリーを扱うスキル。バックエンド経由で作ると Web UI のタブに反映され、ユーザーはそこから各ワークツリーの AI やターミナルを見る。生の `git worktree` で作ると UI に出ないので使わない。

操作は `dokodemo-claude-tools` プラグインの MCP サーバ `api` のツール（`mcp__plugin_dokodemo-claude-tools_api__<名前>`。以下は短縮名）で行う。前提は、dokodemo-claude のバックエンドが起動していて、対象が dokodemo-claude で管理されているリポジトリであること。

## ゴール

依頼がタスクの実行（「ワークツリーを切って対応して」など）なら、このスキルを使う側の役目は段取りまで。ワークツリーを作り、作業内容をそのワークツリーの AI へ渡し、何をどこへ渡したかを報告する。コードは自分で書かない。作業はワークツリー側の AI が分離された環境で進め、ユーザーは UI のタブでそれぞれの進み具合を見るため。

終わったときに揃っているもの:

- タスクごとに 1 つのワークツリー。独立して進められる単位で分け、分けるほどでもない小さな差なら 1 つにまとめる
- 各ワークツリーに、タブを見ただけで用途を思い出せる説明
- 各ワークツリーの AI キュー（またはターミナル）に作業が届いている
- ユーザーへの報告: ブランチ / 分岐元 / wtid / 渡した内容

Worktree ボタン（入力欄の「Worktree」）から来たプロンプトは `/dokodemo-claude-tools:worktree-manage <タスク本文>` の形で届く。ユーザーはボタンを押した時点で委譲を決めているので、確認を挟まずに上のゴールまで進める。確認するのは、タスクが曖昧で分けられないとき、委譲先に渡すには情報が足りないとき、分岐元が自明でないとき（進行中のリリースブランチに合流させたい等）だけ。

## ツール

| 操作 | ツール | 主な引数 |
|------|--------|----------|
| rid 取得 | `repository_id` | `path`（対象リポジトリ内の絶対パス） |
| 一覧（説明の取得も） | `worktree_list` | `rid` |
| 作成 | `worktree_create` | `rid`, `branchName`, `baseBranch`, `description`, `useExistingBranch?`, `syncEntries?` |
| 削除 | `worktree_delete` | `wtid`, `deleteBranch?` |
| 説明の更新 | `worktree_set_memo` | `wtid`, `memo` |
| プロンプト送信 | `prompt_broadcast` | `rid`, `provider`, `prompt`, `targets?`, `includeMain?` ほか |

rid / wtid はサーバが決める不透明な値。レスポンスに入っていた文字列をそのまま使う。形式から推測して組み立てると、存在しない ID で 404 になったり、別のワークツリーを操作したりする。作成レスポンスの `worktree.wtid` を控えておけば、説明の更新・委譲・削除はそれで足りる。`rid` は親でもワークツリー内のパスから取ったものでもよい（サーバが親へ正規化する）。

## 作成（`worktree_create`）

- `branchName`: リポジトリの既存ブランチの命名に合わせる（`git branch -a` などで確かめる）。dokodemo-claude は `<type>/<kebab-case>`（`feature/` `fix/` `refactor/` `improve/`）。規約が読み取れなければ `feature/…` など素直な名前にする
- `baseBranch`: 毎回明示する。省略すると現在の HEAD から切られ、作業中の別ブランチから派生してしまう。ユーザーの指定がなければそのリポジトリの既定ブランチ。リポジトリの CLAUDE.md が別の分岐元（リリースブランチなど）を決めていればそれに従う
- `description`: タブに Markdown で表示される説明。作成と同時に保存されるので、`worktree_set_memo` は後から変えるときだけ使う。`git config branch.<name>.description` は UI に出ないので使わない
- `useExistingBranch`: 既存ブランチをワークツリーにするとき `true`（付けないと git が失敗する）
- `syncEntries`: 親から持ち込むファイル（例 `[{"path":".env","mode":"copy"}]`、`mode` は `copy` / `link`）。省略すると GUI の既定設定が使われ、`[]` で持ち込みなし

description は、あとでタブを見て用途を思い出せる内容にする。分岐元はあとから追えなくなるので `Base:` に `baseBranch` と同じ値を書く。一行の要約・`Base:`・やること は毎回、issue / PR の URL・受け入れ条件・参考資料は渡されていれば入れる。

```markdown
**ログイン画面のバリデーション修正**

- Base: `main`
- Issue: https://github.com/owner/repo/issues/123
- 受け入れ条件: 不正なメール形式で送るとエラーが出て、正しい形式なら送れる

やること:
- メール形式チェックを追加
- フォーム下にエラーメッセージの表示領域を追加
```

## 委譲

ワークツリー側に何をさせたいかで送り先を分ける。

- 判断や編集が要る作業（実装・修正・調査。「実装してチェックまで通して」も含む）→ `prompt_broadcast` でそのワークツリーの AI キューへ。`targets` には作成レスポンスの wtid だけを入れ、`includeMain: false`。タスクが複数なら、ワークツリーごとに別のプロンプトを送る
- 決まったコマンドをそのまま走らせたいもの（`npm run dev` など）→ `terminal-control` スキルで、`terminal_create` の `rid` にその wtid を渡し、ワークツリーのターミナルへ送る

```jsonc
prompt_broadcast({
  "rid": "<親 rid>",
  "provider": "claude",
  "targets": ["<作成レスポンスの worktree.wtid>"],
  "includeMain": false,
  "prompt": "ログイン画面にメール形式チェックとエラーメッセージ表示を実装して。完了したらコミットまで。"
})
```

プロンプトは、委譲先がこの会話を見られない前提で書く。何をするか・なぜか・完了条件と、リポジトリの運用で特に伝えたいこと（コミットや PR のベースなど）を入れる。

送信の引数と送信後の確認は、次の「プロンプト送信」に従う。

## プロンプト送信（`prompt_broadcast`）

委譲にも、全ワークツリーへの一斉送信にも使う。積むのは各ワークツリーの AI キューまでで、実行は順番が来てから。送信が成功しても作業が終わったわけではない。

- `targets`: 送信先の wtid。`worktree_create` / `worktree_list` が返した値をそのまま使う。全ワークツリーへ送るときだけ省略する。絞り込んだ結果が空のときに省略すると全員に届くので、空配列のまま渡すか、送信自体をやめる
- `includeMain`: main にも送るとき `true`（既定 `false`）
- `sendClearBefore`: 送信前に `/clear` を入れる。送信先の会話の文脈が消えるので、前の作業と無関係な指示のときだけ `true`
- `isAutoCommit`: 終わったら自動でコミットさせる（push はしない）。push までさせるには `isAutoCommitPush` も併せて `true` にする。公開行為になるのでユーザーが望んだときだけ使う
- `model`: ユーザーの指定があるときだけ渡す。省くと呼び出し元セッション（`rid` のパス）で最後に使ったモデルを引き継ぐ

一斉送信では、どのワークツリーで読まれても通じる文面にする。

送ったら毎回、応答の `sent` / `unmatchedTargets` / `warning` を見る。送信先が 0 件でも、一部が外れてもエラーにはならない。`sent` が想定より少なければ `results` の失敗理由を見て、`unmatchedTargets` に値があれば `worktree_list` で wtid を取り直し、届いていない分だけ送り直す。

## そのほかの操作

- 一覧: main と各ワークツリーが返る（ID は `rid` に入る。main は prid、ワークツリーは wtid。`isMain` 付き）。説明は各要素の `memo`、AI の状態は `displayAiStatus` で分かる
- 説明の更新: `memo` に空文字を渡すと削除
- 削除: `deleteBranch: true` でブランチも消す（既定 `false`）。main は消せない
- 全ワークツリーで同じコマンドを走らせるなら `terminal-control` スキル

## エラー

結果に `isError` が付き、メッセージにサーバの理由が入る。「見つからない」はたいてい手で組んだか取り違えた ID。接続できないときは dokodemo-claude-api が起動しているかを見る。
