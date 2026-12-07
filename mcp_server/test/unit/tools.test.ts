import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import type { Client } from '@modelcontextprotocol/client';

import { ItemTree } from '../../src/domain/tree.ts';
import { secondTestApiKey, startServer, testApiKey } from '../client.ts';
import { goal, purpose, task } from '../fixtures.ts';
import { MemoryStore } from '../memoryStore.ts';

let store: MemoryStore;
let server: Awaited<ReturnType<typeof startServer>>;
let client: Client;
const call = (name: string, args: Record<string, unknown> = {}) => server.call(client, name, args);

before(async () => {
  server = await startServer({ store: async () => store, today: () => '2026-11-06' });
  client = await server.connect();
});
after(async () => {
  await client.close();
  await server.close();
});
beforeEach(() => {
  store = new MemoryStore(
    new ItemTree({
      purposes: [purpose('P', { name: '健康' })],
      goals: [goal('G', 'P', { name: '5km走る' })],
      tasks: [
        task('T1', 'G', { scheduledDate: '2026-11-06' }),
        task('T2', 'G', { scheduledDate: '2026-11-01', important: true }),
        task('T3', 'G'),
      ],
    }),
  );
});

describe('API キー', () => {
  test('キーがない・違うと 401', async () => {
    for (const headers of [{}, { authorization: `Bearer ${'x'.repeat(43)}` }]) {
      const res = await fetch(server.url, { method: 'POST', headers });
      assert.equal(res.status, 401);
    }
  });

  test('どのキーでも使える（X-API-Key ヘッダーでも）', async () => {
    const second = await server.connect(secondTestApiKey);
    assert.ok(Array.isArray((await server.call(second, 'list_items')).purposes));
    await second.close();
    const res = await fetch(server.url, {
      method: 'POST',
      headers: { 'x-api-key': testApiKey, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.notEqual(res.status, 401);
  });

  test('不正なリクエストのパスでもサーバーが落ちない', async () => {
    const { connect } = await import('node:net');
    const status = await new Promise<string>((resolve, reject) => {
      const socket = connect(Number(server.url.port), server.url.hostname, () =>
        socket.write('GET //[ HTTP/1.1\r\nHost: x\r\n\r\n'),
      );
      socket.on('data', (d) => {
        resolve(d.toString().split('\r\n')[0] ?? '');
        socket.end();
      });
      socket.on('error', reject);
    });
    assert.match(status, / 404 /);
    const res = await fetch(server.url, { method: 'POST' });
    assert.equal(res.status, 401);
  });

  test('/mcp 以外は 404', async () => {
    const res = await fetch(new URL('/', server.url), {
      headers: { authorization: `Bearer ${testApiKey}` },
    });
    assert.equal(res.status, 404);
  });
});

describe('ツール', () => {
  test('ツールの一覧と注釈', async () => {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    assert.deepEqual(Object.keys(byName).sort(), [
      'achieve', 'create_goal', 'create_purpose', 'create_task', 'delete_item',
      'get_today', 'list_items', 'set_task_done', 'unachieve', 'update_item',
    ]);
    assert.equal(byName['get_today']?.annotations?.readOnlyHint, true);
    assert.equal(byName['delete_item']?.annotations?.destructiveHint, true);
  });

  test('get_today: 期限切れと今日のタスクを、アプリと同じ順で返す', async () => {
    const result = await call('get_today');
    assert.equal(result.today, '2026-11-06');
    const tasks = result.sections[0].goals[0].tasks;
    assert.deepEqual(tasks.map((t: { id: string }) => t.id), ['T2', 'T1']);
    assert.equal(tasks[0].overdue, true);
  });

  test('create_task: 作ったタスクが今日の一覧に出る', async () => {
    const { created } = await call('create_task', {
      goalId: 'G',
      name: '  ストレッチ  ',
      scheduledDate: '2026-11-06',
      urgent: true,
    });
    assert.equal(created.name, 'ストレッチ');
    const tasks = (await call('get_today')).sections[0].goals[0].tasks;
    assert.ok(tasks.some((t: { id: string }) => t.id === created.id));
  });

  test('create_goal・create_purpose', async () => {
    const { created: p } = await call('create_purpose', { name: '学び' });
    const { created: g } = await call('create_goal', {
      purposeId: p.id,
      name: '本を読む',
      dueDate: '2026-12-31',
      achievementCriteria: '3冊',
    });
    assert.equal(g.purposeId, p.id);
    const list = await call('list_items');
    assert.deepEqual(list.purposes.map((x: { id: string }) => x.id), ['P', p.id]);
  });

  test('入力の誤りやルール違反は理由を返す', async () => {
    await assert.rejects(call('create_task', { goalId: 'G', name: '　' }), /name must not be empty/);
    await assert.rejects(call('create_task', { goalId: 'missing', name: 'x' }), /not found/);
    await assert.rejects(call('create_task', { goalId: 'G', name: 'x', scheduledDate: '2026-02-30' }), /YYYY-MM-DD/);
    await assert.rejects(call('create_task', { goalId: 'G', name: 'あ'.repeat(101) }), /at most 100/);
    await assert.rejects(call('update_item', { kind: 'purpose', id: 'P', dueDate: '2026-12-31' }), /cannot be set/);
  });

  test('set_task_done: 最後のタスクを完了にすると、目標の達成を提案する', async () => {
    await call('set_task_done', { taskId: 'T1', done: true });
    const r2 = await call('set_task_done', { taskId: 'T2', done: true });
    assert.equal(r2.suggestion, undefined);
    const r3 = await call('set_task_done', { taskId: 'T3', done: true });
    assert.equal(r3.task.status, 'complete');
    assert.equal(r3.suggestion.goal.id, 'G');
  });

  test('achieve / unachieve: 配下にも及び、取り消すと戻る', async () => {
    await call('set_task_done', { taskId: 'T1', done: true });
    const a = await call('achieve', { kind: 'goal', id: 'G' });
    assert.deepEqual(a.alsoClosed, { goals: 0, tasks: 2 });
    assert.equal(a.suggestion.purpose.id, 'P');
    assert.equal(store.tree.tasks.get('T2')?.status, 'complete_by_parent');
    // 済みの親の配下は読み取り専用
    await assert.rejects(call('set_task_done', { taskId: 'T2', done: false }), /unachieve the goal/);

    const u = await call('unachieve', { kind: 'goal', id: 'G' });
    assert.equal(u.reopenedCount, 2);
    assert.equal(store.tree.tasks.get('T1')?.status, 'complete');
    assert.equal(store.tree.tasks.get('T2')?.status, 'incomplete');
  });

  test('update_item: 編集と付け替え。null で予定日を消せる', async () => {
    await call('create_goal', { purposeId: 'P', name: '別の目標', dueDate: '2027-01-31', achievementCriteria: 'x' });
    const other = [...store.tree.goals.values()].find((g) => g.name === '別の目標')!;
    const r = await call('update_item', { kind: 'task', id: 'T1', parentId: other.id, scheduledDate: null, important: true });
    assert.equal(r.changed, true);
    const t1 = store.tree.tasks.get('T1')!;
    assert.deepEqual([t1.goalId, t1.scheduledDate, t1.important], [other.id, null, true]);
  });

  test('delete_item: 配下ごと削除する', async () => {
    const r = await call('delete_item', { kind: 'purpose', id: 'P' });
    assert.deepEqual(r.alsoDeleted, { goals: 1, tasks: 3 });
    assert.equal(store.tree.tasks.size, 0);
  });
});
