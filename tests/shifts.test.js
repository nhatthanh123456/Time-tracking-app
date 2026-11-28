import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateShiftWage,
  parseTimeToMinutes,
  calculateIntervalOverlap,
  formatCurrency,
  formatHours,
  TIMELINE
} from '../src/js/shifts.js';

test('Shifts Engine - parseTimeToMinutes', () => {
  assert.equal(parseTimeToMinutes('00:00'), 0);
  assert.equal(parseTimeToMinutes('07:00'), 420);
  assert.equal(parseTimeToMinutes('12:00'), 720);
  assert.equal(parseTimeToMinutes('18:00'), 1080);
  assert.equal(parseTimeToMinutes('23:30'), 1410);
  assert.equal(parseTimeToMinutes('invalid'), 0);
  assert.equal(parseTimeToMinutes(''), 0);
});

test('Shifts Engine - Standard 4 Coffee Shop Shifts', () => {
  // 1. Ca Sáng (07:00 - 12:00, 5.0h day)
  const morning = calculateShiftWage('07:00', '12:00', 25000, 35000);
  assert.equal(morning.dayMinutes, 300);
  assert.equal(morning.nightMinutes, 0);
  assert.equal(morning.totalDayHours, 5.0);
  assert.equal(morning.totalNightHours, 0.0);
  assert.equal(morning.calculatedWage, 125000);

  // 2. Ca Chiều (12:00 - 18:00, 6.0h day)
  const afternoon = calculateShiftWage('12:00', '18:00', 25000, 35000);
  assert.equal(afternoon.dayMinutes, 360);
  assert.equal(afternoon.nightMinutes, 0);
  assert.equal(afternoon.totalDayHours, 6.0);
  assert.equal(afternoon.totalNightHours, 0.0);
  assert.equal(afternoon.calculatedWage, 150000);

  // 3. Ca Tối (18:00 - 23:30, 5.5h day)
  const evening = calculateShiftWage('18:00', '23:30', 25000, 35000);
  assert.equal(evening.dayMinutes, 330);
  assert.equal(evening.nightMinutes, 0);
  assert.equal(evening.totalDayHours, 5.5);
  assert.equal(evening.totalNightHours, 0.0);
  assert.equal(evening.calculatedWage, 137500);

  // 4. Ca Khuya (23:30 - 07:00 next day, 7.5h night)
  const night = calculateShiftWage('23:30', '07:00', 25000, 35000);
  assert.equal(night.dayMinutes, 0);
  assert.equal(night.nightMinutes, 450);
  assert.equal(night.totalDayHours, 0.0);
  assert.equal(night.totalNightHours, 7.5);
  assert.equal(night.calculatedWage, 262500);
});

test('Shifts Engine - Cross-Boundary & Midnight Intervals', () => {
  // Cross 1: 20:00 - 02:00 (Evening overtime, crosses 23:30 boundary)
  // Day: 20:00 - 23:30 = 210m (3.5h). Night: 23:30 - 02:00 = 150m (2.5h)
  // Wage: (3.5 * 25000) + (2.5 * 35000) = 87500 + 87500 = 175000
  const cross1 = calculateShiftWage('20:00', '02:00', 25000, 35000);
  assert.equal(cross1.dayMinutes, 210);
  assert.equal(cross1.nightMinutes, 150);
  assert.equal(cross1.totalDayHours, 3.5);
  assert.equal(cross1.totalNightHours, 2.5);
  assert.equal(cross1.calculatedWage, 175000);

  // Cross 2: 05:00 - 10:00 (Early morning shift, crosses 07:00 boundary)
  // Night: 05:00 - 07:00 = 120m (2.0h). Day: 07:00 - 10:00 = 180m (3.0h)
  // Wage: (3.0 * 25000) + (2.0 * 35000) = 75000 + 70000 = 145000
  const cross2 = calculateShiftWage('05:00', '10:00', 25000, 35000);
  assert.equal(cross2.dayMinutes, 180);
  assert.equal(cross2.nightMinutes, 120);
  assert.equal(cross2.totalDayHours, 3.0);
  assert.equal(cross2.totalNightHours, 2.0);
  assert.equal(cross2.calculatedWage, 145000);

  // Cross 3: 06:00 - 12:00 (Early arrival morning)
  // Night: 06:00 - 07:00 = 60m (1.0h). Day: 07:00 - 12:00 = 300m (5.0h)
  // Wage: (5.0 * 25000) + (1.0 * 35000) = 125000 + 35000 = 160000
  const cross3 = calculateShiftWage('06:00', '12:00', 25000, 35000);
  assert.equal(cross3.dayMinutes, 300);
  assert.equal(cross3.nightMinutes, 60);
  assert.equal(cross3.totalDayHours, 5.0);
  assert.equal(cross3.totalNightHours, 1.0);
  assert.equal(cross3.calculatedWage, 160000);

  // Cross 4: 23:30 - 08:30 (Night shift overstay past 07:00)
  // Night: 23:30 - 07:00 = 450m (7.5h). Day: 07:00 - 08:30 = 90m (1.5h)
  // Wage: (1.5 * 25000) + (7.5 * 35000) = 37500 + 262500 = 300000
  const cross4 = calculateShiftWage('23:30', '08:30', 25000, 35000);
  assert.equal(cross4.dayMinutes, 90);
  assert.equal(cross4.nightMinutes, 450);
  assert.equal(cross4.totalDayHours, 1.5);
  assert.equal(cross4.totalNightHours, 7.5);
  assert.equal(cross4.calculatedWage, 300000);
});

test('Shifts Engine - Fractional Minutes & Conservation Law', () => {
  // 07:15 - 12:45 = 5.5 hours = 330 minutes (all in day window)
  const frac = calculateShiftWage('07:15', '12:45', 25000, 35000);
  assert.equal(frac.dayMinutes, 330);
  assert.equal(frac.nightMinutes, 0);
  assert.equal(frac.totalDayHours, 5.5);
  assert.equal(frac.calculatedWage, 137500);

  // Conservation check: dayMinutes + nightMinutes == duration
  assert.equal(frac.dayMinutes + frac.nightMinutes, 330);
});

test('Shifts Engine - Manual Duration Override (customHours)', () => {
  // Morning shift with override 4.5 hours (leaves 30m early)
  const customMorning = calculateShiftWage('07:00', '12:00', 25000, 35000, 4.5);
  assert.equal(customMorning.dayMinutes, 270);
  assert.equal(customMorning.nightMinutes, 0);
  assert.equal(customMorning.totalDayHours, 4.5);
  assert.equal(customMorning.calculatedWage, 112500);

  // Night shift with override 8.0 hours (works 30m extra)
  const customNight = calculateShiftWage('23:30', '07:00', 25000, 35000, 8.0);
  assert.equal(customNight.dayMinutes, 0);
  assert.equal(customNight.nightMinutes, 480);
  assert.equal(customNight.totalNightHours, 8.0);
  assert.equal(customNight.calculatedWage, 280000);

  // Direct custom hours without start/end times
  const directCustom = calculateShiftWage(null, null, 25000, 35000, 6.0);
  assert.equal(directCustom.totalDayHours, 6.0);
  assert.equal(directCustom.calculatedWage, 150000);
});

test('Shifts Engine - Custom Rates & Edge Cases', () => {
  // Custom rate employee: day 28000, night 38000
  const res = calculateShiftWage('07:00', '12:00', 28000, 38000);
  assert.equal(res.calculatedWage, 140000);

  // Zero duration: 08:00 - 08:00
  const zero = calculateShiftWage('08:00', '08:00', 25000, 35000);
  assert.equal(zero.dayMinutes, 0);
  assert.equal(zero.nightMinutes, 0);
  assert.equal(zero.calculatedWage, 0);
});

test('Shifts Engine - Formatting Helpers', () => {
  assert.ok(formatCurrency(125000).includes('125.000'));
  assert.ok(formatCurrency(125000).includes('đ'));
  assert.equal(formatHours(5), '5h');
  assert.equal(formatHours(5.5), '5.5h');
  assert.equal(formatHours(0), '0h');
});
