/**
 * Shift Calculation Engine & Continuous Timeline Coordinate System
 * Implements continuous 2-day coordinate system [0, 2880] for accurate
 * wage calculation across all arbitrary start/end intervals and boundary splits.
 */

import { Storage } from './storage.js';

// Timeline constants in minutes
export const TIMELINE = {
  MINUTES_IN_DAY: 1440,
  DAY_START: 420,     // 07:00
  DAY_END: 1410,     // 23:30
  DAY2_START: 1860,  // 07:00 Day 2 (1440 + 420)
  DAY2_END: 2850     // 23:30 Day 2 (1440 + 1410)
};

// Day and Night Window intervals on continuous [0, 2880] scale
const DAY_WINDOWS = [
  { start: 420, end: 1410 },   // Day 1: 07:00 - 23:30
  { start: 1860, end: 2850 }   // Day 2: 07:00 - 23:30
];

const NIGHT_WINDOWS = [
  { start: 0, end: 420 },      // Day 1: 00:00 - 07:00 (Early morning)
  { start: 1410, end: 1860 },  // Overnight: 23:30 Day 1 - 07:00 Day 2
  { start: 2850, end: 2880 }   // Day 2: 23:30 - 24:00
];

/**
 * Validates time string format "HH:mm" and value ranges
 * @param {string} timeStr
 */
export function validateTimeString(timeStr) {
  if (timeStr === null || timeStr === undefined || timeStr === '') return;
  if (typeof timeStr !== 'string') {
    throw new Error(`Invalid time string: ${timeStr}`);
  }
  const parts = timeStr.trim().split(':');
  if (parts.length !== 2) {
    throw new Error(`Invalid time format, expected HH:mm: ${timeStr}`);
  }
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Invalid time values: ${timeStr}`);
  }
}

/**
 * Converts "HH:mm" time string into total minutes from 00:00 [0, 1440)
 * Throws Error on invalid format or values
 */
export function timeStringToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') {
    throw new Error(`Invalid time string: ${timeStr}`);
  }
  validateTimeString(timeStr);
  const parts = timeStr.trim().split(':');
  return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
}

/**
 * Checks if a minute of the day [0..1439] belongs to Day Period (07:00 - 23:30).
 */
export function isDayMinute(minuteOfDay) {
  const m = ((minuteOfDay % 1440) + 1440) % 1440;
  return m >= 420 && m < 1410; // 07:00 to 23:30
}

/**
 * Parses "HH:mm" time string into total minutes from 00:00 [0, 1440)
 * @param {string} timeStr - "HH:mm"
 * @returns {number}
 */
export function parseTimeToMinutes(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return 0;
  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return 0;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return 0;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

/**
 * Calculates overlap length between [a, b] and [wStart, wEnd]
 * @param {number} a
 * @param {number} b
 * @param {number} wStart
 * @param {number} wEnd
 * @returns {number}
 */
export function calculateIntervalOverlap(a, b, wStart, wEnd) {
  const overlap = Math.min(b, wEnd) - Math.max(a, wStart);
  return Math.max(0, overlap);
}

/**
 * Calculates shift wage, splitting hours into day and night intervals.
 * 
 * @param {string|null} startTime - "HH:mm" start time
 * @param {string|null} endTime - "HH:mm" end time
 * @param {number} rateDay - Hourly rate for day shifts (VND)
 * @param {number} rateNight - Hourly rate for night shifts (VND)
 * @param {number|object|null} customHoursOrOptions - Optional manual duration override in hours or options object { customHours, shiftType }
 * @returns {{ dayMinutes: number, nightMinutes: number, totalDayHours: number, totalNightHours: number, calculatedWage: number }}
 */
export function calculateShiftWage(startTime, endTime, rateDay = 25000, rateNight = 35000, customHoursOrOptions = null) {
  if (rateDay < 0 || rateNight < 0) {
    throw new Error('Hourly rates cannot be negative');
  }

  // Unpack customHours or options object
  let customHours = customHoursOrOptions;
  let shiftType = null;
  if (typeof customHoursOrOptions === 'object' && customHoursOrOptions !== null) {
    customHours = customHoursOrOptions.customHours;
    shiftType = customHoursOrOptions.shiftType;
  }

  if (customHours !== null && customHours !== undefined) {
    const hours = Number(customHours);
    if (isNaN(hours) || hours < 0) {
      throw new Error('Custom hours cannot be negative or NaN');
    }
  }

  // Validate time format when provided
  if (startTime) validateTimeString(startTime);
  if (endTime) validateTimeString(endTime);

  const rDay = Math.max(0, Number(rateDay) || 0);
  const rNight = Math.max(0, Number(rateNight) || 0);

  // If customHours override is provided without start/end times
  if ((startTime === null || startTime === undefined || startTime === '') &&
      (endTime === null || endTime === undefined || endTime === '') &&
      customHours !== null && customHours !== undefined) {
    const hours = Number(customHours);
    const isNight = shiftType === 'night';
    const dayHours = isNight ? 0 : hours;
    const nightHours = isNight ? hours : 0;
    const wage = Math.round(dayHours * rDay + nightHours * rNight);
    return {
      dayMinutes: Math.round(dayHours * 60),
      nightMinutes: Math.round(nightHours * 60),
      totalDayHours: dayHours,
      totalNightHours: nightHours,
      calculatedWage: wage
    };
  }

  if (!startTime || !endTime) {
    return {
      dayMinutes: 0,
      nightMinutes: 0,
      totalDayHours: 0,
      totalNightHours: 0,
      calculatedWage: 0
    };
  }

  const startMin = parseTimeToMinutes(startTime);
  const rawEndMin = parseTimeToMinutes(endTime);

  // 0 duration
  if (startMin === rawEndMin) {
    return {
      dayMinutes: 0,
      nightMinutes: 0,
      totalDayHours: 0,
      totalNightHours: 0,
      calculatedWage: 0
    };
  }

  // Map to continuous 2-day timeline [0, 2880]
  let endMin = rawEndMin;
  if (rawEndMin < startMin) {
    // Crosses midnight
    endMin = rawEndMin + TIMELINE.MINUTES_IN_DAY;
  }

  // Calculate day interval overlaps
  let dayMinutes = 0;
  for (const win of DAY_WINDOWS) {
    dayMinutes += calculateIntervalOverlap(startMin, endMin, win.start, win.end);
  }

  // Calculate night interval overlaps
  let nightMinutes = 0;
  for (const win of NIGHT_WINDOWS) {
    nightMinutes += calculateIntervalOverlap(startMin, endMin, win.start, win.end);
  }

  // Handle manual duration override if provided
  if (customHours !== null && customHours !== undefined && !isNaN(customHours)) {
    const cHours = Number(customHours);
    const baseTotalMinutes = dayMinutes + nightMinutes;

    if (baseTotalMinutes > 0) {
      const dayRatio = dayMinutes / baseTotalMinutes;
      const nightRatio = nightMinutes / baseTotalMinutes;

      const adjDayHours = Number((cHours * dayRatio).toFixed(4));
      const adjNightHours = Number((cHours * nightRatio).toFixed(4));
      const adjDayMinutes = Math.round(adjDayHours * 60);
      const adjNightMinutes = Math.round(adjNightHours * 60);
      const wage = Math.round((adjDayHours * rDay) + (adjNightHours * rNight));

      return {
        dayMinutes: adjDayMinutes,
        nightMinutes: adjNightMinutes,
        totalDayHours: Number(adjDayHours.toFixed(2)),
        totalNightHours: Number(adjNightHours.toFixed(2)),
        calculatedWage: wage
      };
    } else {
      const isNight = shiftType === 'night' || (startMin < TIMELINE.DAY_START || startMin >= TIMELINE.DAY_END);
      const adjDayHours = isNight ? 0 : cHours;
      const adjNightHours = isNight ? cHours : 0;
      const wage = Math.round((adjDayHours * rDay) + (adjNightHours * rNight));

      return {
        dayMinutes: Math.round(adjDayHours * 60),
        nightMinutes: Math.round(adjNightHours * 60),
        totalDayHours: Number(adjDayHours.toFixed(2)),
        totalNightHours: Number(adjNightHours.toFixed(2)),
        calculatedWage: wage
      };
    }
  }

  const totalDayHours = Number((dayMinutes / 60).toFixed(4));
  const totalNightHours = Number((nightMinutes / 60).toFixed(4));
  const calculatedWage = Math.round((dayMinutes / 60) * rDay + (nightMinutes / 60) * rNight);

  return {
    dayMinutes,
    nightMinutes,
    totalDayHours: Number((dayMinutes / 60).toFixed(2)),
    totalNightHours: Number((nightMinutes / 60).toFixed(2)),
    calculatedWage
  };
}

/**
 * Formats monetary value into Vietnamese Dong format
 * @param {number} amount
 * @returns {string}
 */
export function formatCurrency(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '0 đ';
  return Number(amount).toLocaleString('vi-VN') + ' đ';
}

/**
 * Formats duration hours into concise string (e.g. 5h or 7.5h)
 * @param {number} hours
 * @returns {string}
 */
export function formatHours(hours) {
  if (hours === undefined || hours === null || isNaN(hours)) return '0h';
  const h = Number(hours);
  return (Number.isInteger(h) ? h : h.toFixed(1)) + 'h';
}

/**
 * Calculates date offset using safe UTC arithmetic (YYYY-MM-DD)
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @param {number} days - Days to add (e.g. 7)
 * @returns {string} 'YYYY-MM-DD'
 */
export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().substring(0, 10);
}

/**
 * Copies all shifts of a user from a 7-day source week to a 7-day target week.
 * 
 * @param {string} sourceStartDate - Format 'YYYY-MM-DD' (e.g. Monday of source week)
 * @param {string} targetStartDate - Format 'YYYY-MM-DD' (e.g. Monday of target week)
 * @param {string} userId - ID of employee whose shifts are being copied
 * @param {Object} [options]
 * @param {boolean} [options.overwriteDuplicates=false] - If true, updates existing shift of same type on target day; if false, skips duplicate shift types.
 * @returns {Promise<{ success: boolean, copiedCount: number, skippedCount: number, updatedCount: number, targetShifts: Array }>}
 */
export async function copyWeeklySchedule(sourceStartDate, targetStartDate, userId, options = {}) {
  if (!sourceStartDate || !targetStartDate || !userId) {
    throw new Error('MISSING_PARAMETERS: sourceStartDate, targetStartDate và userId là bắt buộc!');
  }

  // 1. Calculate the 7 days of source week and target week
  const sourceDates = Array.from({ length: 7 }, (_, i) => addDays(sourceStartDate, i));
  const targetDates = Array.from({ length: 7 }, (_, i) => addDays(targetStartDate, i));

  // 2. Identify all target months and guard against locked months
  const targetMonths = [...new Set(targetDates.map(d => d.substring(0, 7)))];
  for (const tMonth of targetMonths) {
    const lock = await Storage.getMonthLock(tMonth);
    if (lock && (lock.isLocked || lock.is_locked || lock.locked)) {
      throw new Error(`MONTH_LOCKED: Tháng ${tMonth} đã bị khóa sổ, không thể sao chép lịch làm việc!`);
    }
  }

  // 3. Retrieve all shifts in source week
  const sourceMonths = [...new Set(sourceDates.map(d => d.substring(0, 7)))];
  const sourceMonthShifts = (await Promise.all(
    sourceMonths.map(m => Storage.getShiftsByMonth(m, userId))
  )).flat();

  const sourceShifts = sourceMonthShifts.filter(s => 
    sourceDates.includes(s.date) && s.status !== 'cancelled'
  );

  if (sourceShifts.length === 0) {
    return {
      success: true,
      copiedCount: 0,
      skippedCount: 0,
      updatedCount: 0,
      targetShifts: [],
      message: 'Không có ca làm nào trong tuần nguồn để sao chép.'
    };
  }

  // 4. Retrieve existing shifts in target week to prevent duplicates
  const targetMonthShifts = (await Promise.all(
    targetMonths.map(m => Storage.getShiftsByMonth(m, userId))
  )).flat();

  const existingTargetShifts = targetMonthShifts.filter(s => 
    targetDates.includes(s.date) && s.status !== 'cancelled'
  );

  let copiedCount = 0;
  let skippedCount = 0;
  let updatedCount = 0;
  const createdOrUpdatedShifts = [];

  // 5. For each source shift, determine the target date and copy
  for (const s of sourceShifts) {
    const dayIndex = sourceDates.indexOf(s.date);
    if (dayIndex === -1) continue;
    const targetDate = targetDates[dayIndex];

    const shiftType = s.shiftType || s.shift_type;
    const startTime = s.startTime || s.start_time;
    const endTime = s.endTime || s.end_time;
    const customHours = s.customHours !== undefined ? s.customHours : s.custom_hours;

    const duplicate = existingTargetShifts.find(exist => 
      exist.date === targetDate && 
      (exist.shiftType === shiftType || exist.shift_type === shiftType)
    );

    if (duplicate) {
      if (options.overwriteDuplicates) {
        const updated = await Storage.saveShift({
          id: duplicate.id,
          userId: duplicate.userId || duplicate.user_id,
          date: targetDate,
          shiftType,
          startTime,
          endTime,
          customHours
        });
        updatedCount++;
        createdOrUpdatedShifts.push(updated);
      } else {
        skippedCount++;
      }
    } else {
      const created = await Storage.saveShift({
        userId: s.userId || s.user_id,
        date: targetDate,
        shiftType,
        startTime,
        endTime,
        customHours
      });
      copiedCount++;
      createdOrUpdatedShifts.push(created);
      existingTargetShifts.push(created);
    }
  }

  return {
    success: true,
    copiedCount,
    skippedCount,
    updatedCount,
    targetShifts: createdOrUpdatedShifts
  };
}

