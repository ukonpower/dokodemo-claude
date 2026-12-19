import { promises as fs } from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { TypedServer } from '../handlers/types.js';
import { savePreviewFile } from '../handlers/file-upload-handlers.js';
import { fileManager } from './file-manager.js';
import { getMaxUploadSizeBytes, cleanChildEnv } from '../utils/clean-env.js';

/**
 * AI が会話中に Read で開いた画像を、そのリポジトリの受信（source: 'claude'）へ自動で載せる。
 * PostToolUse(Read) hook から呼ばれる。スクショを撮って確かめる流れを、AI に送信を頼まなくても
 * Web UI で追えるようにするため。
 *
 * 次の画像は載せない:
 * - uploads 配下（ユーザーが送った画像・すでに受信にある画像）
 * - git が追跡しているファイル（リポジトリの素材。スクショではない）
 * - 同じ中身をこのリポジトリへすでに自動で載せたもの（読み直し・コピー）
 */

const execFileAsync = promisify(execFile);

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

// rid ごとの載せた画像の中身のハッシュ。プロセスが生きている間だけ持つ
const sentHashes = new Map<string, Set<string>>();

function isInside(parent: string, target: string): boolean {
  const rel = path.relative(parent, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function isTrackedByGit(filePath: string): Promise<boolean> {
  try {
    await execFileAsync(
      'git',
      ['ls-files', '--error-unmatch', '--', path.basename(filePath)],
      { cwd: path.dirname(filePath), env: cleanChildEnv() }
    );
    return true;
  } catch {
    // 追跡されていない・git 管理外のどちらも「追跡していない」扱い
    return false;
  }
}

export async function uploadReadImage(
  io: TypedServer,
  rid: string,
  filePath: string
): Promise<boolean> {
  if (!path.isAbsolute(filePath)) return false;

  const mimetype = IMAGE_MIME[path.extname(filePath).toLowerCase()];
  if (!mimetype) return false;

  let realPath: string;
  try {
    realPath = await fs.realpath(filePath);
  } catch {
    return false;
  }

  const uploadsRoot = await fs
    .realpath(fileManager.getUploadsRootPath())
    .catch(() => fileManager.getUploadsRootPath());
  if (isInside(uploadsRoot, realPath)) return false;

  const stat = await fs.stat(realPath).catch(() => null);
  if (!stat || !stat.isFile() || stat.size === 0) return false;
  if (stat.size > getMaxUploadSizeBytes()) return false;

  if (await isTrackedByGit(realPath)) return false;

  const body = await fs.readFile(realPath);
  const hash = createHash('sha1').update(body).digest('hex');
  let hashes = sentHashes.get(rid);
  if (!hashes) {
    hashes = new Set();
    sentHashes.set(rid, hashes);
  }
  if (hashes.has(hash)) return false;
  hashes.add(hash);

  const result = await savePreviewFile(io, rid, body, {
    originalname: path.basename(filePath),
    mimetype,
    source: 'claude',
  });
  if (!result.success) {
    // 載らなかったものは次に読んだときにまた試せるようにする
    hashes.delete(hash);
    return false;
  }
  return true;
}
