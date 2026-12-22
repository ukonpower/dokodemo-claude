---
allowed-tools: Bash(git add:*), Bash(git restore --staged:*), Bash(git status:*), Bash(git commit:*)
description: Create a git commit
---

## Context

- Current git status: !`git status`
- Current git diff (staged and unstaged changes): !`git diff HEAD`
- Current branch: !`git branch --show-current`
- Recent commits: !`git log --oneline -10`

## ゴール

今回の変更が 1 つのコミットになり、結果がユーザーに伝わっている。無人の自動コミットからも呼ばれるので、質問で止まらず、自分で判断して最後の報告まで進める。

## 守ること

- add が成功したのを確かめてから commit する。失敗したらそこで止め、`--no-verify` などで回避しない
- ステージするのは今回の変更に関係するファイルだけ。会話から見分けられないときは作業ツリーの変更全体を今回の変更とみなし、そのことを報告に添える
- `.env`、鍵、認証情報など、名前や差分から秘密情報を含みそうなファイルはコミットしない。値の入っていない `.env.example` のような雛形は対象にしてよい。除外するファイルがすでにステージされていたら `git restore --staged` で外す（ファイル自体は変えない）
- メッセージの言語と書式は、リポジトリの規約と最近のコミットに合わせる
- コミットする変更がなければ、空のコミットは作らずにその旨を報告して終わる

## 報告

コミット（ハッシュと件名）と、除外したファイルとその理由を短く伝える。失敗したときは、どこで止まったかとエラー内容をそのまま伝える。
