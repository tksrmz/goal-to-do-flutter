import type { CalendarDate } from './calendarDate.ts';

/**
 * 目的・目標・タスク（REQ-001 6.2、DES-001 3.3）。lib/domain/items.dart の移植。
 * 状態の値は Firestore に保存する文字列をそのまま使う。
 */

export type ItemKind = 'purpose' | 'goal' | 'task';

export type PurposeStatus = 'unachieved' | 'achieved';
/** `achieved_by_parent` は親の達成で達成。達成の取り消し（6.3.4）でのみ `achieved` と区別する。 */
export type GoalStatus = 'unachieved' | 'achieved' | 'achieved_by_parent';
/** `complete_by_parent` は親の達成で完了。達成の取り消し（6.3.4）でのみ `complete` と区別する。 */
export type TaskStatus = 'incomplete' | 'complete' | 'complete_by_parent';

export interface Purpose {
  readonly kind: 'purpose';
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly status: PurposeStatus;
  /** 作成日時。サーバーに届くまでの間は `null`（DES-001 3.4）。 */
  readonly createdAt: Date | null;
}

export interface Goal {
  readonly kind: 'goal';
  readonly id: string;
  readonly purposeId: string;
  readonly name: string;
  readonly description: string | null;
  readonly dueDate: CalendarDate;
  readonly achievementCriteria: string;
  readonly status: GoalStatus;
  readonly createdAt: Date | null;
}

export interface Task {
  readonly kind: 'task';
  readonly id: string;
  readonly goalId: string;
  readonly name: string;
  readonly scheduledDate: CalendarDate | null;
  readonly important: boolean;
  readonly urgent: boolean;
  readonly status: TaskStatus;
  readonly createdAt: Date | null;
}

export type Item = Purpose | Goal | Task;

/** 項目の参照。種類とドキュメント ID の組。 */
export interface ItemRef {
  readonly kind: ItemKind;
  readonly id: string;
}

export const refOf = (item: Item): ItemRef => ({ kind: item.kind, id: item.id });

export const refKey = (ref: ItemRef): string => `${ref.kind}:${ref.id}`;

/** 親の ID。目的は親を持たないので `null`。 */
export function parentIdOf(item: Item): string | null {
  switch (item.kind) {
    case 'purpose':
      return null;
    case 'goal':
      return item.purposeId;
    case 'task':
      return item.goalId;
  }
}

/** 済み（達成・親の達成で達成・完了・親の達成で完了）か。 */
export function isDone(item: Item): boolean {
  return item.kind === 'task' ? item.status !== 'incomplete' : item.status !== 'unachieved';
}

/** 親の達成で済みになったものか。 */
export function isDoneByParent(item: Item): boolean {
  return item.status === 'achieved_by_parent' || item.status === 'complete_by_parent';
}

/** 状態だけを変えた項目。 */
export function withStatus(item: Item, done: boolean, byParent: boolean): Item {
  switch (item.kind) {
    case 'purpose':
      return { ...item, status: done ? 'achieved' : 'unachieved' };
    case 'goal':
      return {
        ...item,
        status: !done ? 'unachieved' : byParent ? 'achieved_by_parent' : 'achieved',
      };
    case 'task':
      return {
        ...item,
        status: !done ? 'incomplete' : byParent ? 'complete_by_parent' : 'complete',
      };
  }
}
