/**
 * 接続元（Origin / Host）の検査
 *
 * このサーバーに接続できるページはターミナルを操作できるため、他サイトのページからの
 * 接続（クロスオリジンの fetch / WebSocket、DNS リバインディング）を入口で拒む。
 *
 * - Origin: 自分自身（localhost 等 + 公開ポート）と DC_CORS_ORIGIN に書かれたものだけ許可
 * - Host  : 許可したオリジンのホストだけ許可
 *
 * 「Origin と Host が同じなら許可」にはしない。DNS リバインディングでは両方が
 * 攻撃者のドメインになり、素通りしてしまうため。
 */

import type { IncomingMessage } from 'http';
import type { RequestHandler } from 'express';
import { getApiListenPort } from './clean-env.js';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

// 拒んだ接続のログを同じ内容で繰り返さないための記録。値は外から来るので件数に上限を設ける
const MAX_LOGGED_REJECTIONS = 100;
const loggedRejections = new Set<string>();

export interface AccessPolicy {
  origins: ReadonlySet<string>;
  hosts: ReadonlySet<string>;
  /** 拒んだときに添える案内 */
  hint: string;
}

type RequestHeaders = Pick<IncomingMessage, 'headers'>;

/**
 * DC_CORS_ORIGIN（カンマ区切り）を読む。読めない値は、許可したつもりの設定漏れや
 * 全許可に化けるのを防ぐため例外にする
 */
function parseConfiguredOrigins(raw: string): string[] {
  const origins: string[] = [];
  for (const part of raw.split(',')) {
    const value = part.trim();
    if (value === '') continue;
    let url: URL | null = null;
    try {
      url = new URL(value);
    } catch {
      // 下でまとめてエラーにする
    }
    const isHttp = url?.protocol === 'http:' || url?.protocol === 'https:';
    if (!url || !isHttp || url.hostname.includes('*')) {
      throw new Error(
        `DC_CORS_ORIGIN の値 "${value}" は使えません。"https://ホスト名:ポート" の形で、開くアドレスを1つずつ書いてください（"*" による全許可はできません）`
      );
    }
    origins.push(url.origin);
  }
  return origins;
}

/** 本体サーバーの許可リストを env から作る */
export function createAccessPolicy(): AccessPolicy {
  const listenPort = getApiListenPort();
  const ports = new Set([listenPort]);
  // dev はブラウザが Vite のポートを開き、Vite が Host を API のポートに書き換えて中継する
  if (process.env.DC_MODE !== 'prod') {
    ports.add(parseInt(process.env.DC_WEB_PORT || '8000', 10));
  }

  const origins = new Set<string>();
  for (const port of ports) {
    for (const host of LOOPBACK_HOSTS) {
      origins.add(new URL(`http://${host}:${port}`).origin);
      origins.add(new URL(`https://${host}:${port}`).origin);
    }
  }
  for (const origin of parseConfiguredOrigins(process.env.DC_CORS_ORIGIN || '')) {
    origins.add(origin);
  }

  const hosts = new Set<string>();
  for (const origin of origins) {
    hosts.add(new URL(origin).host);
  }
  return {
    origins,
    hosts,
    hint: '自分で開いた場合は、.env の DC_CORS_ORIGIN に今開いているアドレス（例: https://ホスト名:8000）を追加して再起動してください。',
  };
}

/** MCP サーバーの許可リスト。使うのは同じマシンの AI CLI だけなので、ブラウザ（Origin 付き）は一切許可しない */
export function createMcpAccessPolicy(port: number): AccessPolicy {
  return {
    origins: new Set(),
    hosts: new Set([`127.0.0.1:${port}`, `localhost:${port}`]),
    hint: 'MCP は同じマシンの AI CLI 専用です。',
  };
}

/** 許可できないリクエストなら理由を、許可できるなら null を返す */
export function getAccessRejection(
  req: RequestHeaders,
  policy: AccessPolicy
): string | null {
  const { host, origin } = req.headers;
  if (!host || !policy.hosts.has(host.toLowerCase())) {
    return `許可されていない Host です: ${JSON.stringify(host ?? '')}`;
  }
  // Origin が無いのは curl（hook）や同一オリジンの GET。WebSocket と他サイトへの書き込みには必ず付く
  if (origin !== undefined && !policy.origins.has(origin)) {
    return `許可されていない Origin です: ${JSON.stringify(origin)}`;
  }
  return null;
}

export function logAccessRejection(
  reason: string,
  policy: AccessPolicy
): void {
  if (loggedRejections.has(reason)) return;
  if (loggedRejections.size >= MAX_LOGGED_REJECTIONS) return;
  loggedRejections.add(reason);
  console.warn(`[access-guard] ${reason}（${policy.hint}）`);
}

/** 許可リストにない接続元を 403 で拒む Express ミドルウェア */
export function accessGuard(policy: AccessPolicy): RequestHandler {
  return (req, res, next) => {
    const reason = getAccessRejection(req, policy);
    if (reason === null) {
      next();
      return;
    }
    logAccessRejection(reason, policy);
    res
      .status(403)
      .type('text/plain')
      .send(`このアドレスからの接続は許可されていません。\n${policy.hint}\n`);
  };
}
