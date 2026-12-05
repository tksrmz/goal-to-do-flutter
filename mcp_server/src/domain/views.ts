import type { CalendarDate } from './calendarDate.ts';
import { isDone, type Goal, type Item, type Purpose, type Task } from './items.ts';
import { sortTasks } from './ordering.ts';
import type { ItemTree } from './tree.ts';

/** 画面に出す範囲の絞り込みと並べ替え（REQ-001 7.1〜7.3）。lib/domain/views.dart の移植。 */

export interface TodayGoalGroup {
  readonly goal: Goal;
  readonly tasks: readonly Task[];
}

export interface TodaySection {
  readonly purpose: Purpose;
  readonly goals: readonly TodayGoalGroup[];
}

/** 今日の画面に出す範囲: 予定日が今日以前の未完了タスクと、その親の目標・祖先の目的。 */
export function buildTodayView(tree: ItemTree, today: CalendarDate): TodaySection[] {
  const isTarget = (task: Task) =>
    !isDone(task) && task.scheduledDate !== null && task.scheduledDate <= today;
  return tree.sortedPurposes.flatMap((purpose) => {
    const goals = tree.goalsOf(purpose.id).flatMap((goal) => {
      const tasks = sortTasks(tree.tasksOf(goal.id).filter(isTarget), today);
      return tasks.length > 0 ? [{ goal, tasks }] : [];
    });
    return goals.length > 0 ? [{ purpose, goals }] : [];
  });
}

export interface AllGoalNode {
  readonly goal: Goal;
  readonly tasks: readonly Task[];
  /** 完了したタスク数（「親の達成で完了」も含む）。 */
  readonly completedTaskCount: number;
  readonly totalTaskCount: number;
}

export interface AllPurposeNode {
  readonly purpose: Purpose;
  readonly goals: readonly AllGoalNode[];
}

/** すべての画面に出すツリー。[showDone] が false なら済みの項目を出さない。 */
export function buildAllView(
  tree: ItemTree,
  today: CalendarDate,
  showDone: boolean,
): AllPurposeNode[] {
  const isVisible = (item: Item) => showDone || !isDone(item);
  return tree.sortedPurposes.filter(isVisible).map((purpose) => ({
    purpose,
    goals: tree
      .goalsOf(purpose.id)
      .filter(isVisible)
      .map((goal) => {
        const tasks = tree.tasksOf(goal.id);
        return {
          goal,
          tasks: sortTasks(tasks.filter(isVisible), today),
          completedTaskCount: tasks.filter(isDone).length,
          totalTaskCount: tasks.length,
        };
      }),
  }));
}
