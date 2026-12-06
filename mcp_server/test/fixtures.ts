import type { Goal, GoalStatus, Purpose, PurposeStatus, Task, TaskStatus } from '../src/domain/items.ts';

/** テスト用の項目を作る（test/helpers/fixtures.dart の移植）。作成日時は createdOrder の順（分単位）。 */

export const createdAt = (order: number) => new Date(Date.UTC(2026, 0, 1, 0, order));

interface Common {
  name?: string;
  createdOrder?: number;
  pending?: boolean;
}

const created = (o: Common) => (o.pending ? null : createdAt(o.createdOrder ?? 0));

export const purpose = (id: string, o: Common & { status?: PurposeStatus } = {}): Purpose => ({
  kind: 'purpose',
  id,
  name: o.name ?? `purpose ${id}`,
  description: null,
  status: o.status ?? 'unachieved',
  createdAt: created(o),
});

export const goal = (
  id: string,
  purposeId: string,
  o: Common & { status?: GoalStatus } = {},
): Goal => ({
  kind: 'goal',
  id,
  purposeId,
  name: o.name ?? `goal ${id}`,
  description: null,
  dueDate: '2027-03-31',
  achievementCriteria: `criteria ${id}`,
  status: o.status ?? 'unachieved',
  createdAt: created(o),
});

export const task = (
  id: string,
  goalId: string,
  o: Common & {
    status?: TaskStatus;
    scheduledDate?: string;
    important?: boolean;
    urgent?: boolean;
  } = {},
): Task => ({
  kind: 'task',
  id,
  goalId,
  name: o.name ?? `task ${id}`,
  scheduledDate: o.scheduledDate ?? null,
  important: o.important ?? false,
  urgent: o.urgent ?? false,
  status: o.status ?? 'incomplete',
  createdAt: created(o),
});
