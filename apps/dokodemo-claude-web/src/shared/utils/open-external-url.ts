/**
 * 外部の URL を新規タブで開く。
 * ターミナル出力や git の設定など、アプリの外から来た値を確認無しで開くため、
 * javascript: / file: 等を弾いて http(s) のみに限定する
 */
export function openExternalUrl(url: string): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return;
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
