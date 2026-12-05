import type { CalendarDate } from './calendarDate.ts';
import { isDone, type Item, type Task } from './items.ts';

/** 並び順（REQ-001 7.3）。lib/domain/ordering.dart の移植。 */

/** 期限切れ: 予定日が今日より前で、未完了のタスク（REQ-001 5章）。 */
export function isOverdue(task: Task, today: CalendarDate): boolean {
  return !isDone(task) && task.scheduledDate !== null && task.scheduledDate < today;
}

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 作成日時の古い順。同期待ち（`null`）は最も新しいものとして扱う（DES-001 3.4）。
 * 同じなら ID で決め、並び順が揺れないようにする。
 */
export function compareByCreatedAt(a: Item, b: Item): number {
  let result: number;
  if (a.createdAt === null && b.createdAt === null) result = 0;
  else if (a.createdAt === null) result = 1;
  else if (b.createdAt === null) result = -1;
  else result = a.createdAt.getTime() - b.createdAt.getTime();
  return result !== 0 ? Math.sign(result) : compareStrings(a.id, b.id);
}

export function sortByCreatedAt<T extends Item>(items: Iterable<T>): T[] {
  return [...items].sort(compareByCreatedAt);
}

/** 重要・緊急による区分。小さいほど先に並ぶ。 */
function priorityClass(task: Task): number {
  if (task.important && task.urgent) return 0;
  if (task.important) return 1;
  if (task.urgent) return 2;
  return 3;
}

/**
 * 目標ごとのタスク一覧の中での並び順。
 *
 * 1. 未完了が先、済みが後
 * 2. 期限切れが先
 * 3. 重要かつ緊急 → 重要のみ → 緊急のみ → どちらでもない
 * 4. 予定日の古い順（予定日のないものは後）
 * 5. 作成日時の古い順
 */
export function compareTasks(a: Task, b: Task, today: CalendarDate): number {
  const byBool = (x: boolean, y: boolean) => (x === y ? 0 : x ? -1 : 1);

  let result = byBool(!isDone(a), !isDone(b));
  if (result !== 0) return result;

  result = byBool(isOverdue(a, today), isOverdue(b, today));
  if (result !== 0) return result;

  result = priorityClass(a) - priorityClass(b);
  if (result !== 0) return result;

  if (a.scheduledDate === null && b.scheduledDate === null) result = 0;
  else if (a.scheduledDate === null) result = 1;
  else if (b.scheduledDate === null) result = -1;
  else result = compareStrings(a.scheduledDate, b.scheduledDate);
  if (result !== 0) return result;

  return compareByCreatedAt(a, b);
}

export function sortTasks(tasks: Iterable<Task>, today: CalendarDate): Task[] {
  return [...tasks].sort((a, b) => compareTasks(a, b, today));
}
