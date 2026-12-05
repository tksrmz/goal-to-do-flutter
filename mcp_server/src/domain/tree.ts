import type { Goal, Item, ItemRef, Purpose, Task } from './items.ts';
import type { Mutation } from './mutation.ts';
import { compareByCreatedAt, sortByCreatedAt } from './ordering.ts';

/**
 * 目的・目標・タスクの一覧から組み立てた、読み取り専用のツリー（DES-001 4.1、6.3）。
 * lib/domain/item_tree.dart の移植。親が見つからない項目は、ツリーの子としてはたどらない。
 */
export class ItemTree {
  readonly purposes: ReadonlyMap<string, Purpose>;
  readonly goals: ReadonlyMap<string, Goal>;
  readonly tasks: ReadonlyMap<string, Task>;

  readonly #goalsByPurpose = new Map<string, Goal[]>();
  readonly #tasksByGoal = new Map<string, Task[]>();

  constructor(
    items: {
      purposes?: Iterable<Purpose>;
      goals?: Iterable<Goal>;
      tasks?: Iterable<Task>;
    } = {},
  ) {
    this.purposes = new Map([...(items.purposes ?? [])].map((p) => [p.id, p]));
    this.goals = new Map([...(items.goals ?? [])].map((g) => [g.id, g]));
    this.tasks = new Map([...(items.tasks ?? [])].map((t) => [t.id, t]));
    for (const goal of this.goals.values()) {
      const list = this.#goalsByPurpose.get(goal.purposeId) ?? [];
      list.push(goal);
      this.#goalsByPurpose.set(goal.purposeId, list);
    }
    for (const task of this.tasks.values()) {
      const list = this.#tasksByGoal.get(task.goalId) ?? [];
      list.push(task);
      this.#tasksByGoal.set(task.goalId, list);
    }
    for (const list of this.#goalsByPurpose.values()) list.sort(compareByCreatedAt);
  }

  /** すべての目的（作成日時の古い順）。 */
  get sortedPurposes(): Purpose[] {
    return sortByCreatedAt(this.purposes.values());
  }

  /** 目的の配下の目標（作成日時の古い順）。 */
  goalsOf(purposeId: string): readonly Goal[] {
    return this.#goalsByPurpose.get(purposeId) ?? [];
  }

  /** 目標の配下のタスク（順不同）。 */
  tasksOf(goalId: string): readonly Task[] {
    return this.#tasksByGoal.get(goalId) ?? [];
  }

  find(ref: ItemRef): Item | undefined {
    switch (ref.kind) {
      case 'purpose':
        return this.purposes.get(ref.id);
      case 'goal':
        return this.goals.get(ref.id);
      case 'task':
        return this.tasks.get(ref.id);
    }
  }

  /** 親の項目。目的、または親が見つからなければ `undefined`。 */
  parentOf(item: Item): Item | undefined {
    switch (item.kind) {
      case 'purpose':
        return undefined;
      case 'goal':
        return this.purposes.get(item.purposeId);
      case 'task':
        return this.goals.get(item.goalId);
    }
  }

  /** 子の項目（目的なら目標、目標ならタスク）。 */
  childrenOf(item: Item): readonly Item[] {
    switch (item.kind) {
      case 'purpose':
        return this.goalsOf(item.id);
      case 'goal':
        return this.tasksOf(item.id);
      case 'task':
        return [];
    }
  }

  /** 配下（子と孫）の項目。 */
  descendantsOf(item: Item): Item[] {
    return this.childrenOf(item).flatMap((child) => [child, ...this.descendantsOf(child)]);
  }

  /** [mutation] を反映したあとのツリー。 */
  apply(mutation: Mutation): ItemTree {
    const purposes = new Map(this.purposes);
    const goals = new Map(this.goals);
    const tasks = new Map(this.tasks);
    const put = (item: Item) => {
      if (item.kind === 'purpose') purposes.set(item.id, item);
      else if (item.kind === 'goal') goals.set(item.id, item);
      else tasks.set(item.id, item);
    };
    for (const write of mutation.writes) {
      if (write.type === 'create') put(write.item);
      else if (write.type === 'update') put(write.after);
      else if (write.ref.kind === 'purpose') purposes.delete(write.ref.id);
      else if (write.ref.kind === 'goal') goals.delete(write.ref.id);
      else tasks.delete(write.ref.id);
    }
    return new ItemTree({
      purposes: purposes.values(),
      goals: goals.values(),
      tasks: tasks.values(),
    });
  }
}
