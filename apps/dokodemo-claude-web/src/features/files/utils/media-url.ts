import { BACKEND_URL } from '@/shared/utils/backend-url';

/** アップロードファイルの原寸 URL（ライトボックス・別タブ表示・本文取得用） */
export function getMediaOriginalUrl(rid: string, filename: string): string {
  return `${BACKEND_URL}/api/media/${encodeURIComponent(rid)}/${encodeURIComponent(filename)}`;
}

/**
 * 一覧カード用の縮小版 URL。画像なら API が縮小 WebP を返す
 * （画像以外や縮小失敗時は原寸が返る）
 */
export function getMediaThumbnailUrl(rid: string, filename: string): string {
  return `${getMediaOriginalUrl(rid, filename)}?thumb=1`;
}

/** Content-Disposition: attachment で原寸をダウンロードさせる URL */
export function getMediaDownloadUrl(rid: string, filename: string): string {
  return `${getMediaOriginalUrl(rid, filename)}?download=1`;
}
