import { describe, expect, it } from 'vitest';
import {
  currentPeriodNumber,
  missingDueReportCount,
  periodAt,
  progressRules,
} from '../src/projects/schedule.js';

// 2026-09-07 is a Monday; 03:00 UTC = 10:00 at UTC+07:00.
const anchor = new Date('2026-09-07T03:00:00Z');
const weekly = progressRules({
  frequency: 'WEEKLY',
  dueDayOfWeek: 5,
  allowLateSubmission: false,
})!;
const biweekly = { ...weekly, frequency: 'BIWEEKLY' as const };

describe('progress schedule', () => {
  it('rejects invalid settings', () => {
    expect(progressRules({ frequency: 'DAILY', dueDayOfWeek: 5 })).toBeNull();
    expect(progressRules({ frequency: 'WEEKLY', dueDayOfWeek: 8 })).toBeNull();
  });

  it('builds weekly periods due on the configured weekday (end of local day)', () => {
    const p1 = periodAt(anchor, weekly, 1);
    expect([p1.start, p1.end]).toEqual(['2026-09-07', '2026-09-13']);
    // Friday 2026-09-11 23:59:59.999 at UTC+07:00
    expect(p1.dueAt.toISOString()).toBe('2026-09-11T16:59:59.999Z');
    expect(periodAt(anchor, weekly, 2).start).toBe('2026-09-14');
  });

  it('builds biweekly periods of 14 days', () => {
    const p1 = periodAt(anchor, biweekly, 1);
    expect([p1.start, p1.end]).toEqual(['2026-09-07', '2026-09-20']);
    expect(p1.dueAt.toISOString()).toBe('2026-09-18T16:59:59.999Z');
  });

  it('computes the current period number', () => {
    expect(
      currentPeriodNumber(anchor, weekly, new Date('2026-09-07T04:00:00Z')),
    ).toBe(1);
    expect(
      currentPeriodNumber(anchor, weekly, new Date('2026-09-14T04:00:00Z')),
    ).toBe(2);
    expect(
      currentPeriodNumber(anchor, biweekly, new Date('2026-09-14T04:00:00Z')),
    ).toBe(1);
    expect(
      currentPeriodNumber(anchor, weekly, new Date('2026-09-01T04:00:00Z')),
    ).toBe(0);
  });

  it('shows the Tuesday deadlines in a partial term without inheriting pre-project deadlines', () => {
    const start = new Date('2026-12-21T04:00:00Z');
    const end = new Date('2026-12-31T16:59:59.999Z');
    const tuesday = { ...weekly, dueDayOfWeek: 2 };
    const firstTwo = [periodAt(start, tuesday, 1), periodAt(start, tuesday, 2)];
    expect(
      firstTwo
        .filter((period) => period.dueAt <= end)
        .map((period) => period.dueAt.toISOString()),
    ).toEqual(['2026-12-22T16:59:59.999Z', '2026-12-29T16:59:59.999Z']);
    expect(
      periodAt(
        new Date('2026-12-23T00:00:00Z'),
        tuesday,
        1,
      ).dueAt.toISOString(),
    ).toBe('2026-12-29T16:59:59.999Z');
    expect(
      periodAt(
        new Date('2026-12-22T16:30:00Z'),
        tuesday,
        1,
      ).dueAt.toISOString(),
    ).toBe('2026-12-22T16:59:59.999Z');
    expect(
      periodAt(start, { ...biweekly, dueDayOfWeek: 2 }, 1).dueAt.toISOString(),
    ).toBe('2026-12-29T16:59:59.999Z');
  });

  it('counts elapsed deadlines with no submission without counting future deadlines', () => {
    const start = new Date('2026-12-21T04:00:00Z');
    const tuesday = { ...weekly, dueDayOfWeek: 2 };
    const end = new Date('2026-12-31T16:59:59.999Z');
    expect(missingDueReportCount(start, tuesday, end, [])).toBe(2);
    expect(missingDueReportCount(start, tuesday, end, [1])).toBe(1);
    expect(missingDueReportCount(start, tuesday, end, [1, 2])).toBe(0);
    expect(
      missingDueReportCount(
        start,
        tuesday,
        periodAt(start, tuesday, 1).dueAt,
        [],
      ),
    ).toBe(0);
  });
});
