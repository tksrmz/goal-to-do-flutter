/**
 * 入力の検証。アプリの入力フォーム（REQ-001 7.4、lib/ui/item_forms.dart）と同じ範囲を検証する。
 * 全角空白だけの名前など、セキュリティルールで防げない分もここで防ぐ（DES-001 5.2）。
 */

/** 名前の上限（文字数）。 */
export const nameMaxLength = 100;
/** 説明文・達成基準の上限（文字数）。 */
export const longTextMaxLength = 2000;

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

/** 見た目の1文字（書記素クラスタ）で数えた文字数。Flutter の `maxLength` と同じ数え方。 */
export function characterCount(value: string): number {
  let n = 0;
  for (const _ of segmenter.segment(value)) n++;
  return n;
}

export class InvalidInput extends Error {
  override name = 'InvalidInput';
}

/** 必須の文字列。前後の空白（全角空白を含む）を取り除いて返す。 */
export function requiredText(field: string, value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) throw new InvalidInput(`${field} must not be empty`);
  if (characterCount(trimmed) > maxLength) {
    throw new InvalidInput(`${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

/** 任意の文字列。空白だけなら `null`。アプリと同じく、前後の空白は残す。 */
export function optionalText(
  field: string,
  value: string | null | undefined,
  maxLength: number,
): string | null {
  if (value === null || value === undefined || value.trim().length === 0) return null;
  if (characterCount(value) > maxLength) {
    throw new InvalidInput(`${field} must be at most ${maxLength} characters`);
  }
  return value;
}
