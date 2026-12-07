import type { AddressInfo } from 'node:net';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { createApp } from '../src/http.ts';
import type { ToolDeps } from '../src/tools.ts';

export const testApiKey = 'k'.repeat(43);
/** 2つ目のキー（複数のキーを受け付けることの確認用）。 */
export const secondTestApiKey = 'm'.repeat(43);

/** HTTP サーバーを起動し、MCP クライアントでつなぐ。 */
export async function startServer(deps: ToolDeps) {
  const app = createApp([testApiKey, secondTestApiKey], deps);
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const url = new URL(`http://127.0.0.1:${(app.address() as AddressInfo).port}/mcp`);

  const connect = async (apiKey: string | undefined = testApiKey) => {
    const client = new Client({ name: 'test', version: '1.0.0' });
    const headers: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
    return client;
  };

  /** ツールを呼び、結果の JSON を返す。エラーなら例外にする。 */
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text: string }[])[0]?.text ?? '';
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };

  return { app, url, connect, call, close: () => new Promise((r) => app.close(r)) };
}
