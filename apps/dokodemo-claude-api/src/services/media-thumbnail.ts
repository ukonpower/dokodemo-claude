import path from 'path';
import { promises as fs } from 'fs';
import { v4 as uuidv4 } from 'uuid';
import sharp from 'sharp';
import { fileManager } from './file-manager.js';

export type MediaVariant = 'thumb' | 'display';

interface VariantSpec {
  /** 縮小後の最大辺（px） */
  size: number;
  /** cover: 正方形に切り抜く / inside: アスペクト比を保って長辺を収める */
  fit: 'cover' | 'inside';
  quality: number;
  /** アニメーション（GIF 等）を変換するか。false なら原寸にフォールバックする */
  animated: boolean;
}

const VARIANTS: Record<MediaVariant, VariantSpec> = {
  // 一覧カード（正方形・object-fit: cover、最大 160px 程度）の 2x 相当
  thumb: { size: 320, fit: 'cover', quality: 70, animated: true },
  // ライトボックス表示用。高 DPI の画面でも文字が読める解像度に抑える
  display: { size: 2048, fit: 'inside', quality: 80, animated: false },
};

// 生成パラメータを変えたら上げる（キャッシュキーと ETag に含めて旧キャッシュを無効化する）
const VARIANT_VERSION = 2;

// 変換しても元より小さくならない（＝原寸を返す）ことを覚えておくマーカーの拡張子
const ORIGINAL_MARKER_EXT = '.orig';

// 縮小版がこの割合以上の大きさなら原寸を返す
const MIN_SAVING_RATIO = 0.9;

// file-manager の getMimeType で image/* に分類される拡張子
const VARIANT_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

export interface MediaVariantFile {
  path: string;
  etag: string;
}

// 同じバリアントを同時に要求されたときに生成を 1 回にまとめる
const pending = new Map<string, Promise<void>>();

export function parseMediaVariant(value: unknown): MediaVariant | null {
  return value === 'thumb' || value === 'display' ? value : null;
}

export function isMediaVariantTarget(filename: string): boolean {
  return VARIANT_EXTENSIONS.has(path.extname(filename).toLowerCase());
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
  spec: VariantSpec,
  cacheDir: string,
  variantPath: string,
  markerPath: string,
  isStale: (name: string) => boolean
): Promise<void> {
  await fs.mkdir(cacheDir, { recursive: true });

  // 元ファイルが更新されていた場合の古いキャッシュ（同バリアントの旧版も含む）を掃除する
  const entries = await fs.readdir(cacheDir).catch(() => [] as string[]);
  await Promise.all(
    entries
      .filter(isStale)
      .map((name) => fs.unlink(path.join(cacheDir, name)).catch(() => {}))
  );

  const isGif = path.extname(sourcePath).toLowerCase() === '.gif';
  if (isGif && !spec.animated) {
    const { pages = 1 } = await sharp(sourcePath).metadata();
    if (pages > 1) {
      await fs.writeFile(markerPath, '');
      return;
    }
  }

  // 書きかけのファイルを配信しないよう一時ファイルに書いてから rename する
  const tmpPath = path.join(cacheDir, `${uuidv4()}.tmp`);
  try {
    const info = await sharp(sourcePath, { animated: isGif && spec.animated })
      .rotate()
      .resize(spec.size, spec.size, {
        fit: spec.fit,
        withoutEnlargement: true,
      })
      .webp({ quality: spec.quality })
      .toFile(tmpPath);

    // 元が十分小さく、変換してもほとんど軽くならないなら（非可逆にする意味がないので）原寸を返す
    const { size: sourceSize } = await fs.stat(sourcePath);
    if (info.size >= sourceSize * MIN_SAVING_RATIO) {
      await fs.unlink(tmpPath).catch(() => {});
      await fs.writeFile(markerPath, '');
      return;
    }
    await fs.rename(tmpPath, variantPath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => {});
    throw error;
  }
}

/**
 * 縮小 WebP（一覧用サムネイル / ライトボックス表示用）を返す（無ければ生成してディスクにキャッシュする）。
 * キャッシュキーは元ファイルのサイズと mtime なので、元ファイルが変われば作り直す。
 * 原寸を返すべきとき（アニメーション GIF を表示用にする場合や、変換しても軽くならない場合）は null。
 * 元ファイルが無い・縮小に失敗した場合は例外を投げる（呼び出し側で原寸にフォールバックする）。
 */
export async function getOrCreateMediaVariant(
  rid: string,
  filename: string,
  sourcePath: string,
  variant: MediaVariant
): Promise<MediaVariantFile | null> {
  const stat = await fs.stat(sourcePath);
  const stamp = `${stat.size}-${Math.trunc(stat.mtimeMs)}`;
  const key = `${variant}-v${VARIANT_VERSION}-${stamp}`;
  const cacheDir = fileManager.getThumbnailCacheDir(rid, filename);
  const variantPath = path.join(cacheDir, `${key}.webp`);
  const markerPath = path.join(cacheDir, `${key}${ORIGINAL_MARKER_EXT}`);

  if (!(await exists(variantPath)) && !(await exists(markerPath))) {
    let task = pending.get(variantPath);
    if (!task) {
      // 古い元ファイル由来・旧バージョン・旧形式のキャッシュを消す。
      // 他バリアントの現行キャッシュと生成中の一時ファイル（.tmp）は残す
      const currentKeys = (Object.keys(VARIANTS) as MediaVariant[]).map(
        (v) => `${v}-v${VARIANT_VERSION}-${stamp}`
      );
      const isStale = (name: string): boolean => {
        const ext = path.extname(name);
        if (ext !== '.webp' && ext !== ORIGINAL_MARKER_EXT) return false;
        return !currentKeys.includes(path.basename(name, ext));
      };
      task = generate(
        sourcePath,
        VARIANTS[variant],
        cacheDir,
        variantPath,
        markerPath,
        isStale
      ).finally(() => {
        pending.delete(variantPath);
      });
      pending.set(variantPath, task);
    }
    await task;
  }

  if (!(await exists(variantPath))) return null;
  return { path: variantPath, etag: `"${key}"` };
}
