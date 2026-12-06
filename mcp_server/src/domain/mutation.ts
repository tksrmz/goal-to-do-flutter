import { isDone, type Item, type ItemRef, refOf } from './items.ts';

/** 1件のドキュメントへの書き込み。lib/domain/mutation.dart の移植。 */
export type ItemWrite =
  | { readonly type: 'create'; readonly item: Item }
  /** [before] と [after] の差分のフィールドだけを書き込む（DES-001 4.2）。 */
  | { readonly type: 'update'; readonly before: Item; readonly after: Item }
  | { readonly type: 'delete'; readonly ref: ItemRef };

export const writeRef = (write: ItemWrite): ItemRef =>
  write.type === 'create'
    ? refOf(write.item)
    : write.type === 'update'
      ? refOf(write.after)
      : write.ref;

/** 一括で反映する書き込みの集まり。1つの `WriteBatch` にしてコミットする（6.3.7）。 */
export interface Mutation {
  readonly writes: readonly ItemWrite[];
}

/** この書き込みで未済みから済みになる項目。 */
export function newlyDone(mutation: Mutation): ItemRef[] {
  return mutation.writes.flatMap((w) =>
    w.type === 'update' && !isDone(w.before) && isDone(w.after) ? [refOf(w.after)] : [],
  );
}
