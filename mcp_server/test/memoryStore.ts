import type { ItemKind } from '../src/domain/items.ts';
import type { Mutation } from '../src/domain/mutation.ts';
import { ItemTree } from '../src/domain/tree.ts';
import type { ItemStore } from '../src/tools.ts';

/** テスト用のメモリ上のデータ。作成日時はコミットの順に振る。 */
export class MemoryStore implements ItemStore {
  tree: ItemTree;
  #seq = 0;
  #clock = Date.UTC(2026, 0, 1);

  constructor(tree = new ItemTree()) {
    this.tree = tree;
  }

  async loadTree(): Promise<ItemTree> {
    return this.tree;
  }

  newId(kind: ItemKind): string {
    return `${kind}-${++this.#seq}`;
  }

  async commit(mutation: Mutation): Promise<void> {
    const stamped = {
      writes: mutation.writes.map((w) =>
        w.type === 'create' ? { ...w, item: { ...w.item, createdAt: new Date(this.#clock++) } } : w,
      ),
    };
    this.tree = this.tree.apply(stamped);
  }
}
