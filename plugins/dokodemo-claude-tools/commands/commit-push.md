---
allowed-tools: Bash(git add:*), Bash(git restore --staged:*), Bash(git status:*), Bash(git log:*), Bash(git commit:*), Bash(git push:*)
description: Create a git commit and push to remote
---

## Context

- Current git status: !`git status`
- Current git diff (staged and unstaged changes): !`git diff HEAD`
- Current branch: !`git branch --show-current`
- Remote tracking info: !`git status -sb`
- Recent commits: !`git log --oneline -10`

## ゴール

今回の変更が 1 つのコミットになって origin の同名ブランチへ push され、結果がユーザーに伝わっている。無人の自動コミットからも呼ばれるので、質問で止まらず、自分で判断して最後の報告まで進める。

## 守ること

- add → commit → push の順に、前の手順が成功したのを確かめてから次へ進む。失敗したらそこで止め、`--no-verify` などで回避しない
- ステージするのは今回の変更に関係するファイルだけ。会話から見分けられないときは作業ツリーの変更全体を今回の変更とみなし、そのことを報告に添える
- `.env`、鍵、認証情報など、名前や差分から秘密情報を含みそうなファイルはコミットしない。値の入っていない `.env.example` のような雛形は対象にしてよい。除外するファイルがすでにステージされていたら `git restore --staged` で外す（ファイル自体は変えない）
- メッセージの言語と書式は、リポジトリの規約と最近のコミットに合わせる
- push は `git push -u origin <現在のブランチ>`。upstream が別名のブランチ（分岐元など）を指していても、そこへは送らない
- push が拒否されても force push はしない。pull や rebase で合わせにいくこともせず、コミットを残したまま報告する
- コミットする変更がなければ、空のコミットは作らない。未 push のコミットが残っていれば push だけ行い、それもなければその旨を報告して終わる。未 push の有無は、upstream が同名ブランチなら上の ahead 表示で、そうでなければ `git log --oneline HEAD --not --remotes=origin` で確かめる

## 報告

コミット（ハッシュと件名）、push の成否、除外したファイルとその理由を短く伝える。失敗したときは、どこで止まったかとエラー内容をそのまま伝える。
