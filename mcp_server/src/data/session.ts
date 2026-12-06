import { type App as AdminApp, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { type FirebaseApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithCustomToken } from 'firebase/auth';
import { connectFirestoreEmulator, type Firestore, getFirestore } from 'firebase/firestore/lite';

import type { Config } from '../config.ts';
import { ItemRepository } from './repository.ts';

/**
 * 利用者としての Firebase へのログイン（DES-002 2.3）。
 *
 * Admin SDK で利用者のカスタムトークンを作り、クライアント SDK でその利用者としてログインする。
 * Firestore へはクライアント SDK で読み書きするので、セキュリティルールが効く。
 * Admin SDK はトークンの作成にだけ使い、データには触れない（サービスアカウントにも Firestore の権限を与えない）。
 */
export class FirebaseSession {
  readonly #config: Config;
  readonly #admin: AdminApp;
  readonly #app: FirebaseApp;
  readonly #db: Firestore;
  #signingIn: Promise<void> | undefined;

  constructor(config: Config) {
    this.#config = config;
    // Cloud Run ではサービスアカウントの権限で署名する（鍵ファイルを置かない）。
    // Emulator では FIREBASE_AUTH_EMULATOR_HOST により署名なしのトークンになる
    this.#admin = initializeAdminApp({ projectId: config.firebaseProjectId }, 'admin');
    this.#app = initializeApp(
      {
        apiKey: config.firebaseWebApiKey,
        projectId: config.firebaseProjectId,
        authDomain: `${config.firebaseProjectId}.firebaseapp.com`,
      },
      'client',
    );
    const auth = getAuth(this.#app);
    this.#db = getFirestore(this.#app);
    if (config.authEmulatorHost) {
      connectAuthEmulator(auth, `http://${config.authEmulatorHost}`, { disableWarnings: true });
    }
    if (config.firestoreEmulatorHost) {
      const [host, port] = config.firestoreEmulatorHost.split(':');
      connectFirestoreEmulator(this.#db, host ?? 'localhost', Number(port));
    }
  }

  /** ログイン済みのリポジトリ。ログインしていなければログインする。 */
  async repository(): Promise<ItemRepository> {
    await this.#ensureSignedIn();
    return new ItemRepository(this.#db, this.#config.uid);
  }

  async #ensureSignedIn(): Promise<void> {
    const auth = getAuth(this.#app);
    if (auth.currentUser?.uid === this.#config.uid) return;
    // 同時に来たリクエストで何度もログインしない
    this.#signingIn ??= (async () => {
      try {
        // 作るのは設定した利用者のトークンだけ（DES-002 2.3）
        const token = await getAdminAuth(this.#admin).createCustomToken(this.#config.uid);
        await signInWithCustomToken(auth, token);
      } finally {
        this.#signingIn = undefined;
      }
    })();
    await this.#signingIn;
  }
}
