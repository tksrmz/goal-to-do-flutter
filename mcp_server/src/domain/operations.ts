import {
  isDone,
  isDoneByParent,
  type Item,
  type ItemRef,
  parentIdOf,
  refKey,
  type Task,
  withStatus,
} from './items.ts';
import type { ItemWrite, Mutation } from './mutation.ts';
import type { ItemTree } from './tree.ts';

/**
 * 操作ルール（REQ-001 6.3）。ツリーから書き換え先を決め、一括で反映する Mutation を組み立てる。
 * lib/domain/operations.dart の移植。ルールを変えるときは両方を合わせて変える。
 */

/** ルール上できない操作をしようとした。メッセージは Claude にそのまま返す。 */
export class OperationNotAllowed extends Error {
  override name = 'OperationNotAllowed';
}

/** 一緒に書き換わる配下の件数。 */
export interface DescendantCounts {
  readonly goals: number;
  readonly tasks: number;
}

const count = (items: readonly Item[]): DescendantCounts => ({
  goals: items.filter((i) => i.kind === 'goal').length,
  tasks: items.filter((i) => i.kind === 'task').length,
});

/** 配下にも及ぶ操作の内容。 */
export interface OperationPlan {
  readonly mutation: Mutation;
  readonly counts: DescendantCounts;
}

const label = (ref: ItemRef) => refKey(ref);

// ---- 何ができるか（6.3.6 済みの親の配下は読み取り専用） ----

/** 編集・削除・状態の変更ができるか。親が済みなら読み取り専用。 */
export function canModify(tree: ItemTree, item: Item): boolean {
  const parent = tree.parentOf(item);
  return !(parent !== undefined && isDone(parent));
}

/** 目的・目標を達成にできるか。 */
export function canAchieve(tree: ItemTree, item: Item): boolean {
  switch (item.kind) {
    case 'purpose':
      return item.status === 'unachieved';
    case 'goal':
      return item.status === 'unachieved' && canModify(tree, item);
    case 'task':
      return false;
  }
}

/** 目的・目標の達成を取り消せるか。自分で達成したもの（`achieved`）だけが対象（6.3.4）。 */
export function canUnachieve(tree: ItemTree, item: Item): boolean {
  switch (item.kind) {
    case 'purpose':
      return item.status === 'achieved';
    case 'goal':
      return item.status === 'achieved' && canModify(tree, item);
    case 'task':
      return false;
  }
}

/** タスクの完了を切り替えられるか（6.3.5）。 */
export function canToggleTask(tree: ItemTree, task: Task): boolean {
  return canModify(tree, task) && task.status !== 'complete_by_parent';
}

// ---- 作成・編集（6.3.1） ----

/** 項目を作成する。親は存在し、未済みでなければならない。 */
export function create(tree: ItemTree, item: Item): Mutation {
  if (tree.find(item) !== undefined) {
    throw new OperationNotAllowed(`${label(item)} already exists`);
  }
  checkNewParent(tree, item);
  return { writes: [{ type: 'create', item }] };
}

/** 項目を編集する（親の付け替えを含む）。状態と作成日時は変えない。 */
export function update(tree: ItemTree, after: Item): Mutation {
  const before = requireItem(tree, after);
  if (before.kind !== after.kind) throw new Error('kind mismatch');
  if (!canModify(tree, before)) {
    throw new OperationNotAllowed(`${label(before)} is read-only because its parent is done`);
  }
  if (
    before.status !== after.status ||
    before.createdAt?.getTime() !== after.createdAt?.getTime()
  ) {
    throw new OperationNotAllowed('update cannot change status or createdAt');
  }
  if (parentIdOf(before) !== parentIdOf(after)) checkNewParent(tree, after);
  if (sameFields(before, after)) return { writes: [] };
  return { writes: [{ type: 'update', before, after }] };
}

// ---- 削除（6.3.2） ----

/** 項目と、その配下をすべて削除する。 */
export function remove(tree: ItemTree, ref: ItemRef): OperationPlan {
  const item = requireItem(tree, ref);
  if (!canModify(tree, item)) {
    throw new OperationNotAllowed(`${label(ref)} is read-only because its parent is done`);
  }
  const descendants = tree.descendantsOf(item);
  return {
    mutation: {
      writes: [
        { type: 'delete', ref: { kind: item.kind, id: item.id } },
        ...descendants.map((d): ItemWrite => ({ type: 'delete', ref: { kind: d.kind, id: d.id } })),
      ],
    },
    counts: count(descendants),
  };
}

// ---- 達成（6.3.3） ----

/** 目的・目標を達成にし、配下の未済みの項目を「親の達成で済み」にする。 */
export function achieve(tree: ItemTree, ref: ItemRef): OperationPlan {
  const item = requireItem(tree, ref);
  if (!canAchieve(tree, item)) throw new OperationNotAllowed(`${label(ref)} cannot be achieved`);
  const changed = tree.descendantsOf(item).filter((d) => !isDone(d));
  return {
    mutation: {
      writes: [
        { type: 'update', before: item, after: withStatus(item, true, false) },
        ...changed.map(
          (d): ItemWrite => ({ type: 'update', before: d, after: withStatus(d, true, true) }),
        ),
      ],
    },
    counts: count(changed),
  };
}

// ---- 達成の取り消し（6.3.4） ----

/**
 * 目的・目標の達成を取り消し、「親の達成で済み」の配下を未済みに戻す。
 * 自分で済みにした子（`achieved` / `complete`）とその配下は変えない。
 */
export function unachieve(tree: ItemTree, ref: ItemRef): Mutation {
  const item = requireItem(tree, ref);
  if (!canUnachieve(tree, item)) {
    throw new OperationNotAllowed(`${label(ref)} cannot be unachieved`);
  }
  const writes: ItemWrite[] = [
    { type: 'update', before: item, after: withStatus(item, false, false) },
  ];
  const revertChildren = (parent: Item) => {
    for (const child of tree.childrenOf(parent)) {
      if (isDoneByParent(child)) {
        writes.push({ type: 'update', before: child, after: withStatus(child, false, false) });
        revertChildren(child);
      }
    }
  };
  revertChildren(item);
  return { writes };
}

// ---- タスクの完了（6.3.5） ----

/** タスクを完了・未完了にする。親や兄弟には波及しない。すでにその状態なら何もしない。 */
export function setTaskDone(tree: ItemTree, taskId: string, done: boolean): Mutation {
  const task = requireItem(tree, { kind: 'task', id: taskId });
  if (task.kind !== 'task') throw new Error('unreachable');
  if (isDone(task) === done) return { writes: [] };
  if (!canToggleTask(tree, task)) {
    throw new OperationNotAllowed(
      task.status === 'complete_by_parent'
        ? `${label(task)} was completed by its parent goal's achievement; unachieve the goal instead`
        : `${label(task)} is read-only because its parent is done`,
    );
  }
  return { writes: [{ type: 'update', before: task, after: withStatus(task, done, false) }] };
}

// ---- 達成の提案（6.4） ----

/** タスクを完了にしたあと（反映後のツリー）、親の目標の配下タスクがすべて済みなら、その目標を返す。 */
export function suggestGoalAfterTaskCompleted(tree: ItemTree, taskId: string): Item | undefined {
  const task = tree.tasks.get(taskId);
  if (task === undefined || !isDone(task)) return undefined;
  const goal = tree.goals.get(task.goalId);
  if (goal === undefined || !canAchieve(tree, goal)) return undefined;
  return tree.tasksOf(goal.id).every(isDone) ? goal : undefined;
}

/** 目標を達成にしたあと（反映後のツリー）、親の目的の配下目標がすべて済みなら、その目的を返す。 */
export function suggestPurposeAfterGoalAchieved(tree: ItemTree, goalId: string): Item | undefined {
  const goal = tree.goals.get(goalId);
  if (goal === undefined || !isDone(goal)) return undefined;
  const purpose = tree.purposes.get(goal.purposeId);
  if (purpose === undefined || !canAchieve(tree, purpose)) return undefined;
  return tree.goalsOf(purpose.id).every(isDone) ? purpose : undefined;
}

// ---- 内部 ----

function requireItem(tree: ItemTree, ref: ItemRef): Item {
  const item = tree.find(ref);
  if (item === undefined) throw new OperationNotAllowed(`${label(ref)} not found`);
  return item;
}

function checkNewParent(tree: ItemTree, item: Item): void {
  const parentId = parentIdOf(item);
  if (parentId === null) return;
  const parent = tree.parentOf(item);
  if (parent === undefined) {
    throw new OperationNotAllowed(`parent ${parentId} of ${label(item)} not found`);
  }
  if (isDone(parent) || !canModify(tree, parent)) {
    throw new OperationNotAllowed(`parent ${label(parent)} is done`);
  }
}

function sameFields(a: Item, b: Item): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  keys.delete('createdAt');
  return [...keys].every(
    (k) => (a as unknown as Record<string, unknown>)[k] === (b as unknown as Record<string, unknown>)[k],
  );
}
