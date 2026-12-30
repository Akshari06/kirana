import { StoreInfo } from '../data/stores';
import { Language, ShopOwnershipDoc, ShopStatusMode } from '../types';

const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidHHMM(value: string | undefined | null): value is string {
  return typeof value === 'string' && HHMM_REGEX.test(value.trim());
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

/**
 * Formats 24-hour "HH:MM" into a clean 12-hour label such as "7:00 AM" or "9:30 PM".
 */
export function formatTime12h(hhmm: string, lang: Language = 'en'): string {
  if (!isValidHHMM(hhmm)) return hhmm;
  const [hStr, mStr] = hhmm.split(':');
  const hours24 = Number(hStr);
  const minutes = Number(mStr);
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minPadded = String(minutes).padStart(2, '0');
  if (lang === 'kn') {
    return `${hours12}:${minPadded} ${period}`;
  }
  return `${hours12}:${minPadded} ${period}`;
}

/**
 * Returns the current date string (YYYY-MM-DD) and minutes-since-midnight in IST (Asia/Kolkata).
 */
export function getIstDateAndMinutes(now: Date = new Date()): {
  dateStr: string;
  minutes: number;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? '00';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const rawHour = Number(get('hour'));
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(get('minute'));
    return {
      dateStr: `${year}-${month}-${day}`,
      minutes: (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(minute) ? minute : 0),
    };
  } catch {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return {
      dateStr: `${y}-${m}-${d}`,
      minutes: now.getHours() * 60 + now.getMinutes(),
    };
  }
}

/**
 * Evaluates whether `now` (in IST Asia/Kolkata) falls inside the daily `[openingTime, closingTime)` schedule.
 * Supports both same-day windows (e.g. 07:00–21:30) and overnight windows (e.g. 08:00–01:00).
 */
export function isWithinSchedule(
  openingTime: string,
  closingTime: string,
  now: Date = new Date()
): boolean {
  if (!isValidHHMM(openingTime) || !isValidHHMM(closingTime)) {
    return true;
  }
  const openMinutes = parseTimeToMinutes(openingTime);
  const closeMinutes = parseTimeToMinutes(closingTime);
  if (openMinutes === closeMinutes) {
    return false;
  }
  const { minutes: nowMinutes } = getIstDateAndMinutes(now);
  if (closeMinutes > openMinutes) {
    return nowMinutes >= openMinutes && nowMinutes < closeMinutes;
  }
  // Overnight window (e.g. 10:00 -> 01:00)
  return nowMinutes >= openMinutes || nowMinutes < closeMinutes;
}

export interface LiveShopStatusInfo {
  openingTime: string;
  closingTime: string;
  manualStatus: ShopStatusMode;
  scheduledOpen: boolean;
  isOpen: boolean;
  isManualOverride: boolean;
  formattedHoursEn: string;
  formattedHoursKn: string;
}

/**
 * Computes real-time shop OPEN/CLOSED status combining:
 * 1. Owner's explicit manual override ('open' | 'closed'), if set
 * 2. Automatic real-time schedule evaluation against openingTime & closingTime ('auto')
 */
export function evaluateLiveShopStatus(
  store: StoreInfo,
  ownershipDoc?: ShopOwnershipDoc | null,
  now: Date = new Date()
): LiveShopStatusInfo {
  const openingTime = isValidHHMM(ownershipDoc?.openingTime)
    ? ownershipDoc.openingTime.trim()
    : store.defaultOpeningTime;
  const closingTime = isValidHHMM(ownershipDoc?.closingTime)
    ? ownershipDoc.closingTime.trim()
    : store.defaultClosingTime;
  const manualStatus: ShopStatusMode =
    ownershipDoc?.manualStatus === 'open' ||
    ownershipDoc?.manualStatus === 'closed'
      ? ownershipDoc.manualStatus
      : 'auto';

  const scheduledOpen = isWithinSchedule(openingTime, closingTime, now);
  const isOpen =
    manualStatus === 'open'
      ? true
      : manualStatus === 'closed'
        ? false
        : scheduledOpen;

  const formattedRangeEn = `${formatTime12h(openingTime, 'en')} – ${formatTime12h(closingTime, 'en')}`;
  const formattedRangeKn = `${formatTime12h(openingTime, 'kn')} – ${formatTime12h(closingTime, 'kn')}`;

  return {
    openingTime,
    closingTime,
    manualStatus,
    scheduledOpen,
    isOpen,
    isManualOverride: manualStatus !== 'auto',
    formattedHoursEn: formattedRangeEn,
    formattedHoursKn: formattedRangeKn,
  };
}

export interface ScheduleDateOption {
  dateStr: string;
  labelEn: string;
  labelKn: string;
  isToday: boolean;
}

export interface ScheduleSlotOption {
  label: string;
  startMinutes: number;
  endMinutes: number;
}

export function minutesToHHMM(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getAvailableScheduleDates(
  days = 5,
  now: Date = new Date()
): ScheduleDateOption[] {
  const { dateStr: todayStr } = getIstDateAndMinutes(now);
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const baseUtc = new Date(Date.UTC(ty, (tm || 1) - 1, td || 1));
  const weekdaysEn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const out: ScheduleDateOption[] = [];
  for (let i = 0; i < days; i++) {
    const dt = new Date(baseUtc.getTime() + i * 86400000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    const dateStr = `${y}-${m}-${d}`;
    const niceDate = `${weekdaysEn[dt.getUTCDay()]}, ${dt.getUTCDate()} ${monthsEn[dt.getUTCMonth()]}`;
    out.push({
      dateStr,
      isToday: i === 0,
      labelEn: i === 0 ? `Today (${niceDate})` : i === 1 ? `Tomorrow (${niceDate})` : niceDate,
      labelKn: i === 0 ? `ಇಂದು (${niceDate})` : i === 1 ? `ನಾಳೆ (${niceDate})` : niceDate,
    });
  }
  return out;
}

export function getAvailableTimeSlotsForDate(
  dateStr: string,
  openingTime: string,
  closingTime: string,
  now: Date = new Date()
): ScheduleSlotOption[] {
  if (!isValidHHMM(openingTime) || !isValidHHMM(closingTime)) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];

  const openMin = parseTimeToMinutes(openingTime);
  const rawCloseMin = parseTimeToMinutes(closingTime);
  if (openMin === rawCloseMin) return [];

  // For standard daytime schedules, split [openMin, closeMin) into 60-minute slots.
  // If overnight (close <= open), treat end of day up to 23:59 as valid same-day tail.
  const closeMin = rawCloseMin > openMin ? rawCloseMin : 23 * 60 + 45;
  const { dateStr: todayStr, minutes: nowMinutes } = getIstDateAndMinutes(now);

  // Reject past dates
  if (dateStr < todayStr) return [];

  const slots: ScheduleSlotOption[] = [];
  let cursor = openMin;
  while (cursor < closeMin) {
    // Align nicely if cursor isn't on exact hour? Keeping exact shop increments of 60 mins from opening is clean and exact!
    const nextEnd = Math.min(closeMin, cursor + 60);
    if (nextEnd - cursor >= 20) {
      const isFutureEnough =
        dateStr > todayStr || nextEnd > nowMinutes + 30;
      if (isFutureEnough) {
        const startStr = formatTime12h(minutesToHHMM(cursor), 'en');
        const endStr = formatTime12h(minutesToHHMM(nextEnd), 'en');
        slots.push({
          label: `${startStr} – ${endStr}`,
          startMinutes: cursor,
          endMinutes: nextEnd,
        });
      }
    }
    cursor = nextEnd;
  }
  return slots;
}

export function isValidShopSlot(
  dateStr: string,
  slotLabel: string,
  openingTime: string,
  closingTime: string,
  now: Date = new Date()
): boolean {
  const allowedDates = getAvailableScheduleDates(7, now);
  if (!allowedDates.some((d) => d.dateStr === dateStr)) return false;
  const slots = getAvailableTimeSlotsForDate(
    dateStr,
    openingTime,
    closingTime,
    now
  );
  return slots.some((s) => s.label === slotLabel);
}

export function formatScheduledDisplay(
  scheduledDate?: string,
  scheduledSlot?: string,
  lang: Language = 'en'
): string {
  if (!scheduledDate || !scheduledSlot) return '';
  const { dateStr: todayStr } = getIstDateAndMinutes();
  const [y, m, d] = scheduledDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const datePart =
    scheduledDate === todayStr
      ? lang === 'kn'
        ? 'ಇಂದು'
        : 'Today'
      : `${dt.getUTCDate()} ${months[dt.getUTCMonth()]}`;
  return `${datePart}, ${scheduledSlot}`;
}
