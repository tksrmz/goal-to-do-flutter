/** 環境変数から読む設定（DES-002 7章）。 */
export interface Config {
  /**
   * Claude がヘッダー（`X-API-Key: ...`）で送る API キー。どれか1つに一致すれば通す。
   * `API_KEY` と `API_KEY_<名前>`（例: `API_KEY_PHONE`）の環境変数から読む。
   */
  readonly apiKeys: readonly string[];
  /** データを読み書きする利用者の UID。この利用者としてだけログインする。 */
  readonly uid: string;
  readonly firebaseProjectId: string;
  /** Firebase の Web API キー（Web アプリの設定値。秘密ではない）。 */
  readonly firebaseWebApiKey: string;
  /** 「今日」を決めるタイムゾーン。 */
  readonly timeZone: string;
  readonly port: number;
  /** Emulator に接続するとき（テスト用）。`host:port`。 */
  readonly authEmulatorHost: string | undefined;
  readonly firestoreEmulatorHost: string | undefined;
}

/** API キーの最小の長さ（32バイトを Base64 にした長さ）。 */
export const minApiKeyLength = 43;

/** API キーを入れる環境変数の名前。`API_KEY` か `API_KEY_<名前>`。 */
const apiKeyEnvName = /^API_KEY(_[A-Z0-9_]+)?$/;

/** `API_KEY` と `API_KEY_<名前>` の値。少なくとも1つ要る。 */
function loadApiKeys(env: NodeJS.ProcessEnv): string[] {
  const keys: string[] = [];
  for (const name of Object.keys(env).filter((n) => apiKeyEnvName.test(n)).sort()) {
    const value = env[name]?.trim();
    if (!value) continue;
    if (value.length < minApiKeyLength) {
      throw new Error(`${name} must be at least ${minApiKeyLength} characters`);
    }
    keys.push(value);
  }
  if (keys.length === 0) throw new Error('Environment variable API_KEY is required');
  return keys;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Environment variable ${name} is required`);
    return value;
  };
  const apiKeys = loadApiKeys(env);
  const timeZone = env['TIME_ZONE']?.trim() || 'Asia/Tokyo';
  // 不正なタイムゾーン名なら、ここで RangeError にする
  new Intl.DateTimeFormat('en-US', { timeZone });
  return {
    apiKeys,
    uid: required('FIREBASE_UID'),
    firebaseProjectId: required('FIREBASE_PROJECT_ID'),
    firebaseWebApiKey: required('FIREBASE_WEB_API_KEY'),
    timeZone,
    port: Number(env['PORT'] ?? 8080),
    authEmulatorHost: env['FIREBASE_AUTH_EMULATOR_HOST'] || undefined,
    firestoreEmulatorHost: env['FIRESTORE_EMULATOR_HOST'] || undefined,
  };
}
