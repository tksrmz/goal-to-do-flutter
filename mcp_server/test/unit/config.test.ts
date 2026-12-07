import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { loadConfig } from '../../src/config.ts';

const base = {
  FIREBASE_UID: 'uid',
  FIREBASE_PROJECT_ID: 'demo-goal-to-do',
  FIREBASE_WEB_API_KEY: 'fake-api-key',
};
const key = (c: string) => c.repeat(43);

describe('API キーの設定', () => {
  test('API_KEY と API_KEY_<名前> をすべて読む', () => {
    const env = { ...base, API_KEY: key('a'), API_KEY_PHONE: key('b'), API_KEYX: key('c') };
    const config = loadConfig(env);
    assert.deepEqual(config.apiKeys, [key('a'), key('b')]);
  });

  test('API_KEY がなくても API_KEY_<名前> があればよい', () => {
    assert.deepEqual(loadConfig({ ...base, API_KEY_PHONE: key('b') }).apiKeys, [key('b')]);
  });

  test('キーが1つもなければエラー', () => {
    assert.throws(() => loadConfig({ ...base, API_KEY: ' ' }), /API_KEY is required/);
  });

  test('短いキーはエラー', () => {
    assert.throws(
      () => loadConfig({ ...base, API_KEY: key('a'), API_KEY_PHONE: 'short' }),
      /API_KEY_PHONE must be at least 43 characters/,
    );
  });
});
