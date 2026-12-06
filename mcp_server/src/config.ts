/** 環境変数から読む設定（DES-002 7章）。 */
export interface Config {
  /** Claude がヘッダー（`Authorization: Bearer ...`）で送る API キー。 */
  readonly apiKey: string;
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Environment variable ${name} is required`);
    return value;
  };
  const apiKey = required('API_KEY');
  if (apiKey.length < minApiKeyLength) {
    throw new Error(`API_KEY must be at least ${minApiKeyLength} characters`);
  }
  const timeZone = env['TIME_ZONE']?.trim() || 'Asia/Tokyo';
  // 不正なタイムゾーン名なら、ここで RangeError にする
  new Intl.DateTimeFormat('en-US', { timeZone });
  return {
    apiKey,
    uid: required('FIREBASE_UID'),
    firebaseProjectId: required('FIREBASE_PROJECT_ID'),
    firebaseWebApiKey: required('FIREBASE_WEB_API_KEY'),
    timeZone,
    port: Number(env['PORT'] ?? 8080),
    authEmulatorHost: env['FIREBASE_AUTH_EMULATOR_HOST'] || undefined,
    firestoreEmulatorHost: env['FIRESTORE_EMULATOR_HOST'] || undefined,
  };
}
