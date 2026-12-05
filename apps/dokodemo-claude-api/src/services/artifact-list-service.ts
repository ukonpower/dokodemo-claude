import { promises as fs } from 'fs';
import * as path from 'path';
import type { ArtifactInfo } from '../types/index.js';
import { getClaudeProjectDir } from '../utils/claude-projects.js';

/**
 * Claude Code の transcript から、cwd で publish された claude.ai Artifact の一覧を組み立てる。
 *
 * claude.ai には Artifact 一覧を返す公開 API が無いため、Artifact の publish 結果
 * （transcript の `toolUseResult`）に残る url / title を拾って代用する。
 *
 * publish 結果の形は 2 種類ある。
 * - 組み込みの Artifact ツール: toolUseResult が `{ url, title, owned, ... }` のオブジェクト
 * - claude-artifacts MCP サーバ: toolUseResult が text ブロックの配列で、その 1 つが
 *   `{ url, title?, slug, version, ... }` の JSON 文字列。再 publish では title が省かれる
 * 旧形式の transcript も残っているため両方を読む。
 */

/** transcript から拾った publish 1 回分。title は MCP の再 publish では分からないので null になる */
interface ArtifactRecord {
  url: string;
  title: string | null;
  updatedAt: number;
}

interface TranscriptCacheEntry {
  mtimeMs: number;
  size: number;
  records: ArtifactRecord[];
}

// claude-artifacts MCP のうち、自分の Artifact を作成・更新するツール。
// read_artifact / get_artifact 等も url と title を返すが、他人の Artifact を読んだだけでも
// 出るため、ツール名で publish 系に絞る
const MCP_PUBLISH_TOOL_NAMES = [
  'mcp__claude-artifacts__publish_version',
  'mcp__claude-artifacts__publish_files',
  'mcp__claude-artifacts__edit_version',
  'mcp__claude-artifacts__create_from_type',
];

// transcript は 1 ファイル数 MB あり、Stop hook のたびに全件読み直すと重いため、
// mtime と size が変わっていないファイルは前回の抽出結果を使い回す
const transcriptCache = new Map<string, TranscriptCacheEntry>();

/** cwd の transcript ディレクトリにある Artifact を、新しい順に返す */
export async function listArtifacts(cwd: string): Promise<ArtifactInfo[]> {
  const projectDir = getClaudeProjectDir(cwd);
  const files = await findJsonlFiles(projectDir);

  const allRecords: ArtifactRecord[] = [];
  for (const filePath of files) {
    const records = await readRecordsWithCache(filePath);
    for (const record of records) {
      allRecords.push(record);
    }
  }

  const sorted = buildArtifacts(allRecords);
  sorted.sort((a, b) => b.updatedAt - a.updatedAt);
  return dedupeByTitle(sorted);
}

/**
 * publish 記録を url ごとに 1 件へまとめる。
 * 更新日時は最新の publish、タイトルはタイトルが分かっている publish のうち最新のものを使う
 * （MCP の再 publish は title を返さないため、作成時や改名時のタイトルを引き継ぐ）。
 */
function buildArtifacts(records: ArtifactRecord[]): ArtifactInfo[] {
  const latestByUrl = new Map<string, number>();
  const titleByUrl = new Map<string, { title: string; updatedAt: number }>();

  for (const record of records) {
    const latest = latestByUrl.get(record.url);
    if (latest === undefined || latest < record.updatedAt) {
      latestByUrl.set(record.url, record.updatedAt);
    }

    if (record.title === null) {
      continue;
    }
    const titled = titleByUrl.get(record.url);
    if (!titled || titled.updatedAt < record.updatedAt) {
      titleByUrl.set(record.url, {
        title: record.title,
        updatedAt: record.updatedAt,
      });
    }
  }

  const artifacts: ArtifactInfo[] = [];
  for (const [url, updatedAt] of latestByUrl) {
    const titled = titleByUrl.get(url);
    // 別リポジトリで作った Artifact をここで再 publish しただけだとタイトルが分からないので url を出す
    let title = url;
    if (titled) {
      title = titled.title;
    }
    artifacts.push({ url, title, updatedAt });
  }
  return artifacts;
}

/**
 * 同じタイトルの Artifact は最新の 1 件だけ残す（新しい順に並んだ配列を受け取る）。
 * 別セッションで同じ内容を作り直すと URL が変わり、url 単位では同じものが並んでしまうため。
 */
function dedupeByTitle(sortedNewestFirst: ArtifactInfo[]): ArtifactInfo[] {
  const seenTitles = new Set<string>();
  const result: ArtifactInfo[] = [];
  for (const artifact of sortedNewestFirst) {
    if (seenTitles.has(artifact.title)) {
      continue;
    }
    seenTitles.add(artifact.title);
    result.push(artifact);
  }
  return result;
}

/**
 * ディレクトリ配下の .jsonl を再帰で集める。
 * サブエージェントの transcript は `<sessionId>/subagents/*.jsonl` に書かれ、
 * そこで publish された Artifact も一覧に含めたいため再帰する。
 */
async function findJsonlFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    // セッション未作成のリポジトリではディレクトリ自体が無い
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await findJsonlFiles(fullPath);
      for (const nestedPath of nested) {
        files.push(nestedPath);
      }
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      files.push(fullPath);
    }
  }
  return files;
}

async function readRecordsWithCache(
  filePath: string
): Promise<ArtifactRecord[]> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return [];
  }

  const cached = transcriptCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.records;
  }

  const records = await extractRecordsFromTranscript(filePath);
  transcriptCache.set(filePath, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    records,
  });
  return records;
}

/** transcript 1 ファイルから Artifact の publish 記録を抜き出す */
async function extractRecordsFromTranscript(
  filePath: string
): Promise<ArtifactRecord[]> {
  let content: string;
  try {
    content = await fs.readFile(filePath, 'utf-8');
  } catch {
    return [];
  }

  // 大半のファイルは Artifact を含まないので、行分割の前にまとめて弾く
  if (!content.includes('/artifact/')) {
    return [];
  }

  // MCP の結果行にはツール名が無いので、先に出てくる tool_use 行で id → publish 系かを覚えておく
  const publishToolUseIds = new Set<string>();
  const records: ArtifactRecord[] = [];
  for (const line of content.split('\n')) {
    // 全行を JSON.parse すると重いため、関係しうる行だけ parse する
    if (line.includes('mcp__claude-artifacts__')) {
      collectPublishToolUseIds(line, publishToolUseIds);
    }
    if (!line.includes('"toolUseResult"') || !line.includes('/artifact/')) {
      continue;
    }
    const record = parseResultLine(line, publishToolUseIds);
    if (record) {
      records.push(record);
    }
  }
  return records;
}

/** assistant 行の tool_use から、claude-artifacts MCP の publish 系呼び出しの id を集める */
function collectPublishToolUseIds(line: string, ids: Set<string>): void {
  const record = parseJson(line);
  if (!isObject(record)) return;

  for (const block of getMessageContent(record)) {
    if (block.type !== 'tool_use') continue;
    if (typeof block.id !== 'string' || typeof block.name !== 'string') {
      continue;
    }
    if (MCP_PUBLISH_TOOL_NAMES.includes(block.name)) {
      ids.add(block.id);
    }
  }
}

/** toolUseResult を持つ 1 行から publish 記録を取り出す（形式ごとに振り分ける） */
function parseResultLine(
  line: string,
  publishToolUseIds: Set<string>
): ArtifactRecord | null {
  const record = parseJson(line);
  if (!isObject(record)) return null;

  const timestamp = record.timestamp;
  if (typeof timestamp !== 'string') return null;
  const updatedAt = Date.parse(timestamp);
  if (Number.isNaN(updatedAt)) return null;

  const result = record.toolUseResult;
  if (Array.isArray(result)) {
    if (!isPublishToolResult(record, publishToolUseIds)) return null;
    return parseMcpPublishResult(result, updatedAt);
  }
  if (isObject(result)) {
    return parseArtifactToolResult(result, updatedAt);
  }
  return null;
}

/** user 行の tool_result が、publish 系 MCP ツールへの応答かどうか */
function isPublishToolResult(
  record: Record<string, unknown>,
  publishToolUseIds: Set<string>
): boolean {
  for (const block of getMessageContent(record)) {
    if (block.type !== 'tool_result') continue;
    if (typeof block.tool_use_id !== 'string') continue;
    if (publishToolUseIds.has(block.tool_use_id)) {
      return true;
    }
  }
  return false;
}

/** claude-artifacts MCP の結果（text ブロック配列）から、JSON で書かれた url / title を拾う */
function parseMcpPublishResult(
  blocks: unknown[],
  updatedAt: number
): ArtifactRecord | null {
  for (const block of blocks) {
    if (!isObject(block)) continue;
    if (block.type !== 'text' || typeof block.text !== 'string') continue;

    const payload = parseJson(block.text);
    if (!isObject(payload)) continue;

    const { url, title } = payload;
    if (typeof url !== 'string' || !url.includes('/artifact/')) continue;

    let resolvedTitle: string | null = null;
    if (typeof title === 'string' && title !== '') {
      resolvedTitle = title;
    }
    return { url, title: resolvedTitle, updatedAt };
  }
  return null;
}

/**
 * 組み込み Artifact ツールの結果（オブジェクト）から url / title を拾う。
 * quickstart / list / read 等の結果も toolUseResult に入るが、url と title を
 * 両方持つのは publish（更新・type からの新規作成）の結果だけなのでそれで絞る。
 * 他人の Artifact を読んだだけのものを出さないよう、owned が false のものは除く。
 */
function parseArtifactToolResult(
  result: Record<string, unknown>,
  updatedAt: number
): ArtifactRecord | null {
  const { url, title, owned } = result;
  if (typeof url !== 'string' || typeof title !== 'string') return null;
  if (!url.includes('/artifact/')) return null;
  if (owned === false) return null;

  return { url, title, updatedAt };
}

/** transcript の message.content のうち、オブジェクトのブロックだけを返す */
function getMessageContent(
  record: Record<string, unknown>
): Record<string, unknown>[] {
  const message = record.message;
  if (!isObject(message)) return [];
  const content = message.content;
  if (!Array.isArray(content)) return [];

  const blocks: Record<string, unknown>[] = [];
  for (const block of content) {
    if (isObject(block)) {
      blocks.push(block);
    }
  }
  return blocks;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
