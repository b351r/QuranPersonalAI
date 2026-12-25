function pad2(n) {
  return String(n).padStart(2, '0');
}

export function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseTimeHHMM(timeStr) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(timeStr || '').trim());
  if (!m) return { hours: 20, minutes: 0 };
  return { hours: Number(m[1]), minutes: Number(m[2]) };
}

export function isReminderDueNow(reminder, now = new Date()) {
  if (!reminder || !reminder.enabled) return false;
  const today = localDateKey(now);
  if (reminder.lastNotifiedDate === today) return false;
  const { hours, minutes } = parseTimeHHMM(reminder.time);
  return (now.getHours() * 60 + now.getMinutes()) >= (hours * 60 + minutes);
}

function escapeIcsText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatUtcStamp(date) {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T`
    + `${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

export function buildDailyReminderIcs({
  time = '20:00',
  title = 'QuranPersonalAI',
  description = 'Time for your daily Quran reading.',
  now = new Date(),
} = {}) {
  const { hours, minutes } = parseTimeHHMM(time);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes, 0);
  if (start.getTime() < now.getTime()) {
    start.setDate(start.getDate() + 1);
  }
  const dtStart = (
    `${start.getFullYear()}${pad2(start.getMonth() + 1)}${pad2(start.getDate())}`
    + `T${pad2(hours)}${pad2(minutes)}00`
  );
  const uid = `quranpersonalai-daily-${pad2(hours)}${pad2(minutes)}@quranpersonalai.local`;
  const summary = escapeIcsText(title);
  const desc = escapeIcsText(description);

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//QuranPersonalAI//Daily Reading Reminder//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatUtcStamp(now)}`,
    `DTSTART:${dtStart}`,
    'DURATION:PT15M',
    'RRULE:FREQ=DAILY',
    `SUMMARY:${summary}`,
    `DESCRIPTION:${desc}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:PT0M',
    `DESCRIPTION:${desc}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function downloadReminderIcs(options = {}) {
  const icsContent = buildDailyReminderIcs(options);
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'quran-daily-reminder.ics';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return icsContent;
}