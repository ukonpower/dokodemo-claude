/**
 * 統合コード/git ブラウザ（?view=files）を別タブで開くヘルパー群。
 * 現在の URL（repo 等のクエリ）を引き継いだ上で view 系パラメータだけを付け替える。
 */

/** 統合コード/git ブラウザを別タブで開く */
export function openFileViewerTab(): void {
  const url = new URL(window.location.href);
  url.searchParams.set('view', 'files');
  window.open(url.toString(), '_blank');
}
