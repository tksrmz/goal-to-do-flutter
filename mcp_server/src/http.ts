import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';

import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';

import { createServer, type ToolDeps } from './tools.ts';

/** MCP のエンドポイント。claude.ai のカスタムコネクタにはこのパスまでの URL を登録する。 */
export const mcpPath = '/mcp';

/** 定数時間で比べる（長さの違いも漏らさないよう、ハッシュにしてから比べる）。 */
function sameSecret(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** `Authorization: Bearer <key>` または `X-API-Key: <key>` の値。 */
export function apiKeyOf(req: IncomingMessage): string | undefined {
  const auth = req.headers['authorization'];
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1];
  }
  const key = req.headers['x-api-key'];
  return typeof key === 'string' ? key.trim() : undefined;
}

/** HTTP サーバー。API キー（どれか1つに一致すればよい）を照合してから MCP のハンドラに渡す（DES-002 6章）。 */
export function createApp(apiKeys: readonly string[], deps: ToolDeps): Server {
  const mcp = toNodeHandler(createMcpHandler(() => createServer(deps)));
  return createHttpServer((req, res) => {
    // URL として解釈すると、`//[` のような不正な値で例外になりプロセスが落ちるので、文字列で比べる
    const path = (req.url ?? '/').split('?')[0];
    if (path !== mcpPath) {
      res.writeHead(404).end();
      return;
    }
    const given = apiKeyOf(req);
    // 一致したところで止めず、すべてのキーと比べる（どのキーで通ったかを時間で漏らさない）
    const matched = given !== undefined && apiKeys.map((k) => sameSecret(given, k)).includes(true);
    if (!matched) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_api_key' }));
      return;
    }
    // IncomingMessage の method は型の上では省略可能だが、サーバーが受けたリクエストには必ずある
    void mcp(req as Parameters<typeof mcp>[0], res);
  });
}
