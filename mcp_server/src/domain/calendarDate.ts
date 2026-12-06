/**
 * 時刻を持たない暦の日付（目標の期日・タスクの予定日・今日）。
 * アプリ（lib/domain/calendar_date.dart）と同じく `YYYY-MM-DD` の文字列で表す。辞書順が日付順になる。
 */
export type CalendarDate = string;

const isoPattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` の形式で、実在する日付か。 */
export function isCalendarDate(value: string): boolean {
  const match = isoPattern.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** [instant] の、[timeZone]（IANA のタイムゾーン名）での日付。「今日」の判定に使う（NFR-006）。 */
export function calendarDateIn(instant: Date, timeZone: string): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
