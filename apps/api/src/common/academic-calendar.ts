const UTC_PLUS_SEVEN_MS = 7 * 3_600_000;

/** Returns the UTC-midnight representation of a date on the UTC+07:00 calendar. */
export function academicDate(now = new Date()): Date {
  const date = new Date(now.getTime() + UTC_PLUS_SEVEN_MS);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/** First instant after the inclusive end of a date on the UTC+07:00 calendar. */
export function afterAcademicDate(date: Date): Date {
  return new Date(date.getTime() + 86_400_000 - UTC_PLUS_SEVEN_MS);
}
