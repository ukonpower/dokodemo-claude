# dokodemo-claude-tools

dokodemo-claude に同梱された Claude Code プラグイン。dokodemo-claude の設定画面からインストール／アンインストールできる。

## 含まれるスキル / コマンド

### dokodemo-claude 連携スキル

- `worktree-manage` — ワークツリーの作成・一覧・削除・説明の設定と、ワークツリーの AI への作業の委譲、全ワークツリーへのプロンプト一斉送信
- `terminal-control` — ターミナルの作成・コマンド実行・出力の取得。全ワークツリーでの同じコマンドの実行にも対応
- `dokodemo-md` — 長文の結果を整形済み Markdown として受信タブへ送信
- `dokodemo-preview` — 動画・PDF など自動で送られないファイルや、頼まれたファイルを受信へ送信（Read で開いた画像は自動で載る）
- `dokodemo-ui-capture` — 実装した画面を dev サーバで起動して撮影し、受信へ送信

### Git コマンド

- `/commit` — 変更内容を確認し、コミットメッセージを生成してコミット
- `/commit-push` — コミットしてリモートに push
- `/merge-wt` — worktree のブランチをメインにマージ（main への直接マージ・push を禁じているリポジトリでは、作業ブランチの push まで）

## 導入方法

dokodemo-claude の設定モーダル（歯車アイコン）内「Claude Code プラグイン」セクションから「インストール」ボタンを押下。

## 注意事項

- インストール後、Claude Code を再起動すると変更が反映される
- このプラグインは dokodemo-claude リポジトリに同梱されており、別途 marketplace 登録は不要
