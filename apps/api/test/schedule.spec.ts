import { describe, expect, it } from 'vitest';
import {
  currentPeriodNumber,
  lastOpenPeriod,
  periodAt,
  progressRules,
  REPORT_SCHEDULE_CUTOVER_MS,
  reportingSchedule,
  scheduledPeriod,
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

  it('keeps only December 22 in the supplied term and preserves term period numbering', () => {
    const projectCreatedAt = new Date('2026-12-09T00:00:00Z');
    const tuesday = { ...weekly, dueDayOfWeek: 2 };
    const schedule = reportingSchedule(
      {
        projectCreatedAt,
        snapshotCreatedAt: projectCreatedAt,
        termStart: new Date('2026-12-07'),
        termEnd: new Date('2026-12-27'),
      },
      projectCreatedAt.getTime(),
    );
    expect(lastOpenPeriod(schedule, tuesday, new Date('2027-01-10'))).toBe(3);
    expect([1, 2].map((n) => scheduledPeriod(schedule, tuesday, n))).toEqual([
      null,
      null,
    ]);
    expect(scheduledPeriod(schedule, tuesday, 3)).toEqual({
      number: 3,
      start: '2026-12-21',
      end: '2026-12-27',
      dueAt: new Date('2026-12-22T16:59:59.999Z'),
    });
  });

  it('uses the local creation day at midnight, including a due date exactly seven days later', () => {
    const projectCreatedAt = new Date('2026-12-08T16:59:59.999Z');
    const project = {
      projectCreatedAt,
      snapshotCreatedAt: projectCreatedAt,
      termStart: new Date('2026-12-07'),
      termEnd: new Date('2026-12-27'),
    };
    const tuesday = { ...weekly, dueDayOfWeek: 2 };
    expect(
      scheduledPeriod(reportingSchedule(project, 0), tuesday, 2)?.dueAt,
    ).toEqual(new Date('2026-12-15T16:59:59.999Z'));
    const nextDay = reportingSchedule(
      { ...project, projectCreatedAt: new Date('2026-12-08T17:00:00.000Z') },
      0,
    );
    expect(scheduledPeriod(nextDay, tuesday, 2)).toBeNull();
    const legacy = reportingSchedule(project, projectCreatedAt.getTime() + 1);
    expect(legacy.anchor).toBe(project.snapshotCreatedAt);
    expect(scheduledPeriod(legacy, tuesday, 1)).toEqual(
      periodAt(project.snapshotCreatedAt, tuesday, 1),
    );
  });

  it('changes reporting schedules at the exact UTC cutoff', () => {
    const cutover = REPORT_SCHEDULE_CUTOVER_MS;
    expect(new Date(cutover).toISOString()).toBe('2026-12-24T02:00:00.000Z');
    const thursday = { ...weekly, dueDayOfWeek: 4 };
    const termStart = new Date('2026-12-24');
    const termEnd = new Date('2027-01-13');
    const at = (offsetMs: number) => {
      const createdAt = new Date(cutover + offsetMs);
      return reportingSchedule(
        {
          projectCreatedAt: createdAt,
          snapshotCreatedAt: createdAt,
          termStart,
          termEnd,
        },
        cutover,
      );
    };

    expect(scheduledPeriod(at(-1), thursday, 1)).toEqual(
      periodAt(new Date(cutover - 1), thursday, 1),
    );
    for (const offsetMs of [0, 1]) {
      const schedule = at(offsetMs);
      expect(scheduledPeriod(schedule, thursday, 1)).toBeNull();
      expect(scheduledPeriod(schedule, thursday, 2)?.dueAt.toISOString()).toBe(
        '2026-12-31T16:59:59.999Z',
      );
      expect(
        scheduledPeriod(
          schedule,
          { ...biweekly, dueDayOfWeek: 4 },
          1,
        )?.dueAt.toISOString(),
      ).toBe('2026-12-31T16:59:59.999Z');
    }
  });

  it('keeps the biweekly cadence and produces no obligation when a project starts too late', () => {
    const rules = { ...biweekly, dueDayOfWeek: 2 };
    const projectCreatedAt = new Date('2026-12-09T02:00:00Z');
    const project = {
      projectCreatedAt,
      snapshotCreatedAt: projectCreatedAt,
      termStart: new Date('2026-12-07'),
      termEnd: new Date('2027-01-06'),
    };
    const schedule = reportingSchedule(project, 0);
    expect(scheduledPeriod(schedule, rules, 1)).toBeNull();
    expect(scheduledPeriod(schedule, rules, 2)?.dueAt).toEqual(
      new Date('2026-12-29T16:59:59.999Z'),
    );
    const nearEnd = reportingSchedule(
      { ...project, projectCreatedAt: new Date('2026-12-27') },
      0,
    );
    expect([1, 2, 3].map((n) => scheduledPeriod(nearEnd, rules, n))).toEqual([
      null,
      null,
      null,
    ]);
  });
});
