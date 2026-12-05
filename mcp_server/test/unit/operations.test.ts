import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { refKey } from '../../src/domain/items.ts';
import { type Mutation, newlyDone, writeRef } from '../../src/domain/mutation.ts';
import {
  achieve,
  canModify,
  canToggleTask,
  canUnachieve,
  create,
  OperationNotAllowed,
  remove,
  setTaskDone,
  suggestGoalAfterTaskCompleted,
  suggestPurposeAfterGoalAchieved,
  unachieve,
  update,
} from '../../src/domain/operations.ts';
import { ItemTree } from '../../src/domain/tree.ts';
import { goal, purpose, task } from '../fixtures.ts';

/** test/domain/operations_test.dart・suggestions_test.dart と同じケース。 */

const refsOf = (m: Mutation) => m.writes.map((w) => refKey(writeRef(w)));
const statusesOf = (m: Mutation) =>
  Object.fromEntries(m.writes.flatMap((w) => (w.type === 'update' ? [[w.after.id, w.after.status]] : [])));
const sorted = (a: string[]) => [...a].sort();
const P = (id: string) => ({ kind: 'purpose' as const, id });
const G = (id: string) => ({ kind: 'goal' as const, id });
const T = (id: string) => ({ kind: 'task' as const, id });
const notAllowed = (fn: () => unknown) => assert.throws(fn, OperationNotAllowed);

describe('削除（6.3.2）', () => {
  const tree = new ItemTree({
    purposes: [purpose('A'), purpose('B')],
    goals: [goal('X', 'A'), goal('Y', 'A'), goal('Z', 'B')],
    tasks: [task('x1', 'X'), task('x2', 'X'), task('y1', 'Y', { status: 'complete' }), task('z1', 'Z')],
  });

  test('AC-019: 目的を削除すると、配下の目標・タスクもすべて削除する', () => {
    const plan = remove(tree, P('A'));
    assert.deepEqual(
      sorted(refsOf(plan.mutation)),
      sorted(['purpose:A', 'goal:X', 'goal:Y', 'task:x1', 'task:x2', 'task:y1']),
    );
    assert.ok(plan.mutation.writes.every((w) => w.type === 'delete'));
    assert.deepEqual(plan.counts, { goals: 2, tasks: 3 });
  });

  test('AC-027: 目標を削除すると、配下のタスクも削除する', () => {
    const plan = remove(tree, G('X'));
    assert.deepEqual(sorted(refsOf(plan.mutation)), sorted(['goal:X', 'task:x1', 'task:x2']));
    assert.deepEqual(plan.counts, { goals: 0, tasks: 2 });
  });

  test('AC-035: タスクの削除はそのタスクのみ', () => {
    const plan = remove(tree, T('z1'));
    assert.deepEqual(refsOf(plan.mutation), ['task:z1']);
    assert.deepEqual(plan.counts, { goals: 0, tasks: 0 });
  });
});

describe('達成（6.3.3）', () => {
  test('AC-038: 目標を達成にすると、未完了のタスクだけが親の達成で完了になる', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T1', 'X', { status: 'complete' }), task('T2', 'X')],
    });
    const plan = achieve(tree, G('X'));
    assert.deepEqual(statusesOf(plan.mutation), { X: 'achieved', T2: 'complete_by_parent' });
    assert.deepEqual(plan.counts, { goals: 0, tasks: 1 });
  });

  test('AC-039: 目的を達成にすると、未済みの目標・タスクが親の達成で済みになる', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('G1', 'P', { status: 'achieved' }), goal('G2', 'P')],
      tasks: [task('T0', 'G1', { status: 'complete' }), task('T', 'G2')],
    });
    const plan = achieve(tree, P('P'));
    assert.deepEqual(statusesOf(plan.mutation), {
      P: 'achieved',
      G2: 'achieved_by_parent',
      T: 'complete_by_parent',
    });
    assert.deepEqual(plan.counts, { goals: 1, tasks: 1 });
  });

  test('AC-040: 配下がすべて済みなら、一緒に済みになる件数は0', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T1', 'X', { status: 'complete' })],
    });
    const plan = achieve(tree, G('X'));
    assert.deepEqual(plan.counts, { goals: 0, tasks: 0 });
    assert.deepEqual(statusesOf(plan.mutation), { X: 'achieved' });
  });

  test('達成済みの項目やタスクは達成にできない', () => {
    const tree = new ItemTree({
      purposes: [purpose('P', { status: 'achieved' })],
      goals: [goal('X', 'P', { status: 'achieved_by_parent' })],
      tasks: [task('T', 'X', { status: 'complete_by_parent' })],
    });
    notAllowed(() => achieve(tree, P('P')));
    notAllowed(() => achieve(tree, G('X')));
    notAllowed(() => achieve(tree, T('T')));
  });
});

describe('達成の取り消し（6.3.4）', () => {
  test('REQ-001 6.3.4 の例: 目的を達成し、取り消すと元に戻る', () => {
    const before = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('G1', 'P', { status: 'achieved' }), goal('G2', 'P')],
      tasks: [task('T1', 'G2', { status: 'complete' }), task('T2', 'G2')],
    });
    const achieved = before.apply(achieve(before, P('P')).mutation);
    assert.equal(achieved.goals.get('G1')?.status, 'achieved');
    assert.equal(achieved.goals.get('G2')?.status, 'achieved_by_parent');
    assert.equal(achieved.tasks.get('T1')?.status, 'complete');
    assert.equal(achieved.tasks.get('T2')?.status, 'complete_by_parent');

    const reverted = achieved.apply(unachieve(achieved, P('P')));
    assert.equal(reverted.purposes.get('P')?.status, 'unachieved');
    assert.equal(reverted.goals.get('G1')?.status, 'achieved');
    assert.equal(reverted.goals.get('G2')?.status, 'unachieved');
    assert.equal(reverted.tasks.get('T1')?.status, 'complete');
    assert.equal(reverted.tasks.get('T2')?.status, 'incomplete');
  });

  test('AC-041: 目標の達成を取り消すと、親の達成で完了のタスクだけが未完了に戻る', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P', { status: 'achieved' })],
      tasks: [task('T1', 'X', { status: 'complete' }), task('T2', 'X', { status: 'complete_by_parent' })],
    });
    assert.deepEqual(statusesOf(unachieve(tree, G('X'))), { X: 'unachieved', T2: 'incomplete' });
  });

  test('AC-042: 自分で達成した目標の配下はたどらない', () => {
    const tree = new ItemTree({
      purposes: [purpose('P', { status: 'achieved' })],
      goals: [goal('G1', 'P', { status: 'achieved' }), goal('G2', 'P', { status: 'achieved_by_parent' })],
      tasks: [
        task('G1t', 'G1', { status: 'complete_by_parent' }),
        task('T', 'G2', { status: 'complete_by_parent' }),
      ],
    });
    assert.deepEqual(statusesOf(unachieve(tree, P('P'))), {
      P: 'unachieved',
      G2: 'unachieved',
      T: 'incomplete',
    });
  });

  test('親の達成で達成した目標は、単独では取り消せない', () => {
    const tree = new ItemTree({
      purposes: [purpose('P', { status: 'achieved' })],
      goals: [goal('G', 'P', { status: 'achieved_by_parent' })],
    });
    assert.equal(canUnachieve(tree, tree.goals.get('G')!), false);
    notAllowed(() => unachieve(tree, G('G')));
  });
});

describe('タスクの完了（6.3.5）', () => {
  const tree = new ItemTree({
    purposes: [purpose('P')],
    goals: [goal('X', 'P')],
    tasks: [task('T', 'X'), task('U', 'X', { status: 'complete' })],
  });

  test('AC-036, AC-037: 完了と未完了を切り替えられ、親や兄弟には波及しない', () => {
    assert.deepEqual(statusesOf(setTaskDone(tree, 'T', true)), { T: 'complete' });
    assert.deepEqual(statusesOf(setTaskDone(tree, 'U', false)), { U: 'incomplete' });
  });

  test('すでにその状態なら何も書き込まない', () => {
    assert.equal(setTaskDone(tree, 'T', false).writes.length, 0);
    assert.equal(setTaskDone(tree, 'U', true).writes.length, 0);
  });
});

describe('済みの親の配下は読み取り専用（6.3.6、AC-043）', () => {
  const tree = new ItemTree({
    purposes: [purpose('P')],
    goals: [goal('X', 'P', { status: 'achieved' })],
    tasks: [task('T', 'X', { status: 'complete_by_parent' })],
  });
  const x = tree.goals.get('X')!;
  const t = tree.tasks.get('T')!;

  test('配下のタスクは完了切り替え・編集・削除ができない', () => {
    assert.equal(canModify(tree, t), false);
    assert.equal(canToggleTask(tree, t), false);
    notAllowed(() => setTaskDone(tree, 'T', false));
    notAllowed(() => remove(tree, T('T')));
    notAllowed(() => update(tree, { ...t, name: 'changed' }));
  });

  test('済みの目標にはタスクを追加できない', () => {
    notAllowed(() => create(tree, task('new', 'X')));
  });

  test('済みの項目そのもの（親は未済み）は編集できる（REQ-001 12章 #6）', () => {
    assert.equal(canModify(tree, x), true);
    assert.deepEqual(refsOf(update(tree, { ...x, name: '新しい名前' })), ['goal:X']);
  });
});

describe('作成・編集・親の付け替え（6.3.1）', () => {
  const tree = new ItemTree({
    purposes: [
      purpose('A', { createdOrder: 1 }),
      purpose('B', { createdOrder: 2 }),
      purpose('done', { status: 'achieved', createdOrder: 3 }),
    ],
    goals: [
      goal('X', 'A', { createdOrder: 1 }),
      goal('Y', 'B', { createdOrder: 2 }),
      goal('doneGoal', 'A', { status: 'achieved', createdOrder: 3 }),
      goal('underDone', 'done', { status: 'achieved_by_parent' }),
    ],
    tasks: [task('T', 'X')],
  });

  test('AC-021, AC-028: 未済みの親の下に作成できる', () => {
    assert.deepEqual(refsOf(create(tree, goal('new', 'A'))), ['goal:new']);
    assert.deepEqual(refsOf(create(tree, task('new', 'X'))), ['task:new']);
  });

  test('済みの親や、存在しない親の下には作成できない', () => {
    notAllowed(() => create(tree, goal('new', 'done')));
    notAllowed(() => create(tree, goal('new', 'missing')));
    notAllowed(() => create(tree, task('new', 'doneGoal')));
  });

  test('AC-026, AC-034: 未済みの親へ付け替えられる', () => {
    assert.deepEqual(refsOf(update(tree, { ...tree.goals.get('X')!, purposeId: 'B' })), ['goal:X']);
    assert.deepEqual(refsOf(update(tree, { ...tree.tasks.get('T')!, goalId: 'Y' })), ['task:T']);
  });

  test('済みの親へは付け替えられない', () => {
    notAllowed(() => update(tree, { ...tree.goals.get('X')!, purposeId: 'done' }));
    notAllowed(() => update(tree, { ...tree.tasks.get('T')!, goalId: 'doneGoal' }));
  });

  test('編集では状態を変えられない', () => {
    notAllowed(() => update(tree, { ...tree.tasks.get('T')!, status: 'complete' }));
  });

  test('変更がなければ何も書き込まない', () => {
    assert.equal(update(tree, tree.tasks.get('T')!).writes.length, 0);
  });
});

describe('newlyDone', () => {
  test('未済みから済みになった項目だけを返す', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T1', 'X', { status: 'complete' }), task('T2', 'X')],
    });
    assert.deepEqual(newlyDone(achieve(tree, G('X')).mutation).map(refKey), ['goal:X', 'task:T2']);
  });
});

describe('達成の提案（6.4）', () => {
  test('AC-045: 最後の未完了タスクを完了にすると、目標の達成を提案する', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T', 'X'), task('U', 'X', { status: 'complete' })],
    });
    const after = tree.apply(setTaskDone(tree, 'T', true));
    assert.equal(suggestGoalAfterTaskCompleted(after, 'T')?.id, 'X');
  });

  test('未完了のタスクが残っていれば提案しない', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T', 'X'), task('U', 'X')],
    });
    const after = tree.apply(setTaskDone(tree, 'T', true));
    assert.equal(suggestGoalAfterTaskCompleted(after, 'T'), undefined);
  });

  test('未完了に戻したときは提案しない', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T', 'X', { status: 'complete' })],
    });
    const after = tree.apply(setTaskDone(tree, 'T', false));
    assert.equal(suggestGoalAfterTaskCompleted(after, 'T'), undefined);
  });

  test('AC-047: 最後の未達成の目標を達成にすると、目的の達成を提案する', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P'), goal('Y', 'P', { status: 'achieved' })],
    });
    const after = tree.apply(achieve(tree, G('X')).mutation);
    assert.equal(suggestPurposeAfterGoalAchieved(after, 'X')?.id, 'P');
  });

  test('未達成の目標が残っていれば提案しない', () => {
    const tree = new ItemTree({ purposes: [purpose('P')], goals: [goal('X', 'P'), goal('Y', 'P')] });
    const after = tree.apply(achieve(tree, G('X')).mutation);
    assert.equal(suggestPurposeAfterGoalAchieved(after, 'X'), undefined);
  });

  test('AC-050: タスクの完了 → 目標の達成 → 目的の達成の提案と続く', () => {
    const tree = new ItemTree({ purposes: [purpose('P')], goals: [goal('X', 'P')], tasks: [task('T', 'X')] });
    const afterTask = tree.apply(setTaskDone(tree, 'T', true));
    assert.equal(suggestGoalAfterTaskCompleted(afterTask, 'T')?.id, 'X');
    const plan = achieve(afterTask, G('X'));
    assert.deepEqual(plan.counts, { goals: 0, tasks: 0 });
    const afterGoal = afterTask.apply(plan.mutation);
    assert.equal(afterGoal.goals.get('X')?.status, 'achieved');
    assert.equal(suggestPurposeAfterGoalAchieved(afterGoal, 'X')?.id, 'P');
  });
});
