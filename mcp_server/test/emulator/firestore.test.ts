import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

import { loadConfig } from '../../src/config.ts';
import { FirebaseSession } from '../../src/data/session.ts';
import { todayIn } from '../../src/tools.ts';
import { startServer, testApiKey } from '../client.ts';

/**
 * Firestore Emulator・Auth Emulator に対する結合テスト（DES-002 8章）。
 * セキュリティルール（firestore.rules）に拒否されずに読み書きできることを確かめる。
 *
 * firebase emulators:exec --only auth,firestore --project demo-goal-to-do "npm --prefix mcp_server run test:emulator"
 */

const projectId = process.env['GCLOUD_PROJECT'] ?? 'demo-goal-to-do';
const uid = 'mcp-test-user';
const config = loadConfig({
  ...process.env,
  API_KEY: testApiKey,
  FIREBASE_UID: uid,
  FIREBASE_PROJECT_ID: projectId,
  FIREBASE_WEB_API_KEY: 'fake-api-key',
});
assert.ok(config.firestoreEmulatorHost && config.authEmulatorHost, 'run with the emulators');

const admin = getFirestore(initializeApp({ projectId }, 'test-admin'));
const session = new FirebaseSession(config);
let server: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  await fetch(`http://${config.firestoreEmulatorHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`, {
    method: 'DELETE',
  });
  server = await startServer({ store: () => session.repository(), today: todayIn('Asia/Tokyo') });
});
after(() => server.close());

test('作成・完了・達成・削除がルールに通り、アプリと同じ形で保存される', async () => {
  const client = await server.connect();
  const call = (name: string, args: Record<string, unknown> = {}) => server.call(client, name, args);

  const { created: p } = await call('create_purpose', { name: '健康', description: null });
  const { created: g } = await call('create_goal', {
    purposeId: p.id,
    name: '5km走る',
    dueDate: '2027-03-31',
    achievementCriteria: '30分以内',
  });
  const { created: t } = await call('create_task', { goalId: g.id, name: 'ジョギング', scheduledDate: '2026-01-01' });

  // 保存された形（DES-001 3.3）
  const taskDoc = await admin.doc(`users/${uid}/tasks/${t.id}`).get();
  const data = taskDoc.data()!;
  assert.ok(data['createdAt'] instanceof Timestamp);
  assert.deepEqual(
    { ...data, createdAt: null },
    {
      goalId: g.id,
      name: 'ジョギング',
      scheduledDate: '2026-01-01',
      important: false,
      urgent: false,
      status: 'incomplete',
      createdAt: null,
    },
  );

  // 読み取り（作成日時が入った状態で読める）
  const today = await call('get_today');
  assert.deepEqual(today.sections[0].goals[0].tasks.map((x: { id: string }) => x.id), [t.id]);

  // 更新・達成（バッチで配下も書き換える）
  await call('update_item', { kind: 'task', id: t.id, important: true });
  const achieved = await call('achieve', { kind: 'purpose', id: p.id });
  assert.deepEqual(achieved.alsoClosed, { goals: 1, tasks: 1 });
  assert.equal((await admin.doc(`users/${uid}/tasks/${t.id}`).get()).get('status'), 'complete_by_parent');
  await call('unachieve', { kind: 'purpose', id: p.id });
  assert.equal((await admin.doc(`users/${uid}/tasks/${t.id}`).get()).get('status'), 'incomplete');

  // 削除
  await call('delete_item', { kind: 'purpose', id: p.id });
  assert.equal((await admin.collection(`users/${uid}/tasks`).get()).size, 0);
  await client.close();
});
