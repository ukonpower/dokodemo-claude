import { BACKEND_URL } from '@/shared/utils/backend-url';

/** アップロードファイルの原寸 URL（「オリジナルを表示」・別タブ表示・本文取得用） */
export function getMediaOriginalUrl(rid: string, filename: string): string {
  return `${BACKEND_URL}/api/media/${encodeURIComponent(rid)}/${encodeURIComponent(filename)}`;
}

/**
 * 一覧カード用の縮小版 URL。画像なら API が縮小 WebP を返す
 * （画像以外や縮小失敗時は原寸が返る）
 */
export function getMediaThumbnailUrl(rid: string, filename: string): string {
  return `${getMediaOriginalUrl(rid, filename)}?variant=thumb`;
}

/**
 * ライトボックス表示用の縮小版 URL（長辺 2048px 程度の WebP）。
 * 画像以外・アニメーション GIF・元が十分小さい・縮小失敗時は原寸が返る
 */
export function getMediaDisplayUrl(rid: string, filename: string): string {
  return `${getMediaOriginalUrl(rid, filename)}?variant=display`;
}

/** Content-Disposition: attachment で原寸をダウンロードさせる URL */
export function getMediaDownloadUrl(rid: string, filename: string): string {
  return `${getMediaOriginalUrl(rid, filename)}?download=1`;
}
