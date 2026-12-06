import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { calendarDateIn, isCalendarDate } from './domain/calendarDate.ts';
import {
  type Goal,
  type Item,
  type ItemKind,
  type ItemRef,
  type Purpose,
  type Task,
} from './domain/items.ts';
import type { Mutation } from './domain/mutation.ts';
import {
  achieve,
  create,
  OperationNotAllowed,
  remove,
  setTaskDone,
  suggestGoalAfterTaskCompleted,
  suggestPurposeAfterGoalAchieved,
  unachieve,
  update,
} from './domain/operations.ts';
import { isOverdue } from './domain/ordering.ts';
import type { ItemTree } from './domain/tree.ts';
import { InvalidInput, longTextMaxLength, nameMaxLength, optionalText, requiredText } from './domain/validation.ts';
import { buildAllView, buildTodayView } from './domain/views.ts';

/** ツールが使うデータの読み書き。テストでは差し替える。 */
export interface ItemStore {
  loadTree(): Promise<ItemTree>;
  newId(kind: ItemKind): string;
  commit(mutation: Mutation): Promise<void>;
}

export interface ToolDeps {
  store: () => Promise<ItemStore>;
  /** 「今日」（利用者のタイムゾーンでの日付）。 */
  today: () => string;
}

export const todayIn = (timeZone: string) => () => calendarDateIn(new Date(), timeZone);

// ---- 入力の型 ----

const date = z
  .string()
  .refine(isCalendarDate, 'must be a valid date in YYYY-MM-DD')
  .describe('YYYY-MM-DD');
const id = z.string().min(1).max(200);
const kindSchema = z.enum(['purpose', 'goal', 'task']);

// ---- 出力の形 ----

const purposeView = (p: Purpose) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  status: p.status,
});

const goalView = (g: Goal) => ({
  id: g.id,
  purposeId: g.purposeId,
  name: g.name,
  description: g.description,
  dueDate: g.dueDate,
  achievementCriteria: g.achievementCriteria,
  status: g.status,
});

const taskView = (t: Task, today: string) => ({
  id: t.id,
  goalId: t.goalId,
  name: t.name,
  scheduledDate: t.scheduledDate,
  important: t.important,
  urgent: t.urgent,
  status: t.status,
  overdue: isOverdue(t, today),
});

const itemView = (item: Item, today: string) =>
  item.kind === 'purpose'
    ? { kind: item.kind, ...purposeView(item) }
    : item.kind === 'goal'
      ? { kind: item.kind, ...goalView(item) }
      : { kind: item.kind, ...taskView(item, today) };

const statusHelp =
  'Statuses: purpose unachieved/achieved; goal unachieved/achieved/achieved_by_parent; ' +
  'task incomplete/complete/complete_by_parent. "*_by_parent" means it was closed because its parent was achieved.';

// ---- サーバー ----

/** MCP サーバーを作る。リクエストごとに作る（ステートレス、DES-002 3章）。 */
export function createServer(deps: ToolDeps): McpServer {
  const server = new McpServer(
    { name: 'goal-to-do', version: '0.1.0' },
    {
      instructions:
        'Goal to Do is the user\'s personal task manager with a 3-level tree: purpose (why) → goal ' +
        '(what, by when, how much) → task (daily action). Every goal belongs to a purpose and every ' +
        'task to a goal, so find or create the parent first (use list_items). Dates are YYYY-MM-DD in ' +
        'the user\'s time zone. Before achieve or delete_item, tell the user which descendants will ' +
        'change and get their confirmation.',
    },
  );

  /** ツールの本体を包む。ルール違反や入力の誤りは、理由を Claude に返す。 */
  const run =
    <A>(name: string, body: (args: A) => Promise<unknown>) =>
    async (args: A) => {
      try {
        const result = await body(args);
        console.log(JSON.stringify({ tool: name, ok: true }));
        return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
      } catch (e) {
        const known = e instanceof OperationNotAllowed || e instanceof InvalidInput;
        console.log(JSON.stringify({ tool: name, ok: false, error: known ? e.name : String(e) }));
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: known ? `${e.name}: ${e.message}` : 'Failed to access Goal to Do. Try again later.',
            },
          ],
        };
      }
    };

  /** 書き込み、反映後のツリーを返す。 */
  const commit = async (store: ItemStore, tree: ItemTree, mutation: Mutation) => {
    await store.commit(mutation);
    return tree.apply(mutation);
  };

  server.registerTool(
    'get_today',
    {
      title: '今日のタスク',
      description:
        'List what the user should do today: incomplete tasks scheduled for today or earlier (overdue), ' +
        'grouped by purpose and goal, in the app\'s priority order (overdue, important & urgent, ' +
        'important, urgent, others).',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    run('get_today', async () => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const today = deps.today();
      return {
        today,
        sections: buildTodayView(tree, today).map((s) => ({
          purpose: { id: s.purpose.id, name: s.purpose.name },
          goals: s.goals.map((g) => ({
            goal: { id: g.goal.id, name: g.goal.name, dueDate: g.goal.dueDate },
            tasks: g.tasks.map((t) => taskView(t, today)),
          })),
        })),
      };
    }),
  );

  server.registerTool(
    'list_items',
    {
      title: 'すべての項目',
      description:
        'List all purposes, goals and tasks as a tree, with ids. Goals include completed/total task ' +
        `counts. ${statusHelp}`,
      inputSchema: z.object({
        includeDone: z
          .boolean()
          .optional()
          .describe('Include achieved/completed items. Default false.'),
      }),
      annotations: { readOnlyHint: true },
    },
    run('list_items', async ({ includeDone }: { includeDone?: boolean | undefined }) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const today = deps.today();
      return {
        today,
        purposes: buildAllView(tree, today, includeDone ?? false).map((p) => ({
          ...purposeView(p.purpose),
          goals: p.goals.map((g) => ({
            ...goalView(g.goal),
            completedTaskCount: g.completedTaskCount,
            totalTaskCount: g.totalTaskCount,
            tasks: g.tasks.map((t) => taskView(t, today)),
          })),
        })),
      };
    }),
  );

  server.registerTool(
    'create_purpose',
    {
      title: '目的を作る',
      description: 'Create a purpose: the reason behind goals.',
      inputSchema: z.object({
        name: z.string().describe(`Required, up to ${nameMaxLength} characters`),
        description: z.string().nullish().describe(`Optional, up to ${longTextMaxLength} characters`),
      }),
    },
    run('create_purpose', async (args: { name: string; description?: string | null | undefined }) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const purpose: Purpose = {
        kind: 'purpose',
        id: store.newId('purpose'),
        name: requiredText('name', args.name, nameMaxLength),
        description: optionalText('description', args.description, longTextMaxLength),
        status: 'unachieved',
        createdAt: null,
      };
      await commit(store, tree, create(tree, purpose));
      return { created: itemView(purpose, deps.today()) };
    }),
  );

  server.registerTool(
    'create_goal',
    {
      title: '目標を作る',
      description:
        'Create a goal under an unachieved purpose. A goal states what (name), by when (dueDate) and ' +
        'how much (achievementCriteria).',
      inputSchema: z.object({
        purposeId: id,
        name: z.string().describe(`Required, up to ${nameMaxLength} characters`),
        dueDate: date,
        achievementCriteria: z.string().describe(`Required, up to ${longTextMaxLength} characters`),
        description: z.string().nullish().describe(`Optional, up to ${longTextMaxLength} characters`),
      }),
    },
    run(
      'create_goal',
      async (args: {
        purposeId: string;
        name: string;
        dueDate: string;
        achievementCriteria: string;
        description?: string | null | undefined;
      }) => {
        const store = await deps.store();
        const tree = await store.loadTree();
        const goal: Goal = {
          kind: 'goal',
          id: store.newId('goal'),
          purposeId: args.purposeId,
          name: requiredText('name', args.name, nameMaxLength),
          description: optionalText('description', args.description, longTextMaxLength),
          dueDate: args.dueDate,
          achievementCriteria: requiredText(
            'achievementCriteria',
            args.achievementCriteria,
            longTextMaxLength,
          ),
          status: 'unachieved',
          createdAt: null,
        };
        await commit(store, tree, create(tree, goal));
        return { created: itemView(goal, deps.today()) };
      },
    ),
  );

  server.registerTool(
    'create_task',
    {
      title: 'タスクを作る',
      description:
        'Create a task under an unachieved goal. Set scheduledDate to make it appear in today\'s list ' +
        'on that date.',
      inputSchema: z.object({
        goalId: id,
        name: z.string().describe(`Required, up to ${nameMaxLength} characters`),
        scheduledDate: date.nullish(),
        important: z.boolean().optional().describe('Default false'),
        urgent: z.boolean().optional().describe('Default false'),
      }),
    },
    run(
      'create_task',
      async (args: {
        goalId: string;
        name: string;
        scheduledDate?: string | null | undefined;
        important?: boolean | undefined;
        urgent?: boolean | undefined;
      }) => {
        const store = await deps.store();
        const tree = await store.loadTree();
        const task: Task = {
          kind: 'task',
          id: store.newId('task'),
          goalId: args.goalId,
          name: requiredText('name', args.name, nameMaxLength),
          scheduledDate: args.scheduledDate ?? null,
          important: args.important ?? false,
          urgent: args.urgent ?? false,
          status: 'incomplete',
          createdAt: null,
        };
        await commit(store, tree, create(tree, task));
        return { created: itemView(task, deps.today()) };
      },
    ),
  );

  server.registerTool(
    'update_item',
    {
      title: '項目を編集する',
      description:
        'Edit a purpose, goal or task, including moving it to another unachieved parent (parentId). ' +
        'Only the given fields change. Use set_task_done / achieve / unachieve to change status. ' +
        'Fields that do not apply to the kind are rejected.',
      inputSchema: z.object({
        kind: kindSchema,
        id,
        name: z.string().optional(),
        description: z.string().nullish().describe('purpose/goal only. null clears it'),
        parentId: id.optional().describe('goal: new purposeId; task: new goalId'),
        dueDate: date.optional().describe('goal only'),
        achievementCriteria: z.string().optional().describe('goal only'),
        scheduledDate: date.nullish().describe('task only. null clears it'),
        important: z.boolean().optional().describe('task only'),
        urgent: z.boolean().optional().describe('task only'),
      }),
    },
    run('update_item', async (args: UpdateArgs) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const before = tree.find(args);
      if (before === undefined) throw new OperationNotAllowed(`${args.kind}:${args.id} not found`);
      const after = applyEdits(before, args);
      const mutation = update(tree, after);
      await commit(store, tree, mutation);
      return { changed: mutation.writes.length > 0, item: itemView(after, deps.today()) };
    }),
  );

  server.registerTool(
    'set_task_done',
    {
      title: 'タスクを完了・未完了にする',
      description:
        'Mark a task complete (done: true) or incomplete (done: false). If all tasks of its goal become ' +
        'complete, the result suggests achieving the goal; ask the user before calling achieve.',
      inputSchema: z.object({ taskId: id, done: z.boolean() }),
      annotations: { idempotentHint: true },
    },
    run('set_task_done', async ({ taskId, done }: { taskId: string; done: boolean }) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const after = await commit(store, tree, setTaskDone(tree, taskId, done));
      const task = after.tasks.get(taskId);
      const goal = suggestGoalAfterTaskCompleted(after, taskId);
      return {
        task: task && taskView(task, deps.today()),
        suggestion: goal && {
          message: 'All tasks of this goal are complete. Suggest achieving the goal.',
          goal: { id: goal.id, name: goal.name },
        },
      };
    }),
  );

  server.registerTool(
    'achieve',
    {
      title: '達成にする',
      description:
        'Achieve an unachieved purpose or goal. Its unfinished descendants are closed too ' +
        '(achieved_by_parent / complete_by_parent). Confirm with the user first, naming what will change.',
      inputSchema: z.object({ kind: z.enum(['purpose', 'goal']), id }),
    },
    run('achieve', async (ref: ItemRef) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const plan = achieve(tree, ref);
      const after = await commit(store, tree, plan.mutation);
      const purpose = ref.kind === 'goal' ? suggestPurposeAfterGoalAchieved(after, ref.id) : undefined;
      return {
        achieved: ref,
        alsoClosed: plan.counts,
        suggestion: purpose && {
          message: 'All goals of this purpose are done. Suggest achieving the purpose.',
          purpose: { id: purpose.id, name: purpose.name },
        },
      };
    }),
  );

  server.registerTool(
    'unachieve',
    {
      title: '達成を取り消す',
      description:
        'Undo the achievement of a purpose or goal the user achieved directly (status "achieved"). ' +
        'Descendants closed by that achievement are reopened; ones finished on their own stay done.',
      inputSchema: z.object({ kind: z.enum(['purpose', 'goal']), id }),
    },
    run('unachieve', async (ref: ItemRef) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const mutation = unachieve(tree, ref);
      await commit(store, tree, mutation);
      return { unachieved: ref, reopenedCount: mutation.writes.length - 1 };
    }),
  );

  server.registerTool(
    'delete_item',
    {
      title: '削除する',
      description:
        'Permanently delete a purpose, goal or task together with all its descendants. This cannot be ' +
        'undone. Always confirm with the user first, naming the item and how many goals/tasks go with it.',
      inputSchema: z.object({ kind: kindSchema, id }),
      annotations: { destructiveHint: true },
    },
    run('delete_item', async (ref: ItemRef) => {
      const store = await deps.store();
      const tree = await store.loadTree();
      const plan = remove(tree, ref);
      await commit(store, tree, plan.mutation);
      return { deleted: ref, alsoDeleted: plan.counts };
    }),
  );

  return server;
}

// ---- 編集 ----

interface UpdateArgs {
  kind: ItemKind;
  id: string;
  name?: string | undefined;
  description?: string | null | undefined;
  parentId?: string | undefined;
  dueDate?: string | undefined;
  achievementCriteria?: string | undefined;
  scheduledDate?: string | null | undefined;
  important?: boolean | undefined;
  urgent?: boolean | undefined;
}

/** 編集を反映した項目。種類に合わないフィールドは拒否する。 */
export function applyEdits(item: Item, args: UpdateArgs): Item {
  const allowed: Record<ItemKind, string[]> = {
    purpose: ['name', 'description'],
    goal: ['name', 'description', 'parentId', 'dueDate', 'achievementCriteria'],
    task: ['name', 'parentId', 'scheduledDate', 'important', 'urgent'],
  };
  const given = Object.entries(args)
    .filter(([k, v]) => k !== 'kind' && k !== 'id' && v !== undefined)
    .map(([k]) => k);
  const invalid = given.filter((k) => !allowed[item.kind].includes(k));
  if (invalid.length > 0) {
    throw new InvalidInput(`${invalid.join(', ')} cannot be set on a ${item.kind}`);
  }
  const name = args.name === undefined ? item.name : requiredText('name', args.name, nameMaxLength);
  switch (item.kind) {
    case 'purpose':
      return {
        ...item,
        name,
        description:
          args.description === undefined
            ? item.description
            : optionalText('description', args.description, longTextMaxLength),
      };
    case 'goal':
      return {
        ...item,
        name,
        description:
          args.description === undefined
            ? item.description
            : optionalText('description', args.description, longTextMaxLength),
        purposeId: args.parentId ?? item.purposeId,
        dueDate: args.dueDate ?? item.dueDate,
        achievementCriteria:
          args.achievementCriteria === undefined
            ? item.achievementCriteria
            : requiredText('achievementCriteria', args.achievementCriteria, longTextMaxLength),
      };
    case 'task':
      return {
        ...item,
        name,
        goalId: args.parentId ?? item.goalId,
        scheduledDate: args.scheduledDate === undefined ? item.scheduledDate : args.scheduledDate,
        important: args.important ?? item.important,
        urgent: args.urgent ?? item.urgent,
      };
  }
}
