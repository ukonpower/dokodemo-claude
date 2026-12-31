/**
 * ユーザーや AI が置いたファイルを配信するときのヘッダー
 */

import express from 'express';
import type { Response } from 'express';

// スクリプトを含められる文書（HTML / XHTML / SVG / XML 系）
const DOCUMENT_CONTENT_TYPE = /^text\/html$|^(?:text|application)\/xml$|\+xml$/;

/**
 * 配信するファイルを、本体の画面とは切り離して表示させる。
 *
 * HTML・SVG などは sandbox で別オリジン扱いにする（スクリプトは動くが、本体の
 * Cookie・保存データ・API には触れない）。allow-same-origin を足すと切り離しが無効になる。
 * PDF はブラウザの表示機能が sandbox で動かなくなることがあるため対象にしない。
 */
export function setServedFileHeaders(res: Response, filename: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (DOCUMENT_CONTENT_TYPE.test(express.static.mime.lookup(filename))) {
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
  }
}
