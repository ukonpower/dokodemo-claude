---
allowed-tools: Bash(git:*), Read, Edit
description: Merge current branch into main branch (preserve both changes on conflicts)
---

## Context

- Current branch: !`git branch --show-current`
- Main branch: !`git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@^refs/remotes/origin/@@' || echo "main"`
- Current git status: !`git status`
- Current git diff: !`git diff HEAD`
- Recent commits on current branch: !`git log --oneline -10`

## ゴール

現在の作業ブランチと main（上の Main branch。空なら `main`）が、双方の変更を失わずに統合されている。終わったときに揃っているもの:

- 作業ブランチに origin/main が取り込まれ、push されている
- main に作業ブランチがマージコミット付きで取り込まれ、push されている（リポジトリの規約が禁じている場合を除く）
- ユーザーへの報告

main は別のワークツリーでチェックアウトされている前提なので、ここでは main に checkout しない。先に作業ブランチ側で統合を済ませ、main 側のマージではコンフリクトが起きないようにする。

## 安全規則

どちらのワークツリーでも守る。

- 統合は `git merge` で行う。`git rebase` や `git pull --rebase` などリベース系の操作は使わない
- コンフリクトは Edit でファイルを編集して解決する。片側を丸ごと採る手段（`-X ours` / `-X theirs`、`git checkout` / `git restore` の `--ours` / `--theirs`）と `git mergetool` は使わない
- 片方の変更を捨てない。両方の意図を読み、両方が生きる形に統合する
- 統合が危険なコンフリクトが 1 つでもあれば、コンフリクト状態を保ったままユーザーに確認する。勝手に `git merge --abort` しない
- push が拒否されても、force push や別の経路での回避はしない
- 手順が失敗したら次へ進まず、エラー内容と現在の状態を報告する

## 手順

### 1. 作業ブランチに main を取り込む

現在のブランチが main 自身なら、マージするものがないので報告して終わる。

未コミットの変更があれば、先にこの場でコミットし、止まらずに続ける。関係するファイルだけをステージし、`.env`、鍵、認証情報など秘密情報を含みそうなファイルは除外して最後に報告する。

```bash
git fetch origin <main>
git merge origin/<main> -m "Merge <main> into <作業ブランチ>"
```

コンフリクトしたら次節に従って解決し、マージコミットを完了してから進む。

```bash
git push origin <作業ブランチ>
```

### 2. main 側へ進めるか確かめる

次のどれかに当てはまれば、main 側には触らず、作業ブランチの push までで報告する。

- リポジトリの CLAUDE.md などが、main への直接 push や直接マージを禁じている（PR 経由やリリースブランチ経由に限る規約も含む）。規約が示す取り込み方も報告に添える
- `git worktree list` で、main をチェックアウトしているワークツリーが見つからない
- そのワークツリーに未コミットの変更がある（`git -C <main のパス> status --short` に出力がある）

### 3. main に取り込む

`--no-ff` は、fast-forward できる場合もマージコミットを作り、ブランチの履歴を残すため。

```bash
git -C <main のパス> fetch origin
git -C <main のパス> merge --no-ff origin/<作業ブランチ> -m "Merge <作業ブランチ> into <main>"
git -C <main のパス> push origin <main>
```

push が拒否されたら、ローカルの main にマージコミットが残る。取り消しはユーザーの判断に任せ、reset などはせずに報告する。

## コンフリクトの解決

`git diff --name-only --diff-filter=U` で対象を洗い出し、ファイルごとに全体を Read して、双方が何を変えようとしたのかを読み取ってから判断する。

統合してよいのは、両方をそのまま活かせるとき。例: 別々の場所への追加、別々の import の追加、一方が関数を追加し他方が別の関数を修正。

危険と判断するのは、両立しないか、統合結果の正しさに自信が持てないとき。例:

- 同じ行やロジックを違う方向に変えている（既定値を一方は `true`、他方は `false` にした、など）
- 一方が削除したコードを、他方が修正している
- 同じ関数やコンポーネントの構造を、両方が大きく変えている
- バイナリなど、Edit で統合できない

すべて安全に統合できたら、コンフリクトマーカーが残っていないことを確かめ、`git add` と `git commit` でマージコミットを完了する。

危険なものがあれば、安全なファイルを Edit で直しておくのはよいが、`git add` と `git commit` はしない。対象ファイル、双方の変更の要約と該当箇所の抜粋、危険と判断した理由、解決の選択肢を伝え、指示を待つ。

## 報告

- 作業ブランチと main それぞれの、マージと push の結果（マージコミットは `git log --oneline -3` で確かめる）
- コンフリクトを解決したファイルと、その統合のしかた
- 除外したファイル、途中で止めた場合はその理由と残りの作業
- main への push が拒否された場合は、エラー内容と、main のワークツリーのパス、ローカルに残ったマージコミット、origin/main より何コミット進んでいるか
