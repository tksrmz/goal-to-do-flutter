import {
  collection,
  doc,
  type Firestore,
  getDocs,
  writeBatch,
} from 'firebase/firestore/lite';

import type { Goal, ItemKind, ItemRef, Purpose, Task } from '../domain/items.ts';
import type { Mutation } from '../domain/mutation.ts';
import { ItemTree } from '../domain/tree.ts';
import { collectionName, createData, itemFromFirestore, updateData } from './codec.ts';

/**
 * ログイン中のユーザーの `users/{uid}/{purposes,goals,tasks}` を読み書きする
 * （DES-001 4章、DES-002 5章）。
 */
export class ItemRepository {
  readonly #db: Firestore;
  readonly #uid: string;

  constructor(db: Firestore, uid: string) {
    this.#db = db;
    this.#uid = uid;
  }

  #collection(kind: ItemKind) {
    return collection(this.#db, 'users', this.#uid, collectionName(kind));
  }

  #doc(ref: ItemRef) {
    return doc(this.#collection(ref.kind), ref.id);
  }

  /** 3つのコレクションの全体を読み、ツリーにする。形の正しくないドキュメントは読み飛ばす。 */
  async loadTree(): Promise<ItemTree> {
    const [purposes, goals, tasks] = await Promise.all(
      (['purpose', 'goal', 'task'] as const).map(async (kind) => {
        const snapshot = await getDocs(this.#collection(kind));
        return snapshot.docs.flatMap((d) => {
          try {
            return [itemFromFirestore(kind, d.id, d.data())];
          } catch (e) {
            console.warn(`Skipped malformed ${kind} ${d.id}: ${String(e)}`);
            return [];
          }
        });
      }),
    );
    return new ItemTree({
      purposes: purposes as Purpose[],
      goals: goals as Goal[],
      tasks: tasks as Task[],
    });
  }

  /** 新しい項目の ID（Firestore の自動 ID）。 */
  newId(kind: ItemKind): string {
    return doc(this.#collection(kind)).id;
  }

  /** [mutation] を1つのバッチでコミットする（6.3.7）。 */
  async commit(mutation: Mutation): Promise<void> {
    if (mutation.writes.length === 0) return;
    const batch = writeBatch(this.#db);
    for (const write of mutation.writes) {
      switch (write.type) {
        case 'create':
          batch.set(this.#doc(write.item), createData(write.item));
          break;
        case 'update': {
          const data = updateData(write.before, write.after);
          if (Object.keys(data).length > 0) batch.update(this.#doc(write.after), data);
          break;
        }
        case 'delete':
          batch.delete(this.#doc(write.ref));
          break;
      }
    }
    await batch.commit();
  }
}
