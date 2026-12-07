const INDIAN_TIMEZONE = 'Asia/Kolkata';

/**
 * Formats a Date or timestamp string in Indian Standard Time (Asia/Kolkata).
 */
export function formatIndianDateTime(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIAN_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

/**
 * Formats a Date or timestamp string as YYYY-MM-DD in Asia/Kolkata.
 */
export function toIndianDateString(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIAN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Returns 1 (Sunday) through 7 (Saturday) in Asia/Kolkata, matching MySQL DAYOFWEEK().
 */
export function getIndianWeekdayNumber(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 1;
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: INDIAN_TIMEZONE,
    weekday: 'long',
  }).format(date);
  const map = {
    Sunday: 1,
    Monday: 2,
    Tuesday: 3,
    Wednesday: 4,
    Thursday: 5,
    Friday: 6,
    Saturday: 7,
  };
  return map[weekday] ?? 1;
}

/**
 * Wraps a SQL timestamp column expression so MySQL evaluates dates/weekdays in IST (+05:30).
 */
export function sqlIndianTimestampExpr(columnExpr) {
  return `DATE_ADD(${columnExpr}, INTERVAL (330 - TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW())) MINUTE)`;
}
