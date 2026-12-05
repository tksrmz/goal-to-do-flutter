import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { calendarDateIn, isCalendarDate } from '../../src/domain/calendarDate.ts';
import type { Item } from '../../src/domain/items.ts';
import { isOverdue, sortByCreatedAt, sortTasks } from '../../src/domain/ordering.ts';
import { ItemTree } from '../../src/domain/tree.ts';
import { type AllPurposeNode, buildAllView, buildTodayView, type TodaySection } from '../../src/domain/views.ts';
import { goal, purpose, task } from '../fixtures.ts';

/** test/domain/ordering_test.dart・views_test.dart・calendar_date_test.dart と同じケース。 */

const today = '2026-11-06';
const ids = (items: Iterable<Item>) => [...items].map((i) => i.id);

describe('CalendarDate', () => {
  test('形式が正しくない・存在しない日付を拒否する', () => {
    assert.equal(isCalendarDate('2026-11-06'), true);
    for (const value of ['2026/11/06', '2026-1-6', '', '2026-02-30']) {
      assert.equal(isCalendarDate(value), false, value);
    }
  });

  test('AC-014: 指定したタイムゾーンで今日を決める', () => {
    // UTC 23:30 は日本時間では翌日 08:30
    const instant = new Date(Date.UTC(2026, 10, 5, 23, 30));
    assert.equal(calendarDateIn(instant, 'Asia/Tokyo'), '2026-11-06');
    assert.equal(calendarDateIn(instant, 'UTC'), '2026-11-05');
  });
});

describe('isOverdue', () => {
  test('予定日が今日より前の未完了タスクだけが期限切れ', () => {
    assert.equal(isOverdue(task('a', 'g', { scheduledDate: '2026-11-05' }), today), true);
    assert.equal(isOverdue(task('b', 'g', { scheduledDate: today }), today), false);
    assert.equal(isOverdue(task('c', 'g'), today), false);
    assert.equal(
      isOverdue(task('d', 'g', { scheduledDate: '2026-11-05', status: 'complete' }), today),
      false,
    );
  });
});

describe('sortTasks', () => {
  test('AC-055: 期限切れ → 重要かつ緊急 → 重要のみ → 緊急のみ → どちらでもない', () => {
    const tasks = [
      task('T1', 'g', { scheduledDate: today }),
      task('T2', 'g', { scheduledDate: today, urgent: true }),
      task('T3', 'g', { scheduledDate: today, important: true }),
      task('T4', 'g', { scheduledDate: today, important: true, urgent: true }),
      task('T5', 'g', { scheduledDate: '2026-11-04' }),
      task('T6', 'g', { scheduledDate: '2026-11-05', important: true, urgent: true }),
    ];
    assert.deepEqual(ids(sortTasks(tasks, today)), ['T6', 'T5', 'T4', 'T3', 'T2', 'T1']);
  });

  test('AC-056: 同じ区分では予定日の古い順（予定日なしは後）、次に作成日時の古い順', () => {
    const tasks = [
      task('U1', 'g', { important: true, scheduledDate: '2026-11-20', createdOrder: 1 }),
      task('U2', 'g', { important: true, createdOrder: 2 }),
      task('U3', 'g', { important: true, scheduledDate: '2026-11-10', createdOrder: 3 }),
      task('U4', 'g', { important: true, scheduledDate: '2026-11-10', createdOrder: 4 }),
    ];
    assert.deepEqual(ids(sortTasks(tasks, today)), ['U3', 'U4', 'U1', 'U2']);
  });

  test('期限切れ同士は、区分・予定日・作成日時の順', () => {
    const tasks = [
      task('a', 'g', { scheduledDate: '2026-11-01' }),
      task('b', 'g', { scheduledDate: '2026-11-03', important: true }),
      task('c', 'g', { scheduledDate: '2026-11-02', important: true }),
    ];
    assert.deepEqual(ids(sortTasks(tasks, today)), ['c', 'b', 'a']);
  });

  test('AC-057: 済みのタスクは末尾にまとめ、その中も同じ順で並ぶ', () => {
    const tasks = [
      task('done1', 'g', { status: 'complete' }),
      task('done2', 'g', { status: 'complete_by_parent', important: true }),
      task('open1', 'g'),
      task('open2', 'g', { urgent: true }),
    ];
    assert.deepEqual(ids(sortTasks(tasks, today)), ['open2', 'open1', 'done2', 'done1']);
  });

  test('同期待ち（作成日時が null）は最も新しいものとして扱う', () => {
    const tasks = [
      task('pending', 'g', { pending: true }),
      task('new', 'g', { createdOrder: 2 }),
      task('old', 'g', { createdOrder: 1 }),
    ];
    assert.deepEqual(ids(sortTasks(tasks, today)), ['old', 'new', 'pending']);
  });

  test('AC-058: 目的・目標は作成日時の古い順。同期待ちは末尾', () => {
    const purposes = [
      purpose('C', { pending: true }),
      purpose('B', { createdOrder: 2 }),
      purpose('A', { createdOrder: 1 }),
    ];
    assert.deepEqual(ids(sortByCreatedAt(purposes)), ['A', 'B', 'C']);
  });
});

describe('buildTodayView（7.1）', () => {
  const taskIds = (sections: TodaySection[]) =>
    sections.flatMap((s) => s.goals.flatMap((g) => g.tasks.map((t) => t.id)));

  test('AC-007, AC-008, AC-009: 予定日が今日以前の未完了タスクだけを出す', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [
        task('today', 'X', { scheduledDate: today }),
        task('overdue', 'X', { scheduledDate: '2026-11-01' }),
        task('tomorrow', 'X', { scheduledDate: '2026-11-07' }),
        task('noDate', 'X'),
        task('doneToday', 'X', { scheduledDate: today, status: 'complete' }),
      ],
    });
    assert.deepEqual(taskIds(buildTodayView(tree, today)), ['overdue', 'today']);
  });

  test('AC-010: 目的・目標のまとまりで出し、表示対象のない目的・目標は出さない', () => {
    const tree = new ItemTree({
      purposes: [purpose('A', { createdOrder: 1 }), purpose('B', { createdOrder: 2 })],
      goals: [goal('X', 'A'), goal('W', 'A'), goal('Y', 'B')],
      tasks: [task('T', 'X', { scheduledDate: today }), task('later', 'Y', { scheduledDate: '2026-12-01' })],
    });
    const view = buildTodayView(tree, today);
    assert.equal(view.length, 1);
    assert.equal(view[0]?.purpose.id, 'A');
    assert.deepEqual(view[0]?.goals.map((g) => g.goal.id), ['X']);
    assert.deepEqual(taskIds(view), ['T']);
  });

  test('AC-011: 表示対象がなければ空', () => {
    assert.deepEqual(buildTodayView(new ItemTree(), today), []);
  });

  test('AC-015: 日付が変わると、新しい日付で判定する', () => {
    const tree = new ItemTree({
      purposes: [purpose('P')],
      goals: [goal('X', 'P')],
      tasks: [task('T', 'X', { scheduledDate: '2026-11-06' }), task('U', 'X', { scheduledDate: '2026-11-07' })],
    });
    assert.deepEqual(taskIds(buildTodayView(tree, '2026-11-06')), ['T']);
    assert.deepEqual(taskIds(buildTodayView(tree, '2026-11-07')), ['T', 'U']);
  });
});

describe('buildAllView（7.2）', () => {
  const tree = new ItemTree({
    purposes: [purpose('A', { createdOrder: 1 }), purpose('done', { status: 'achieved', createdOrder: 2 })],
    goals: [
      goal('X', 'A', { createdOrder: 1 }),
      goal('doneGoal', 'A', { status: 'achieved', createdOrder: 2 }),
      goal('underDone', 'done', { status: 'achieved_by_parent' }),
    ],
    tasks: [
      task('t1', 'X'),
      task('t2', 'X', { status: 'complete' }),
      task('t3', 'X', { status: 'complete_by_parent' }),
      task('t4', 'X'),
      task('t5', 'X'),
    ],
  });
  const visibleIds = (nodes: AllPurposeNode[]) =>
    nodes.flatMap((p) => [p.purpose.id, ...p.goals.flatMap((g) => [g.goal.id, ...g.tasks.map((t) => t.id)])]);

  test('AC-053: 済みを含めないなら済みの項目を出さない', () => {
    assert.deepEqual(visibleIds(buildAllView(tree, today, false)), ['A', 'X', 't1', 't4', 't5']);
  });

  test('AC-054: 済みを含めるなら済みの項目も出す', () => {
    assert.deepEqual(visibleIds(buildAllView(tree, today, true)), [
      'A', 'X', 't1', 't4', 't5', 't2', 't3', 'doneGoal', 'done', 'underDone',
    ]);
  });

  test('AC-052: 目標の進捗は「親の達成で完了」を含めた完了数 / 全タスク数', () => {
    const x = buildAllView(tree, today, false)[0]?.goals[0];
    assert.deepEqual([x?.completedTaskCount, x?.totalTaskCount], [2, 5]);
  });
});
