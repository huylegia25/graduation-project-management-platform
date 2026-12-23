/**
 * Progress-report schedule derived from a project's workflow snapshot (OQ-017 defaults).
 *
 * - Day arithmetic uses a fixed UTC+07:00 calendar (Asia/Ho_Chi_Minh, no DST).
 * - Period 1 starts on the local date the project snapshot was created; periods are
 *   consecutive blocks of 7 (WEEKLY) or 14 (BIWEEKLY) days.
 * - A period is due at the end of the last day of the period whose ISO weekday equals
 *   `dueDayOfWeek` (inclusive, 23:59:59.999 local time).
 */
const DAY_MS = 86_400_000;
const OFFSET_MS = 7 * 3_600_000;
export const MAX_LISTED_PERIODS = 60;
export const REPORT_SCHEDULE_CUTOVER = Symbol('REPORT_SCHEDULE_CUTOVER');

// Owner-approved UTC cutover. Preserve this boundary after activation.
export const REPORT_SCHEDULE_CUTOVER_MS = Date.parse('2026-12-24T02:00:00Z');

export type ReportFrequency = 'WEEKLY' | 'BIWEEKLY';

export interface ProgressRules {
  frequency: ReportFrequency;
  dueDayOfWeek: number;
  allowLateSubmission: boolean;
}

export interface ReportPeriod {
  number: number;
  /** Local calendar dates (YYYY-MM-DD). */
  start: string;
  end: string;
  dueAt: Date;
}

export const periodLength = (frequency: ReportFrequency): number =>
  frequency === 'BIWEEKLY' ? 14 : 7;

/** Reads the snapshot settings; returns null when they are not a valid schedule. */
export function progressRules(settings: unknown): ProgressRules | null {
  const s = (settings ?? {}) as Record<string, unknown>;
  const day = s.dueDayOfWeek;
  if (
    (s.frequency !== 'WEEKLY' && s.frequency !== 'BIWEEKLY') ||
    typeof day !== 'number' ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 7
  ) {
    return null;
  }
  return {
    frequency: s.frequency,
    dueDayOfWeek: day,
    allowLateSubmission: s.allowLateSubmission === true,
  };
}

const localDay = (instant: Date): number =>
  Math.floor((instant.getTime() + OFFSET_MS) / DAY_MS);

const isoDate = (day: number): string =>
  new Date(day * DAY_MS).toISOString().slice(0, 10);

/** ISO weekday (1 = Monday) of a day index; 1970-01-01 was a Thursday. */
const isoWeekday = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1;

export function periodAt(
  anchor: Date,
  rules: ProgressRules,
  number: number,
): ReportPeriod {
  const length = periodLength(rules.frequency);
  const startDay = localDay(anchor) + (number - 1) * length;
  const endDay = startDay + length - 1;
  const dueDay = endDay - ((isoWeekday(endDay) - rules.dueDayOfWeek + 7) % 7);
  return {
    number,
    start: isoDate(startDay),
    end: isoDate(endDay),
    dueAt: new Date((dueDay + 1) * DAY_MS - OFFSET_MS - 1),
  };
}

/** Number of the period containing `now` (1-based; 0 before the project started). */
export function currentPeriodNumber(
  anchor: Date,
  rules: ProgressRules,
  now: Date,
): number {
  const elapsed = localDay(now) - localDay(anchor);
  return elapsed < 0
    ? 0
    : Math.floor(elapsed / periodLength(rules.frequency)) + 1;
}

export interface ReportingSchedule {
  anchor: Date;
  firstDueDay?: number;
  termEndDay?: number;
}

export function reportingSchedule(
  context: {
    projectCreatedAt: Date;
    snapshotCreatedAt: Date;
    termStart: Date;
    termEnd: Date;
  },
  cutover: number,
): ReportingSchedule {
  if (context.projectCreatedAt.getTime() < cutover) {
    return { anchor: context.snapshotCreatedAt };
  }
  return {
    anchor: context.termStart,
    firstDueDay: localDay(context.projectCreatedAt) + 7,
    termEndDay: localDay(context.termEnd),
  };
}

export function lastOpenPeriod(
  schedule: ReportingSchedule,
  rules: ProgressRules,
  now: Date,
): number {
  const current = currentPeriodNumber(schedule.anchor, rules, now);
  if (schedule.termEndDay === undefined) return current;
  const last =
    Math.floor(
      (schedule.termEndDay - localDay(schedule.anchor)) /
        periodLength(rules.frequency),
    ) + 1;
  return Math.min(current, last);
}

export function scheduledPeriod(
  schedule: ReportingSchedule,
  rules: ProgressRules,
  number: number,
): ReportPeriod | null {
  const period = periodAt(schedule.anchor, rules, number);
  if (schedule.firstDueDay === undefined || schedule.termEndDay === undefined)
    return period;
  const due = localDay(period.dueAt);
  if (due < schedule.firstDueDay || due > schedule.termEndDay) return null;
  return {
    ...period,
    end:
      period.end > isoDate(schedule.termEndDay)
        ? isoDate(schedule.termEndDay)
        : period.end,
  };
}
