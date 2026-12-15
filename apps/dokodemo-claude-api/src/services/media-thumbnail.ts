import path from 'path';
import { promises as fs } from 'fs';
import { v4 as uuidv4 } from 'uuid';
import sharp from 'sharp';
import { fileManager } from './file-manager.js';

// 一覧カード（正方形・object-fit: cover、最大 160px 程度）の 2x 相当
const THUMBNAIL_SIZE = 320;
const THUMBNAIL_QUALITY = 70;
// 生成パラメータを変えたら上げる（キャッシュキーと ETag に含めて旧キャッシュを無効化する）
const THUMBNAIL_VERSION = 1;

// file-manager の getMimeType で image/* に分類される拡張子
const THUMBNAIL_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

export interface MediaThumbnail {
  path: string;
  etag: string;
}

// 同じサムネイルを同時に要求されたときに生成を 1 回にまとめる
const pending = new Map<string, Promise<void>>();

export function isThumbnailTarget(filename: string): boolean {
  return THUMBNAIL_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function generate(
  sourcePath: string,
  cacheDir: string,
  thumbPath: string
): Promise<void> {
  await fs.mkdir(cacheDir, { recursive: true });

  // 元ファイルが更新されていた場合の古いサムネイルを掃除する
  const entries = await fs.readdir(cacheDir).catch(() => [] as string[]);
  await Promise.all(
    entries
      .filter((name) => name.endsWith('.webp'))
      .map((name) => fs.unlink(path.join(cacheDir, name)).catch(() => {}))
  );

  // 書きかけのファイルを配信しないよう一時ファイルに書いてから rename する
  const tmpPath = path.join(cacheDir, `${uuidv4()}.tmp`);
  try {
    await sharp(sourcePath, {
      animated: path.extname(sourcePath).toLowerCase() === '.gif',
    })
      .rotate()
      .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, {
        fit: 'cover',
        withoutEnlargement: true,
      })
      .webp({ quality: THUMBNAIL_QUALITY })
      .toFile(tmpPath);
    await fs.rename(tmpPath, thumbPath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
}

/**
 * 一覧表示用の縮小 WebP を返す（無ければ生成してディスクにキャッシュする）。
 * キャッシュキーは元ファイルのサイズと mtime なので、元ファイルが変われば作り直す。
 * 元ファイルが無い・縮小に失敗した場合は例外を投げる（呼び出し側で原寸にフォールバックする）。
 */
export async function getOrCreateThumbnail(
  rid: string,
  filename: string,
  sourcePath: string
): Promise<MediaThumbnail> {
  const stat = await fs.stat(sourcePath);
  const key = `v${THUMBNAIL_VERSION}-${stat.size}-${Math.trunc(stat.mtimeMs)}`;
  const cacheDir = fileManager.getThumbnailCacheDir(rid, filename);
  const thumbPath = path.join(cacheDir, `${key}.webp`);

  if (!(await exists(thumbPath))) {
    let task = pending.get(thumbPath);
    if (!task) {
      task = generate(sourcePath, cacheDir, thumbPath).finally(() => {
        pending.delete(thumbPath);
      });
      pending.set(thumbPath, task);
    }
    await task;
  }

  return { path: thumbPath, etag: `"thumb-${key}"` };
}
