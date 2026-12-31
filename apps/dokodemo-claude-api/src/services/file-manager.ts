import { promises as fs } from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import type { UploadedFileInfo, FileSource, FileType } from '../types/index.js';
import { getMaxUploadSizeBytes } from '../utils/clean-env.js';

const METADATA_FILENAME = 'metadata.json';

interface FileMetadata {
  [filename: string]: {
    source: FileSource;
    title?: string;
    description?: string;
  };
}

const UPLOADS_ROOT_DIR = 'uploads';

// tus が受信途中のファイルを置く場所（uploads/_tus）
const TUS_STORE_DIR = '_tus';

// 一覧用サムネイルのキャッシュ置き場（uploads/<rid>/.thumbs/<filename>/）。
// 先頭 `.` のファイル名は sanitizeFilename で除去されるためアップロードと衝突しない
const THUMBNAILS_DIR = '.thumbs';

class FileManager {
  private projectRoot: string;

  constructor() {
    this.projectRoot = process.cwd();
  }

  setProjectRoot(root: string): void {
    this.projectRoot = root;
  }

  getUploadsRootPath(): string {
    return path.join(this.projectRoot, UPLOADS_ROOT_DIR);
  }

  getTusStorePath(): string {
    return path.join(this.getUploadsRootPath(), TUS_STORE_DIR);
  }

  /**
   * rid から決まる保存先が uploads の中に収まるか。
   * rid はクライアントから来るため、"../" や tus の作業場所を指すものを弾く
   */
  isValidRid(rid: unknown): rid is string {
    if (typeof rid !== 'string' || rid === '' || rid.includes('\0')) {
      return false;
    }
    const rel = path.relative(
      this.getUploadsRootPath(),
      path.join(this.getUploadsRootPath(), rid)
    );
    const firstSegment = rel.split(path.sep)[0];
    return !['', '..', TUS_STORE_DIR].includes(firstSegment);
  }

  getRepositoryUploadsPath(rid: string): string {
    if (!this.isValidRid(rid)) {
      throw new Error(`rid が正しくありません: ${JSON.stringify(rid)}`);
    }
    return path.join(this.getUploadsRootPath(), rid);
  }

  async ensureUploadsDir(rid: string): Promise<void> {
    const dirPath = this.getRepositoryUploadsPath(rid);
    try {
      await fs.access(dirPath);
    } catch {
      await fs.mkdir(dirPath, { recursive: true });
    }
  }

  /**
   * ファイル 1 つ分のサムネイルキャッシュディレクトリ。
   * 元ファイルの削除時にディレクトリごと消す
   */
  getThumbnailCacheDir(rid: string, filename: string): string {
    return path.join(
      this.getRepositoryUploadsPath(rid),
      THUMBNAILS_DIR,
      path.basename(filename)
    );
  }

  private async removeThumbnailCache(
    rid: string,
    filename: string
  ): Promise<void> {
    await fs
      .rm(this.getThumbnailCacheDir(rid, filename), {
        recursive: true,
        force: true,
      })
      .catch((error) => {
        console.error('サムネイルキャッシュの削除エラー:', filename, error);
      });
  }

  private getMetadataPath(rid: string): string {
    return path.join(this.getRepositoryUploadsPath(rid), METADATA_FILENAME);
  }

  private async readMetadata(rid: string): Promise<FileMetadata> {
    const metadataPath = this.getMetadataPath(rid);
    try {
      const content = await fs.readFile(metadataPath, 'utf-8');
      return JSON.parse(content) as FileMetadata;
    } catch {
      return {};
    }
  }

  private async writeMetadata(
    rid: string,
    metadata: FileMetadata
  ): Promise<void> {
    const metadataPath = this.getMetadataPath(rid);
    await fs.writeFile(
      metadataPath,
      JSON.stringify(metadata, null, 2),
      'utf-8'
    );
  }

  private async updateFileMetadata(
    rid: string,
    filename: string,
    data: { source: FileSource; title?: string; description?: string }
  ): Promise<void> {
    const metadata = await this.readMetadata(rid);
    metadata[filename] = {
      source: data.source,
      title: data.title,
      description: data.description,
    };
    await this.writeMetadata(rid, metadata);
  }

  private async deleteFileMetadata(
    rid: string,
    filename: string
  ): Promise<void> {
    const metadata = await this.readMetadata(rid);
    delete metadata[filename];
    await this.writeMetadata(rid, metadata);
  }

  /**
   * 受け取った元ファイル名から保存用の安全なベース名を作る。
   * パス区切りや NUL・制御文字を `_` に置換し、空になったら `file` を返す。
   * 拡張子は基本そのまま残す（呼び出し側でハッシュ付与時にも保持される）。
   */
  private sanitizeFilename(originalname: string): string {
    const base = path.basename(originalname);
    // パス区切り・コロン・NUL・その他制御文字を `_` に置換
    const replaced = base.replace(/[\\/:\x00-\x1f]/g, '_');
    // 先頭の `.` 連続は隠しファイル扱いを避けるために除去
    const trimmed = replaced.replace(/^\.+/, '');
    return trimmed.length > 0 ? trimmed : 'file';
  }

  /**
   * `originalname` を保存ディレクトリ上で衝突しないファイル名へ解決する。
   * 既存ファイルと同名なら拡張子の手前に `_<8桁hash>` を付ける（必要なら複数回試行）。
   */
  private async resolveFilename(
    rid: string,
    originalname: string
  ): Promise<string> {
    const sanitized = this.sanitizeFilename(originalname);
    const dirPath = this.getRepositoryUploadsPath(rid);

    const exists = async (name: string): Promise<boolean> => {
      try {
        await fs.access(path.join(dirPath, name));
        return true;
      } catch {
        return false;
      }
    };

    if (!(await exists(sanitized))) return sanitized;

    const ext = path.extname(sanitized);
    const stem = sanitized.slice(0, sanitized.length - ext.length) || 'file';

    // 衝突したらハッシュ付きで再試行（理論上ほぼ一発で抜けるが念のためループ）
    for (let i = 0; i < 8; i++) {
      const candidate = `${stem}_${uuidv4().substring(0, 8)}${ext}`;
      if (!(await exists(candidate))) return candidate;
    }
    // 念のためのフォールバック（実際には到達しない想定）
    return `${stem}_${Date.now()}_${uuidv4().substring(0, 8)}${ext}`;
  }

  private getMimeType(filename: string): string {
    const ext = path.extname(filename).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.md': 'text/markdown',
      '.markdown': 'text/markdown',
    };
    return mimeMap[ext] || 'application/octet-stream';
  }

  private getFileType(mimeType: string): FileType {
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType === 'text/markdown') return 'markdown';
    return 'other';
  }

  async saveFile(
    rid: string,
    file: {
      tmpPath: string;
      originalname: string;
      mimetype: string;
      size: number;
    },
    options?: {
      source?: FileSource;
      title?: string;
      description?: string;
    }
  ): Promise<{ success: boolean; message: string; file?: UploadedFileInfo }> {
    if (!this.isValidRid(rid)) {
      return {
        success: false,
        message: 'リポジトリIDが正しくありません',
      };
    }

    const maxSize = getMaxUploadSizeBytes();
    if (file.size > maxSize) {
      return {
        success: false,
        message: `ファイルサイズが大きすぎます。最大サイズ: ${(maxSize / 1024 / 1024 / 1024).toFixed(1)}GB`,
      };
    }

    const source: FileSource = options?.source || 'user';

    try {
      await this.ensureUploadsDir(rid);

      const filename = await this.resolveFilename(rid, file.originalname);
      const finalPath = path.join(
        this.getRepositoryUploadsPath(rid),
        filename
      );

      await fs.rename(file.tmpPath, finalPath);

      await this.updateFileMetadata(rid, filename, {
        source,
        title: options?.title,
        description: options?.description,
      });

      const fileInfo: UploadedFileInfo = {
        id: filename,
        filename,
        path: finalPath,
        rid,
        uploadedAt: Date.now(),
        size: file.size,
        mimeType: file.mimetype,
        source,
        type: this.getFileType(file.mimetype),
        title: options?.title,
        description: options?.description,
      };

      return {
        success: true,
        message: 'ファイルをアップロードしました',
        file: fileInfo,
      };
    } catch (error) {
      console.error('ファイル保存エラー:', error);
      return {
        success: false,
        message: 'ファイルの保存に失敗しました',
      };
    }
  }

  async getFiles(rid: string): Promise<UploadedFileInfo[]> {
    if (!this.isValidRid(rid)) {
      return [];
    }

    const dirPath = this.getRepositoryUploadsPath(rid);

    try {
      await fs.access(dirPath);
    } catch {
      return [];
    }

    try {
      const entries = await fs.readdir(dirPath);
      const files: UploadedFileInfo[] = [];

      const metadata = await this.readMetadata(rid);

      for (const filename of entries) {
        if (filename === METADATA_FILENAME) continue;

        const filePath = path.join(dirPath, filename);
        const stats = await fs.stat(filePath);

        if (!stats.isFile()) continue;

        const mimeType = this.getMimeType(filename);

        const fileMeta = metadata[filename] || {
          source: 'user' as FileSource,
        };

        files.push({
          id: filename,
          filename,
          path: filePath,
          rid,
          uploadedAt: stats.mtimeMs,
          size: stats.size,
          mimeType,
          source: fileMeta.source,
          type: this.getFileType(mimeType),
          title: fileMeta.title,
          description: fileMeta.description,
        });
      }

      files.sort((a, b) => b.uploadedAt - a.uploadedAt);

      return files;
    } catch (error) {
      console.error('ファイル一覧取得エラー:', error);
      return [];
    }
  }

  async deleteFile(
    rid: string,
    filename: string
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isValidRid(rid)) {
      return {
        success: false,
        message: 'リポジトリIDが正しくありません',
      };
    }

    const sanitizedFilename = path.basename(filename);
    if (sanitizedFilename !== filename) {
      return {
        success: false,
        message: '無効なファイル名です',
      };
    }

    const filePath = path.join(
      this.getRepositoryUploadsPath(rid),
      sanitizedFilename
    );

    try {
      await fs.access(filePath);
      await fs.unlink(filePath);
      await this.deleteFileMetadata(rid, sanitizedFilename);
      await this.removeThumbnailCache(rid, sanitizedFilename);
      return {
        success: true,
        message: 'ファイルを削除しました',
      };
    } catch (error) {
      console.error('ファイル削除エラー:', error);
      return {
        success: false,
        message: 'ファイルの削除に失敗しました',
      };
    }
  }

  /**
   * リポジトリのアップロードファイルを一括削除する。
   * source を指定するとその種別のみ、'all' なら全件（metadata.json 含む）を削除する。
   */
  async deleteAllFiles(
    rid: string,
    source: FileSource | 'all'
  ): Promise<{
    success: boolean;
    message: string;
    deletedCount: number;
    freedBytes: number;
  }> {
    if (!this.isValidRid(rid)) {
      return {
        success: false,
        message: 'リポジトリIDが正しくありません',
        deletedCount: 0,
        freedBytes: 0,
      };
    }

    // 一覧取得で source / size を確定させてから消す（metadata と実体のずれを避ける）
    const files = await this.getFiles(rid);
    const targets =
      source === 'all' ? files : files.filter((f) => f.source === source);

    if (targets.length === 0) {
      return {
        success: true,
        message: '削除対象のファイルはありませんでした',
        deletedCount: 0,
        freedBytes: 0,
      };
    }

    const dirPath = this.getRepositoryUploadsPath(rid);
    let deletedCount = 0;
    let freedBytes = 0;
    const metadata = await this.readMetadata(rid);

    for (const file of targets) {
      try {
        await fs.unlink(path.join(dirPath, file.filename));
        await this.removeThumbnailCache(rid, file.filename);
        delete metadata[file.filename];
        deletedCount++;
        freedBytes += file.size;
      } catch (error) {
        console.error('ファイル一括削除エラー:', file.filename, error);
      }
    }

    await this.writeMetadata(rid, metadata);

    const failedCount = targets.length - deletedCount;
    return {
      success: failedCount === 0,
      message:
        failedCount === 0
          ? `${deletedCount}件のファイルを削除しました`
          : `${deletedCount}件を削除しましたが、${failedCount}件の削除に失敗しました`,
      deletedCount,
      freedBytes,
    };
  }

  /**
   * リポジトリのアップロードディレクトリごと削除する（リポジトリ削除時の後始末用）
   */
  async removeRepositoryUploads(rid: string): Promise<void> {
    if (!this.isValidRid(rid)) return;
    await fs
      .rm(this.getRepositoryUploadsPath(rid), { recursive: true, force: true })
      .catch((error) => {
        console.error('アップロードディレクトリの削除エラー:', rid, error);
      });
  }

  getFilePath(rid: string, filename: string): string | null {
    if (!this.isValidRid(rid)) {
      return null;
    }

    const sanitizedFilename = path.basename(filename);
    if (sanitizedFilename !== filename) {
      return null;
    }

    return path.join(this.getRepositoryUploadsPath(rid), sanitizedFilename);
  }

  async initialize(): Promise<void> {
    const rootPath = this.getUploadsRootPath();
    await fs.mkdir(rootPath, { recursive: true });

    const tusPath = this.getTusStorePath();
    await fs.mkdir(tusPath, { recursive: true });
    const tusFiles = await fs.readdir(tusPath);
    for (const file of tusFiles) {
      await fs.unlink(path.join(tusPath, file)).catch(() => {});
    }
  }
}

export const fileManager = new FileManager();
export { FileManager };
