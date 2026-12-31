import path from 'path';
import { promises as fs } from 'fs';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';
import express from 'express';
import type { Express, RequestHandler } from 'express';
import { Server as TusServer } from '@tus/server';
import { FileStore } from '@tus/file-store';
import type { HandlerContext, TypedServer } from './types.js';
import { fileManager } from '../services/file-manager.js';
import {
  getOrCreateMediaVariant,
  isMediaVariantTarget,
  parseMediaVariant,
} from '../services/media-thumbnail.js';
import { getMaxUploadSizeBytes } from '../utils/clean-env.js';
import { setServedFileHeaders } from '../utils/served-file-headers.js';
import type { FileSource, UploadedFileInfo } from '../types/index.js';

// プレビューAPI: raw binary POST受け取り時の上限
const PREVIEW_MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

// 拡張子由来の Content-Type ではブラウザが inline 表示せずダウンロードになる
// テキスト系拡張子（例: .md → text/markdown、.ts → video/mp2t、.tsx → octet-stream）。
// download なしの取得時は text/plain に差し替えてブラウザ内で表示できるようにする
const TEXT_PREVIEW_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.yml',
  '.yaml',
  '.ts',
  '.tsx',
  '.jsx',
  '.sh',
]);

/**
 * GET /api/media/:rid
 */
export const getFilesHandler: RequestHandler = async (req, res) => {
  const { rid } = req.params;
  const files = await fileManager.getFiles(rid);
  res.json({ rid, files });
};

/**
 * GET /api/media/:rid/:filename
 * - ?download=1: Content-Disposition: attachment で返す
 * - ?variant=thumb: 画像なら一覧用の縮小 WebP（正方形）を返す
 * - ?variant=display: 画像ならライトボックス表示用の縮小 WebP を返す
 *   （どちらも画像以外・アニメーション GIF の表示用・変換しても軽くならない・縮小失敗時は原寸）
 */
export const getFileHandler: RequestHandler = async (req, res) => {
  const { rid, filename } = req.params;

  const filePath = fileManager.getFilePath(rid, filename);

  if (!filePath) {
    res.status(404).json({
      success: false,
      message: 'ファイルが見つかりません',
    });
    return;
  }

  const onError = (err: Error | undefined) => {
    if (err && !res.headersSent) {
      res.status(404).json({
        success: false,
        message: 'ファイルが見つかりません',
      });
    }
  };

  setServedFileHeaders(res, filename);

  // ?download=1 でブラウザにダウンロードとして扱わせる（Content-Disposition: attachment）
  if (req.query.download !== undefined) {
    res.download(filePath, filename, onError);
    return;
  }

  const variant = parseMediaVariant(req.query.variant);
  if (variant && isMediaVariantTarget(filename)) {
    try {
      const resized = await getOrCreateMediaVariant(
        rid,
        filename,
        filePath,
        variant
      );
      // 同名ファイルの削除→再アップロードもありうるため毎回 ETag で再検証させる
      res.setHeader('Cache-Control', 'private, no-cache');
      if (resized) {
        res.setHeader('ETag', resized.etag);
        if (req.fresh) {
          res.status(304).end();
          return;
        }
        res.sendFile(
          resized.path,
          {
            headers: { 'Content-Type': 'image/webp' },
            etag: false,
            lastModified: false,
            cacheControl: false,
          },
          onError
        );
        return;
      }
    } catch (error) {
      console.warn('縮小画像の生成に失敗したため原寸を返します:', variant, filename, error);
    }
  }

  if (TEXT_PREVIEW_EXTENSIONS.has(path.extname(filename).toLowerCase())) {
    res.sendFile(
      filePath,
      { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
      onError
    );
    return;
  }

  res.sendFile(filePath, onError);
};

/**
 * DELETE /api/media/:rid/:filename
 */
export const deleteFileHandler: RequestHandler = async (req, res) => {
  const { rid, filename } = req.params;

  const result = await fileManager.deleteFile(rid, filename);

  if (result.success) {
    res.json({ ...result, rid, filename });
  } else {
    res.status(400).json({ ...result, rid, filename });
  }
};

function createTusServer(
  io: TypedServer,
  allowedOrigins: string[]
): TusServer {
  return new TusServer({
    path: '/api/tus',
    relativeLocation: true,
    datastore: new FileStore({ directory: fileManager.getTusStorePath() }),
    maxSize: getMaxUploadSizeBytes(),
    // CORS設定: @tus/server自身にCORS処理を任せる
    // （express側のcorsミドルウェアと併用するとプリフライトでtus固有ヘッダーが
    // Access-Control-Allow-Headersから漏れてCORSエラーになるため）
    allowedCredentials: true,
    allowedOrigins,
    // 保存できない rid は、本体を受信する前に拒む
    onUploadCreate: async (_req, upload) => {
      if (!fileManager.isValidRid(upload.metadata?.rid)) {
        throw { status_code: 400, body: 'リポジトリIDが正しくありません' };
      }
      return {};
    },
    onUploadFinish: async (_req, upload) => {
      const metadata = upload.metadata ?? {};
      const rid = metadata.rid;
      const source = (metadata.source as FileSource) || 'user';
      const title = metadata.title;
      const description = metadata.description;
      const originalname = metadata.filename || upload.id;
      const mimetype = metadata.filetype || 'application/octet-stream';

      if (!fileManager.isValidRid(rid)) {
        throw { status_code: 400, body: 'リポジトリIDが正しくありません' };
      }

      const result = await fileManager.saveFile(
        rid,
        {
          tmpPath: path.join(fileManager.getTusStorePath(), upload.id),
          originalname,
          mimetype,
          size: upload.offset,
        },
        { source, title: title ?? undefined, description: description ?? undefined }
      );

      await fs
        .unlink(
          path.join(fileManager.getTusStorePath(), upload.id + '.json')
        )
        .catch(() => {});

      if (result.success) {
        io.emit('file-uploaded', {
          rid,
          success: true,
          message: 'ファイルがアップロードされました',
          file: result.file,
        });
      }

      return {};
    },
  });
}

/**
 * プレビューファイルの保存コア。raw バイナリを一時ファイルへ書き出して fileManager に保存し、
 * 成功時に file-uploaded を emit する。REST(`/api/preview/:rid`) と MCP(`preview_upload`) の双方から呼ぶ。
 */
export async function savePreviewFile(
  io: TypedServer,
  rid: string,
  body: Buffer,
  meta: {
    originalname: string;
    mimetype: string;
    source: FileSource;
    title?: string;
    description?: string;
  }
): Promise<{ success: boolean; message: string; file?: UploadedFileInfo }> {
  const ext = path.extname(meta.originalname).toLowerCase();
  const tmpPath = path.join(os.tmpdir(), `dokodemo-preview-${uuidv4()}${ext}`);
  await fs.writeFile(tmpPath, body);

  const result = await fileManager.saveFile(
    rid,
    {
      tmpPath,
      originalname: meta.originalname,
      mimetype: meta.mimetype.split(';')[0].trim(),
      size: body.length,
    },
    { source: meta.source, title: meta.title, description: meta.description }
  );

  if (!result.success) {
    await fs.unlink(tmpPath).catch(() => {});
    return result;
  }

  io.emit('file-uploaded', {
    rid,
    success: true,
    message: 'ファイルがアップロードされました',
    file: result.file,
  });

  return result;
}

/**
 * POST /api/preview/:rid
 * Claude Code等のCLIから画像（または任意ファイル）をシンプルにアップロードするための
 * raw binary 受け取りエンドポイント。
 *
 * - Content-Type: image/png 等の MIME を指定（filetype として保存される）
 * - Body: ファイルバイナリ
 * - クエリパラメータ:
 *   - filename: 元のファイル名（省略時は uuid + 拡張子）
 *   - source: 'claude' | 'user'（省略時 'claude'）
 *   - title: UI表示用タイトル
 *   - description: 補足説明
 */
export function createPreviewUploadHandler(io: TypedServer): RequestHandler {
  return async (req, res) => {
    try {
      const { rid } = req.params;
      if (!rid) {
        res.status(400).json({ success: false, message: 'rid が必要です' });
        return;
      }

      const body = req.body as Buffer | undefined;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({
          success: false,
          message: 'ファイルバイナリがリクエストボディに含まれていません',
        });
        return;
      }

      const sourceParam = (req.query.source as string | undefined) ?? 'claude';
      const source: FileSource =
        sourceParam === 'user' || sourceParam === 'claude'
          ? sourceParam
          : 'claude';
      const title = (req.query.title as string | undefined) || undefined;
      const description =
        (req.query.description as string | undefined) || undefined;
      const mimetype = req.headers['content-type'] || 'application/octet-stream';

      const originalname =
        (req.query.filename as string | undefined) ||
        `${Date.now()}.${mimetype.split('/')[1] || 'bin'}`;

      const result = await savePreviewFile(io, rid, body, {
        originalname,
        mimetype,
        source,
        title,
        description,
      });

      if (!result.success) {
        res.status(400).json(result);
        return;
      }

      res.status(201).json({
        success: true,
        message: result.message,
        file: result.file,
      });
    } catch (error) {
      console.error('プレビューアップロードエラー:', error);
      res.status(500).json({
        success: false,
        message: 'プレビューアップロードに失敗しました',
      });
    }
  };
}

/**
 * ExpressアプリにREST APIルートとtusサーバーを登録
 */
export function registerFileRoutes(
  app: Express,
  io: TypedServer,
  allowedOrigins: string[]
): void {
  const tusServer = createTusServer(io, allowedOrigins);
  const tusHandler = tusServer.handle.bind(tusServer);
  // cors()ミドルウェアは経由させない（tusサーバー自身がCORSヘッダーを返す）
  app.all('/api/tus', tusHandler as RequestHandler);
  app.all('/api/tus/*', tusHandler as RequestHandler);

  app.get('/api/media/:rid', getFilesHandler as RequestHandler);
  app.get('/api/media/:rid/:filename', getFileHandler as RequestHandler);
  app.delete(
    '/api/media/:rid/:filename',
    deleteFileHandler as RequestHandler
  );

  // プレビュー用raw POST APIを登録（任意Content-Type受け取り）
  app.post(
    '/api/preview/:rid',
    express.raw({ type: '*/*', limit: PREVIEW_MAX_FILE_SIZE }),
    createPreviewUploadHandler(io)
  );
}

/**
 * Socket.IOイベントハンドラーを登録
 */
export function registerFileHandlers(ctx: HandlerContext): void {
  const { socket, io } = ctx;

  socket.on('get-files', async (data) => {
    const { rid } = data;
    const files = await fileManager.getFiles(rid);
    socket.emit('files-list', { rid, files });
  });

  socket.on('delete-file', async (data) => {
    const { rid, filename } = data;
    const result = await fileManager.deleteFile(rid, filename);
    socket.emit('file-deleted', {
      ...result,
      rid,
      filename,
    });
  });

  // アップロードファイルの一括削除。
  // 他タブの一覧も追従させるため結果は全クライアントへ配信する。
  socket.on('delete-all-files', async (data) => {
    const { rid, source } = data;
    const result = await fileManager.deleteAllFiles(rid, source);
    io.emit('files-cleared', {
      ...result,
      rid,
      source,
    });
  });
}
