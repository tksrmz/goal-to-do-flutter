import { type FieldValue, serverTimestamp, Timestamp } from 'firebase/firestore/lite';

import { isCalendarDate } from '../domain/calendarDate.ts';
import type { Goal, Item, ItemKind, Purpose, Task } from '../domain/items.ts';

/**
 * Firestore のドキュメントとモデルの変換（DES-001 3.3）。lib/data/firestore_codec.dart の移植。
 *
 * - ID はドキュメント ID だけで持ち、フィールドには入れない
 * - 値のない任意項目は、フィールドを省かず `null` を入れる
 * - `createdAt` は作成時に `serverTimestamp()` を入れ、更新では送らない
 */

export const collectionName = (kind: ItemKind): string =>
  ({ purpose: 'purposes', goal: 'goals', task: 'tasks' })[kind];

type Data = Record<string, unknown>;

export class MalformedDocument extends Error {
  override name = 'MalformedDocument';
}

// ---- 読み取り ----

export function itemFromFirestore(kind: ItemKind, id: string, data: Data): Item {
  switch (kind) {
    case 'purpose':
      return {
        kind,
        id,
        name: str(data, 'name'),
        description: optStr(data, 'description'),
        status: oneOf(data, 'status', ['unachieved', 'achieved'] as const),
        createdAt: createdAt(data),
      } satisfies Purpose;
    case 'goal':
      return {
        kind,
        id,
        purposeId: str(data, 'purposeId'),
        name: str(data, 'name'),
        description: optStr(data, 'description'),
        dueDate: date(data, 'dueDate'),
        achievementCriteria: str(data, 'achievementCriteria'),
        status: oneOf(data, 'status', ['unachieved', 'achieved', 'achieved_by_parent'] as const),
        createdAt: createdAt(data),
      } satisfies Goal;
    case 'task': {
      const scheduled = optStr(data, 'scheduledDate');
      if (scheduled !== null && !isCalendarDate(scheduled)) {
        throw new MalformedDocument('"scheduledDate" must be YYYY-MM-DD');
      }
      return {
        kind,
        id,
        goalId: str(data, 'goalId'),
        name: str(data, 'name'),
        scheduledDate: scheduled,
        important: bool(data, 'important'),
        urgent: bool(data, 'urgent'),
        status: oneOf(data, 'status', ['incomplete', 'complete', 'complete_by_parent'] as const),
        createdAt: createdAt(data),
      } satisfies Task;
    }
  }
}

function str(data: Data, field: string): string {
  const value = data[field];
  if (typeof value !== 'string') throw new MalformedDocument(`"${field}" must be a string`);
  return value;
}

function optStr(data: Data, field: string): string | null {
  const value = data[field];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new MalformedDocument(`"${field}" must be a string or null`);
  return value;
}

function bool(data: Data, field: string): boolean {
  const value = data[field];
  if (typeof value !== 'boolean') throw new MalformedDocument(`"${field}" must be a bool`);
  return value;
}

function date(data: Data, field: string): string {
  const value = str(data, field);
  if (!isCalendarDate(value)) throw new MalformedDocument(`"${field}" must be YYYY-MM-DD`);
  return value;
}

function oneOf<const T extends readonly string[]>(data: Data, field: string, values: T): T[number] {
  const value = data[field];
  if (typeof value !== 'string' || !values.includes(value)) {
    throw new MalformedDocument(`Unknown "${field}"`);
  }
  return value as T[number];
}

function createdAt(data: Data): Date | null {
  const value = data['createdAt'];
  if (value === null || value === undefined) return null;
  if (!(value instanceof Timestamp)) throw new MalformedDocument('"createdAt" must be a timestamp');
  return value.toDate();
}

// ---- 書き込み ----

/** 作成時に書き込む全フィールド。`createdAt` はサーバー時刻。 */
export function createData(item: Item): Record<string, unknown | FieldValue> {
  return { ...fields(item), createdAt: serverTimestamp() };
}

/** 更新時に書き込むフィールド。[before] から変わったものだけを返し、`createdAt` は含めない。 */
export function updateData(before: Item, after: Item): Data {
  if (before.kind !== after.kind || before.id !== after.id) {
    throw new Error('before and after must be the same item');
  }
  const old = fields(before);
  return Object.fromEntries(Object.entries(fields(after)).filter(([k, v]) => old[k] !== v));
}

/** `createdAt` 以外のフィールド。 */
function fields(item: Item): Data {
  switch (item.kind) {
    case 'purpose':
      return { name: item.name, description: item.description, status: item.status };
    case 'goal':
      return {
        purposeId: item.purposeId,
        name: item.name,
        description: item.description,
        dueDate: item.dueDate,
        achievementCriteria: item.achievementCriteria,
        status: item.status,
      };
    case 'task':
      return {
        goalId: item.goalId,
        name: item.name,
        scheduledDate: item.scheduledDate,
        important: item.important,
        urgent: item.urgent,
        status: item.status,
      };
  }
}
