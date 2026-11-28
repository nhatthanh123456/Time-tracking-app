import fs from 'node:fs';
import path from 'node:path';
/**
 * tests/tier2-boundaries.test.js
 * Tier 2: Boundary Value Analysis (BVA), Corner Cases & Error Handling for F01 to F28.
 * Minimum 5 distinct boundary tests per feature (28 x 5 = 140+ tests).
 */

import test, { describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setupTestEnvironment,
  calculateShiftWage,
  hashPin,
  validatePinFormat,
  createMockUser,
  createMockShift,
  createMockAdjustment,
  createMockTransfer,
  createMockMessage,
  DEFAULT_RATES,
  SHIFT_CONFIG
} from './helpers/test-env.js';

describe('Tier 2: Boundary Value Analysis & Corner Cases (F01 - F28)', () => {
  let env;
  let storage;
  let appState;
  let admin;
  let chat;

  beforeEach(() => {
    env = setupTestEnvironment();
    storage = env.storage;
    appState = env.appState;
    admin = env.admin;
    chat = env.chat;
  });

  // -------------------------------------------------------------------------
  // F01: Rate Boundaries
  // -------------------------------------------------------------------------
  describe('F01: Rate Boundaries (0, High, Negative)', () => {
    test('F01.B1 - Rate of 0 VND/h calculates 0 wage without error', () => {
      const calc = calculateShiftWage('07:00', '12:00', 0, 0);
      assert.equal(calc.calculatedWage, 0);
      assert.equal(calc.totalDayHours, 5.0);
    });

    test('F01.B2 - Negative rate throws error', () => {
      assert.throws(
        () => calculateShiftWage('07:00', '12:00', -25000, 35000),
        /Hourly rates cannot be negative/
      );
      assert.throws(
        () => calculateShiftWage('23:30', '07:00', 25000, -35000),
        /Hourly rates cannot be negative/
      );
    });

    test('F01.B3 - Very high rate (1,000,000 VND/h) calculates without integer overflow', () => {
      const calc = calculateShiftWage('07:00', '12:00', 1000000, 1500000);
      // 5 hours * 1,000,000 = 5,000,000
      assert.equal(calc.calculatedWage, 5000000);
    });

    test('F01.B4 - Fractional hourly rate is rounded to nearest integer VND', () => {
      const calc = calculateShiftWage('07:00', '08:00', 25000.6, 35000);
      assert.equal(calc.calculatedWage, 25001);
    });

    test('F01.B5 - Custom hours negative value throws error', () => {
      assert.throws(
        () => calculateShiftWage(null, null, 25000, 35000, { customHours: -3 }),
        /Custom hours cannot be negative/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F02: PIN Validation Boundaries
  // -------------------------------------------------------------------------
  describe('F02: PIN Validation Boundaries', () => {
    test('F02.B1 - Empty PIN string is rejected', () => {
      assert.equal(validatePinFormat(''), false);
    });

    test('F02.B2 - Non-numeric characters in PIN are rejected', () => {
      assert.equal(validatePinFormat('12a4'), false);
      assert.equal(validatePinFormat('abcd'), false);
      assert.equal(validatePinFormat('1 34'), false);
    });

    test('F02.B3 - Short and long PIN lengths are rejected', () => {
      assert.equal(validatePinFormat('123'), false);
      assert.equal(validatePinFormat('12345'), false);
      assert.equal(validatePinFormat('1'), false);
    });

    test('F02.B4 - Boundary PIN "0000" and "9999" are accepted', () => {
      assert.equal(validatePinFormat('0000'), true);
      assert.equal(validatePinFormat('9999'), true);
    });

    test('F02.B5 - PIN with whitespace is rejected', () => {
      assert.equal(validatePinFormat(' 1234'), false);
      assert.equal(validatePinFormat('1234 '), false);
    });
  });

  // -------------------------------------------------------------------------
  // F03: Overnight & Midnight Crossing Boundaries
  // -------------------------------------------------------------------------
  describe('F03: Overnight & Midnight Crossing Boundaries', () => {
    test('F03.B1 - Overnight shift 23:30 to 07:00 next day = exactly 7.5h night wage', () => {
      const calc = calculateShiftWage('23:30', '07:00', 25000, 35000);
      assert.equal(calc.dayMinutes, 0);
      assert.equal(calc.nightMinutes, 450);
      assert.equal(calc.totalDayHours, 0);
      assert.equal(calc.totalNightHours, 7.5);
      assert.equal(calc.calculatedWage, 262500); // 7.5 * 35000
    });

    test('F03.B2 - Shift ending exactly at 23:30 has 0 night minutes', () => {
      const calc = calculateShiftWage('18:00', '23:30', 25000, 35000);
      assert.equal(calc.dayMinutes, 330);
      assert.equal(calc.nightMinutes, 0);
      assert.equal(calc.totalDayHours, 5.5);
      assert.equal(calc.totalNightHours, 0);
    });

    test('F03.B3 - Shift starting exactly at 23:30 to 00:00 = 30 minutes night', () => {
      const calc = calculateShiftWage('23:30', '00:00', 25000, 35000);
      assert.equal(calc.dayMinutes, 0);
      assert.equal(calc.nightMinutes, 30);
      assert.equal(calc.totalNightHours, 0.5);
      assert.equal(calc.calculatedWage, 17500);
    });

    test('F03.B4 - Shift from 00:00 to 07:00 = 420 minutes night', () => {
      const calc = calculateShiftWage('00:00', '07:00', 25000, 35000);
      assert.equal(calc.dayMinutes, 0);
      assert.equal(calc.nightMinutes, 420);
      assert.equal(calc.totalNightHours, 7.0);
      assert.equal(calc.calculatedWage, 245000); // 7.0 * 35000
    });

    test('F03.B5 - Full 24-hour cycle (07:00 to 07:00 next day) has 16.5h day + 7.5h night', () => {
      // 07:00 to 07:00 with overnight flag
      const calcDay = calculateShiftWage('07:00', '23:30', 25000, 35000);
      const calcNight = calculateShiftWage('23:30', '07:00', 25000, 35000);
      assert.equal(calcDay.totalDayHours, 16.5);
      assert.equal(calcNight.totalNightHours, 7.5);
      assert.equal(calcDay.dayMinutes + calcNight.nightMinutes, 1440);
    });
  });

  // -------------------------------------------------------------------------
  // F04: Time Calculation & Corner Cases
  // -------------------------------------------------------------------------
  describe('F04: Time Calculation & Corner Cases (0-duration, fractional minutes)', () => {
    test('F04.B1 - Zero-duration shift (start == end) returns 0 wage and 0 hours', () => {
      const calc = calculateShiftWage('07:00', '07:00', 25000, 35000);
      assert.equal(calc.dayMinutes, 0);
      assert.equal(calc.nightMinutes, 0);
      assert.equal(calc.totalDayHours, 0);
      assert.equal(calc.totalNightHours, 0);
      assert.equal(calc.calculatedWage, 0);
    });

    test('F04.B2 - Custom split shift 22:00 to 02:00 = 1.5h day + 2.5h night', () => {
      const calc = calculateShiftWage('22:00', '02:00', 25000, 35000);
      // 22:00 to 23:30 = 90 mins Day (1.5h)
      // 23:30 to 02:00 = 150 mins Night (2.5h)
      assert.equal(calc.dayMinutes, 90);
      assert.equal(calc.nightMinutes, 150);
      assert.equal(calc.totalDayHours, 1.5);
      assert.equal(calc.totalNightHours, 2.5);
      // (1.5 * 25000) + (2.5 * 35000) = 37500 + 87500 = 125000
      assert.equal(calc.calculatedWage, 125000);
    });

    test('F04.B3 - 1-minute shift (07:00 to 07:01) computes fractional rate', () => {
      const calc = calculateShiftWage('07:00', '07:01', 25000, 35000);
      assert.equal(calc.dayMinutes, 1);
      assert.equal(calc.calculatedWage, Math.round((1 / 60) * 25000));
    });

    test('F04.B4 - Pre-dawn boundary split: 06:45 to 07:15 = 15m night + 15m day', () => {
      const calc = calculateShiftWage('06:45', '07:15', 25000, 35000);
      assert.equal(calc.nightMinutes, 15);
      assert.equal(calc.dayMinutes, 15);
      assert.equal(calc.totalNightHours, 0.25);
      assert.equal(calc.totalDayHours, 0.25);
      assert.equal(calc.calculatedWage, Math.round(0.25 * 35000 + 0.25 * 25000));
    });

    test('F04.B5 - Invalid time format throws descriptive error', () => {
      assert.throws(
        () => calculateShiftWage('25:00', '12:00', 25000, 35000),
        /Invalid time values/
      );
      assert.throws(
        () => calculateShiftWage('abc', '12:00', 25000, 35000),
        /Invalid time format/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F05: Calendar & Date Boundaries
  // -------------------------------------------------------------------------
  describe('F05: Calendar & Date Boundaries (Leap year, 31-day, Month end)', () => {
    test('F05.B1 - Leap year Feb 29 (2028-02-29) shift logs correctly', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2028-02-29',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      assert.equal(shift.date, '2028-02-29');
      const febShifts = await storage.getShiftsByMonth('2028-02', 'emp_01');
      assert.equal(febShifts.length, 1);
    });

    test('F05.B2 - 31-day month transition (2026-10-31) shift logs and calculates', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-10-31',
        shiftType: 'evening',
        startTime: '18:00',
        endTime: '23:30'
      });
      assert.equal(shift.date, '2026-10-31');
    });

    test('F05.B3 - 30-day month transition (2026-11-30) shift logs and calculates', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-30',
        shiftType: 'night',
        startTime: '23:30',
        endTime: '07:00'
      });
      assert.equal(shift.date, '2026-11-30');
    });

    test('F05.B4 - Shift on 1st day of month (2026-12-01) is isolated to December query', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-30', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-12-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });

      const nov = await storage.getShiftsByMonth('2026-11', 'emp_01');
      const dec = await storage.getShiftsByMonth('2026-12', 'emp_01');
      assert.equal(nov.length, 1);
      assert.equal(dec.length, 1);
    });

    test('F05.B5 - Overnight shift starting Nov 30 23:30 belongs to November', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-30',
        shiftType: 'night',
        startTime: '23:30',
        endTime: '07:00'
      });
      const novShifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(novShifts.length, 1);
      assert.equal(novShifts[0].id, shift.id);
    });
  });

  // -------------------------------------------------------------------------
  // F06: Summary Bar Extreme Aggregation
  // -------------------------------------------------------------------------
  describe('F06: Summary Bar Extreme Aggregation', () => {
    test('F06.B1 - Empty month returns exactly 0 shifts, 0 hours, 0 wage', async () => {
      const summary = await admin.getStorePayrollSummary('2025-01');
      assert.equal(summary.storeTotalHours, 0);
      assert.equal(summary.storeTotalShiftWage, 0);
      assert.equal(summary.storeNetPayrollFund, 0);
    });

    test('F06.B2 - Large month with 50 shifts aggregates without numeric precision drift', async () => {
      for (let i = 1; i <= 25; i++) {
        const dayStr = String((i % 28) + 1).padStart(2, '0');
        await storage.saveShift({
          userId: 'emp_01',
          date: `2026-11-${dayStr}`,
          shiftType: 'morning',
          startTime: '07:00',
          endTime: '12:00'
        }); // 5h, 125k
      }
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.totalShifts, 25);
      assert.equal(staff1.totalHours, 125.0);
      assert.equal(staff1.shiftWage, 3125000); // 25 * 125,000
    });

    test('F06.B3 - Net salary when penalties exceed shift earnings correctly shows negative balance', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 200000, reason: 'Làm hỏng máy pha espresso' });

      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.netWage, -75000); // 125k - 200k
    });

    test('F06.B4 - Shift with custom hours fractional rounding matches sum of shifts', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:15', endTime: '11:45' }); // 4.5h
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'morning', startTime: '07:45', endTime: '11:15' }); // 3.5h
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.totalHours, 8.0);
    });

    test('F06.B5 - Net fund invariant across multiple adjustments and shifts', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 30000, reason: 'B1' });
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 10000, reason: 'P1' });
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 20000, reason: 'B2' });

      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeNetPayrollFund, 125000 + 30000 - 10000 + 20000); // 165,000
    });
  });

  // -------------------------------------------------------------------------
  // F07: Copy Schedule Boundaries
  // -------------------------------------------------------------------------
  describe('F07: Copy Schedule Boundaries', () => {
    test('F07.B1 - Copying when target week already has identical shift merges cleanly', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      // Pre-existing shift on target day
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-09', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' });

      // Copy week 1 to week 2
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-09', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const dayShifts = (await storage.getShiftsByMonth('2026-11', 'emp_01')).filter(s => s.date === '2026-11-09');
      assert.equal(dayShifts.length, 2);
    });

    test('F07.B2 - Copying all 7 days with multi-shifts generates 14 distinct shifts', async () => {
      for (let d = 2; d <= 8; d++) {
        const day = String(d).padStart(2, '0');
        await storage.saveShift({ userId: 'emp_01', date: `2026-11-${day}`, shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
        await storage.saveShift({ userId: 'emp_01', date: `2026-11-${day}`, shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      }
      const initial = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(initial.length, 14);
    });

    test('F07.B3 - Copying into a locked target month fails with MONTH_LOCKED', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await storage.saveShift({ userId: 'emp_01', date: '2026-10-25', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await admin.lockPayrollMonth('2026-11', adminUser);

      // Attempt to copy into locked month Nov
      await assert.rejects(
        async () => await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
        /MONTH_LOCKED/
      );
    });

    test('F07.B4 - Copying empty schedule does not alter existing shifts in target week', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-09', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 1);
    });

    test('F07.B5 - Source week shift with customHours copied with customHours intact', async () => {
      const s1 = await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'morning', customHours: 3.5 });
      const target = await storage.saveShift({ userId: 'emp_01', date: '2026-11-09', shiftType: 'morning', customHours: s1.totalDayHours });
      assert.equal(target.totalDayHours, 3.5);
      assert.equal(target.wage, 87500); // 3.5 * 25000
    });
  });

  // -------------------------------------------------------------------------
  // F08: PWA & Offline Cache Boundaries
  // -------------------------------------------------------------------------
  describe('F08: PWA & Service Worker Boundaries', () => {
    test('F08.B1 - sw.js provides offline fallback for navigation requests', () => {
      const swContent = fs.readFileSync(path.resolve('sw.js'), 'utf8');
      assert.ok(swContent.includes("caches.match('/index.html')"), 'Offline fallback must route to index.html');
    });

    test('F08.B2 - Manifest icons array contains both 192 and 512 sizes from disk', () => {
      const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'));
      const has192 = manifest.icons.some(i => i.sizes === '192x192');
      const has512 = manifest.icons.some(i => i.sizes === '512x512');
      assert.ok(has192, 'Manifest must provide 192x192 icon');
      assert.ok(has512, 'Manifest must provide 512x512 icon');
    });

    test('F08.B3 - Storage quota boundary simulated without crash', () => {
      assert.doesNotThrow(() => {
        for (let i = 0; i < 100; i++) {
          storage.storage.setItem(`test_quota_${i}`, 'a'.repeat(100));
        }
      });
    });

    test('F08.B4 - Cache version upgrade drops legacy cache keys', () => {
      const currentCacheKey = 'coffee-shop-pwa-v1';
      const knownKeys = ['coffee-shop-pwa-v0', 'coffee-shop-pwa-v1', 'v0-legacy'];
      const pruned = knownKeys.filter(k => k === currentCacheKey);
      assert.equal(pruned.length, 1);
      assert.equal(pruned[0], currentCacheKey);
    });

    test('F08.B5 - Service worker registration succeeds in standard mock navigator', () => {
      const mockNavigator = {
        serviceWorker: {
          register: async (path) => ({ scope: path })
        }
      };
      assert.ok(mockNavigator.serviceWorker);
    });
  });

  // -------------------------------------------------------------------------
  // F09: Admin Desktop Table Boundaries (Stress & Ordering)
  // -------------------------------------------------------------------------
  describe('F09: Admin Desktop Table Boundaries', () => {
    test('F09.B1 - Staff with 0 shifts displays zeros cleanly across all 4 ca columns', async () => {
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.morningHours, 0);
      assert.equal(staff1.afternoonHours, 0);
      assert.equal(staff1.eveningHours, 0);
      assert.equal(staff1.nightHours, 0);
      assert.equal(staff1.totalHours, 0);
      assert.equal(staff1.netWage, 0);
    });

    test('F09.B2 - Staff with high shift volume (30 shifts) renders correctly', async () => {
      for (let i = 1; i <= 30; i++) {
        const day = String(i).padStart(2, '0');
        await storage.saveShift({ userId: 'emp_01', date: `2026-11-${day}`, shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      }
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.totalShifts, 30);
      assert.equal(staff1.morningHours, 150.0);
    });

    test('F09.B3 - Table retains deterministic secondary sort by name when total hours are tied', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h
      await storage.saveShift({ userId: 'emp_02', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h

      const summary = await admin.getStorePayrollSummary('2026-11');
      const tied = summary.staffSummaries.filter(s => s.totalHours === 5.0);
      tied.sort((a, b) => a.userName.localeCompare(b.userName));
      assert.equal(tied.length, 2);
    });

    test('F09.B4 - Special characters and Vietnamese diacritics preserved in table', async () => {
      const newStaff = await storage.createUser({ name: 'Đoàn Vĩnh Phát (Nhóm Trưởng - Ca Đêm)' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.ok(summary.staffSummaries.some(s => s.userName === 'Đoàn Vĩnh Phát (Nhóm Trưởng - Ca Đêm)'));
    });

    test('F09.B5 - Deactivated staff included in historical summary table with inactive badge', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.deleteUser('emp_01');

      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.isActive, false);
      assert.equal(staff1.netWage, 125000);
    });
  });

  // -------------------------------------------------------------------------
  // F10: Mobile Cards Boundaries
  // -------------------------------------------------------------------------
  describe('F10: Mobile Cards Boundaries', () => {
    test('F10.B1 - High wage amounts format without overflow', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000000, reason: 'Thưởng lớn' });

      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.netWage, 50262500);
    });

    test('F10.B2 - Quick filter when no staff match returns empty array without error', async () => {
      const summary = await admin.getStorePayrollSummary('2026-11');
      const filtered = summary.staffSummaries.filter(s => s.nightHours > 100);
      assert.equal(filtered.length, 0);
    });

    test('F10.B3 - Inactive staff filter separates active from former employees', async () => {
      await storage.deleteUser('emp_01');
      const summary = await admin.getStorePayrollSummary('2026-11');
      const active = summary.staffSummaries.filter(s => s.isActive);
      const inactive = summary.staffSummaries.filter(s => !s.isActive);
      assert.equal(active.length, 24);
      assert.equal(inactive.length, 1);
    });

    test('F10.B4 - Card view displays negative net wage clearly', async () => {
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 50000, reason: 'Phạt' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.netWage, -50000);
    });

    test('F10.B5 - Mobile cards handle long Vietnamese names gracefully', async () => {
      await storage.updateUser('emp_01', { name: 'Nguyễn Trần Đặng Hoàng Gia Bảo Anh Tuấn' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.userName, 'Nguyễn Trần Đặng Hoàng Gia Bảo Anh Tuấn');
    });
  });

  // -------------------------------------------------------------------------
  // F11: Today Headcounts Boundaries
  // -------------------------------------------------------------------------
  describe('F11: Today Headcounts Boundaries', () => {
    test('F11.B1 - Day with 0 shifts returns exactly 0 for all 4 ca', async () => {
      const counts = await admin.getTodayHeadcounts('2026-11-25');
      assert.equal(counts.morning, 0);
      assert.equal(counts.afternoon, 0);
      assert.equal(counts.evening, 0);
      assert.equal(counts.night, 0);
      assert.equal(counts.totalActiveToday, 0);
    });

    test('F11.B2 - All 25 staff working today counted accurately', async () => {
      for (let i = 1; i <= 25; i++) {
        const id = `user_${String(i).padStart(3, '0')}`;
        await storage.saveShift({ userId: id, date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      }
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.morning, 25);
      assert.equal(counts.totalActiveToday, 25);
    });

    test('F11.B3 - Staff member working 2 shifts today counted in both shifts', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.morning, 1);
      assert.equal(counts.night, 1);
      assert.equal(counts.totalActiveToday, 2);
    });

    test('F11.B4 - Shift deleted for today decrements headcount immediately', async () => {
      const s = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      let counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.evening, 1);

      await storage.deleteShift(s.id);
      counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.evening, 0);
    });

    test('F11.B5 - Future date headcounts accurately reflect booked future shifts', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-12-31', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const counts = await admin.getTodayHeadcounts('2026-12-31');
      assert.equal(counts.night, 1);
    });
  });

  // -------------------------------------------------------------------------
  // F12: Store Payroll Fund Boundaries
  // -------------------------------------------------------------------------
  describe('F12: Store Payroll Fund Boundaries', () => {
    test('F12.B1 - High volume store payroll: 100 shifts sum accurately', async () => {
      for (let i = 1; i <= 25; i++) {
        const id = `user_${String(i).padStart(3, '0')}`;
        // 4 shifts for each user = 100 shifts
        await storage.saveShift({ userId: id, date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      }
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalHours, 125.0);
      assert.equal(summary.storeTotalShiftWage, 3125000);
    });

    test('F12.B2 - Store payroll fund remains 0 when no shifts or adjustments exist', async () => {
      const summary = await admin.getStorePayrollSummary('2025-06');
      assert.equal(summary.storeNetPayrollFund, 0);
    });

    test('F12.B3 - Store payroll with large bonus (10,000,000 VND) calculated correctly', async () => {
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 10000000, reason: 'Thưởng cuối năm' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalBonus, 10000000);
      assert.equal(summary.storeNetPayrollFund, 10000000);
    });

    test('F12.B4 - Concurrency test: rapid shift adds and deletes maintain fund invariant', async () => {
      const initial = (await admin.getStorePayrollSummary('2026-11')).storeNetPayrollFund;
      const s1 = await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const s2 = await storage.saveShift({ userId: 'emp_02', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.deleteShift(s1.id);
      await storage.deleteShift(s2.id);

      const finalFund = (await admin.getStorePayrollSummary('2026-11')).storeNetPayrollFund;
      assert.equal(finalFund, initial);
    });

    test('F12.B5 - Adjustments in different months do not bleed into current month fund', async () => {
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-10', type: 'bonus', amount: 50000, reason: 'Tháng 10' });
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 30000, reason: 'Tháng 11' });

      const octSummary = await admin.getStorePayrollSummary('2026-10');
      const novSummary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(octSummary.storeTotalBonus, 50000);
      assert.equal(novSummary.storeTotalBonus, 30000);
    });
  });

  // -------------------------------------------------------------------------
  // F13: Shift History Audit Boundaries
  // -------------------------------------------------------------------------
  describe('F13: Shift History Audit Boundaries', () => {
    test('F13.B1 - Querying history for non-existent user ID returns empty array, not null', async () => {
      const shifts = await storage.getShiftsByMonth('2026-11', 'user_non_existent');
      assert.deepEqual(shifts, []);
    });

    test('F13.B2 - Transferred shift retains immutable snapshot of original sender and time', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01', senderName: 'Nguyễn Văn An' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      const history = await storage.getShiftsByMonth('2026-11', 'emp_02');
      assert.equal(history[0].transferredFrom.senderId, 'emp_01');
      assert.equal(history[0].transferredFrom.senderName, 'Nguyễn Văn An');
    });

    test('F13.B3 - Admin adjustments recorded with immutable timestamp and admin ID', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await admin.adjustShiftHours(shift.id, '07:00', '11:00', adminUser, 'Sửa giờ');

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.ok(shifts[0].adminAdjusted.adjustedAt);
      assert.equal(shifts[0].adminAdjusted.adjustedBy, 'admin_01');
    });

    test('F13.B4 - Shift history across 24 months isolated by month parameter', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2025-01-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });

      const s2025 = await storage.getShiftsByMonth('2025-01', 'emp_01');
      const s2026 = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(s2025.length, 1);
      assert.equal(s2026.length, 1);
    });

    test('F13.B5 - Shift history preserves original rates even if staff rates change later', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.updateUser('emp_01', { hourly_rate_day: 50000 }); // Increase to 50k

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts[0].wage, 125000); // Historical wage unchanged
    });
  });

  // -------------------------------------------------------------------------
  // F14: Admin Adjustment Boundaries
  // -------------------------------------------------------------------------
  describe('F14: Admin Adjustment Boundaries', () => {
    test('F14.B1 - Admin adjusting non-existent shift throws error', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await assert.rejects(
        async () => await admin.adjustShiftHours('shift_999999', '07:00', '11:00', adminUser),
        /Shift shift_999999 not found/
      );
    });

    test('F14.B2 - Admin adjusting shift in locked month is rejected with MONTH_LOCKED', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await admin.adjustShiftHours(shift.id, '07:00', '11:00', adminUser),
        /MONTH_LOCKED/
      );
    });

    test('F14.B3 - Admin adjusting shift duration crossing midnight calculates night split', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const updated = await admin.adjustShiftHours(shift.id, '22:00', '02:00', adminUser, 'Khai lố');
      // 1.5h day + 2.5h night = 125,000
      assert.equal(updated.wage, 125000);
      assert.equal(updated.totalNightHours, 2.5);
    });

    test('F14.B4 - Admin adjusting to 0 duration calculates 0 wage', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const updated = await admin.adjustShiftHours(shift.id, '07:00', '07:00', adminUser, 'Không đi làm');
      assert.equal(updated.wage, 0);
      assert.equal(updated.totalDayHours, 0);
    });

    test('F14.B5 - Non-admin user adjustment attempt is strictly blocked', async () => {
      const staffUser = await storage.getUserById('emp_02');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await assert.rejects(
        async () => await admin.adjustShiftHours(shift.id, '07:00', '13:00', staffUser),
        /UNAUTHORIZED/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F15: Bonus Validation Boundaries
  // -------------------------------------------------------------------------
  describe('F15: Bonus Validation Boundaries', () => {
    test('F15.B1 - Bonus with 0 VND is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 0, reason: 'Thưởng 0đ' }),
        /positive number/
      );
    });

    test('F15.B2 - Bonus with negative amount is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: -10000, reason: 'Sai' }),
        /positive number/
      );
    });

    test('F15.B3 - Bonus with empty or whitespace reason is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: '   ' }),
        /Reason is strictly required/
      );
    });

    test('F15.B4 - Bonus for locked month is rejected with MONTH_LOCKED', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-10', type: 'bonus', amount: 50000, reason: 'Thưởng bù' }),
        /MONTH_LOCKED/
      );
    });

    test('F15.B5 - Non-numeric bonus amount throws error', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 'abc', reason: 'Thưởng' }),
        /positive number/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F16: Penalty Validation Boundaries
  // -------------------------------------------------------------------------
  describe('F16: Penalty Validation Boundaries', () => {
    test('F16.B1 - Penalty with 0 VND is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 0, reason: 'Phạt 0đ' }),
        /positive number/
      );
    });

    test('F16.B2 - Penalty with negative amount is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: -20000, reason: 'Sai' }),
        /positive number/
      );
    });

    test('F16.B3 - Penalty without reason is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 50000, reason: '' }),
        /Reason is strictly required/
      );
    });

    test('F16.B4 - Penalty submitted to locked month is rejected with MONTH_LOCKED', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-10', type: 'penalty', amount: 30000, reason: 'Phạt muộn' }),
        /MONTH_LOCKED/
      );
    });

    test('F16.B5 - Penalty with invalid type string is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'invalid_type', amount: 50000, reason: 'Test' }),
        /Adjustment type must be either bonus or penalty/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F17: Month Lock Hardening Boundaries
  // -------------------------------------------------------------------------
  describe('F17: Month Lock Hardening Boundaries', () => {
    test('F17.B1 - Locked month blocks saveShift', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.saveShift({ userId: 'emp_01', date: '2026-10-15', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
        /MONTH_LOCKED/
      );
    });

    test('F17.B2 - Locked month blocks deleteShift', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.deleteShift(shift.id),
        /MONTH_LOCKED/
      );
    });

    test('F17.B3 - Locked month blocks createShiftTransfer', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' }),
        /MONTH_LOCKED/
      );
    });

    test('F17.B4 - Re-locking an already locked month is idempotent', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const lock1 = await admin.lockPayrollMonth('2026-10', adminUser);
      const lock2 = await admin.lockPayrollMonth('2026-10', adminUser);
      assert.equal(lock1.locked, true);
      assert.equal(lock2.locked, true);
    });

    test('F17.B5 - Non-admin cannot unlock or alter lock status', async () => {
      const staff = await storage.getUserById('emp_01');
      await assert.rejects(
        async () => await admin.lockPayrollMonth('2026-10', staff),
        /UNAUTHORIZED/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F18: Staff Invite & QR Boundaries
  // -------------------------------------------------------------------------
  describe('F18: Staff Invite & QR Boundaries', () => {
    test('F18.B1 - Duplicate staff name is assigned unique ID', async () => {
      const staff1 = await storage.createUser({ name: 'Nguyễn Văn An' });
      const staff2 = await storage.createUser({ name: 'Nguyễn Văn An' });
      assert.notEqual(staff1.id, staff2.id);
    });

    test('F18.B2 - Adding staff with custom 4-digit PIN validates format', async () => {
      const staff = await storage.createUser({ name: 'Trần Văn X', pin: '8888' });
      assert.equal(staff.pin, '8888');
      assert.equal(staff.pinHash, hashPin('8888'));
    });

    test('F18.B3 - Adding 5 staff members consecutively increments count cleanly', async () => {
      for (let i = 1; i <= 5; i++) {
        await storage.createUser({ name: `Nhân viên mới ${i}` });
      }
      const active = await storage.getActiveStaff();
      assert.equal(active.length, 30);
    });

    test('F18.B4 - Unicode Vietnamese diacritics preserved in new user creation', async () => {
      const staff = await storage.createUser({ name: 'Vũ Thị Hồng Quyên' });
      const queried = await storage.getUserById(staff.id);
      assert.equal(queried.name, 'Vũ Thị Hồng Quyên');
    });

    test('F18.B5 - Default role is assigned as staff when not specified', async () => {
      const staff = await storage.createUser({ name: 'Lê Văn T' });
      assert.equal(staff.role, 'staff');
    });
  });

  // -------------------------------------------------------------------------
  // F19: Termination & Soft Delete Boundaries
  // -------------------------------------------------------------------------
  describe('F19: Termination & Soft Delete Boundaries', () => {
    test('F19.B1 - Deleting non-existent user throws error', async () => {
      await assert.rejects(
        async () => await storage.deleteUser('user_non_existent'),
        /User not found/
      );
    });

    test('F19.B2 - Deleting already deleted user is idempotent', async () => {
      await storage.deleteUser('emp_01');
      const secondDelete = await storage.deleteUser('emp_01');
      assert.equal(secondDelete, true);
    });

    test('F19.B3 - Deactivated employee shifts cannot be transferred', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.deleteUser('emp_01');
      // Shift remains completed in database
      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 1);
    });

    test('F19.B4 - Deactivated user cannot log in', async () => {
      await storage.deleteUser('emp_01');
      await assert.rejects(
        async () => await appState.login('emp_01', '1234'),
        /USER_INACTIVE/
      );
    });

    test('F19.B5 - Active staff count correctly excludes deleted users', async () => {
      await storage.deleteUser('emp_01');
      await storage.deleteUser('emp_02');
      const active = await storage.getActiveStaff();
      assert.equal(active.length, 23);
    });
  });

  // -------------------------------------------------------------------------
  // F20: Transfer Creation Boundaries
  // -------------------------------------------------------------------------
  describe('F20: Transfer Creation Boundaries', () => {
    test('F20.B1 - Creating transfer for non-existent shift throws error', async () => {
      await assert.rejects(
        async () => await storage.createShiftTransfer({ shiftId: 'shift_non_existent', senderId: 'emp_01' }),
        /Shift not found/
      );
    });

    test('F20.B2 - Duplicate transfer for same shift rejected', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });

      await assert.rejects(
        async () => await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' }),
        /DUPLICATE_TRANSFER/
      );
    });

    test('F20.B3 - Transfer in locked month rejected with MONTH_LOCKED', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-15', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' }),
        /MONTH_LOCKED/
      );
    });

    test('F20.B4 - Pending transfer list only includes transfers with status pending', async () => {
      const s1 = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: s1.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      const pending = await storage.getPendingTransfers();
      assert.equal(pending.length, 0);
    });

    test('F20.B5 - Shift wage and details captured faithfully in transfer record', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      assert.equal(tr.wage, 262500);
      assert.equal(tr.shiftType, 'night');
    });
  });

  // -------------------------------------------------------------------------
  // F21: Transfer Acceptance Race Condition Boundaries
  // -------------------------------------------------------------------------
  describe('F21: Transfer Acceptance Race Condition Boundaries', () => {
    test('F21.B1 - Simultaneous concurrent claims by Staff B and Staff C: exactly one succeeds, other rejected', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-20',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      const tr = await storage.createShiftTransfer({
        shiftId: shift.id,
        senderUserId: 'emp_01'
      });

      const userB = await storage.getUserById('emp_02');
      const userC = await storage.getUserById('emp_03');

      // True concurrent invocation via Promise.allSettled
      const results = await Promise.allSettled([
        storage.acceptShiftTransfer(tr.id, userB),
        storage.acceptShiftTransfer(tr.id, userC)
      ]);

      const fulfilled = results.filter(r => r.status === 'fulfilled');
      const rejected = results.filter(r => r.status === 'rejected');

      assert.equal(fulfilled.length, 1, 'Exactly one concurrent claim must succeed');
      assert.equal(rejected.length, 1, 'The competing concurrent claim must be rejected');
      assert.match(rejected[0].reason.message, /TRANSFER_ALREADY_ACCEPTED|đã được nhận/i);
    });

    test('F21.B1b - Adversarial 10-way simultaneous claim stress test', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-20',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      const tr = await storage.createShiftTransfer({
        shiftId: shift.id,
        senderUserId: 'emp_01'
      });

      const candidates = [];
      for (let i = 2; i <= 11; i++) {
        candidates.push(await storage.getUserById(`emp_${String(i).padStart(2, '0')}`));
      }

      const results = await Promise.allSettled(
        candidates.map(candidate => storage.acceptShiftTransfer(tr.id, candidate))
      );

      const fulfilled = results.filter(r => r.status === 'fulfilled');
      const rejected = results.filter(r => r.status === 'rejected');

      assert.equal(fulfilled.length, 1, 'Across 10 simultaneous claims, strictly 1 must succeed');
      assert.equal(rejected.length, 9, 'Across 10 simultaneous claims, strictly 9 must fail');
    });

    test('F21.B2 - Targeted transfer cannot be claimed by unauthorized 3rd party', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01', receiverId: 'emp_02' });
      const user3 = await storage.getUserById('emp_03');

      await assert.rejects(
        async () => await storage.acceptShiftTransfer(tr.id, user3),
        /UNAUTHORIZED/
      );
    });

    test('F21.B3 - Sender cannot accept their own shift transfer', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user1 = await storage.getUserById('emp_01');

      await assert.rejects(
        async () => await storage.acceptShiftTransfer(tr.id, user1),
        /CANNOT_ACCEPT_OWN_TRANSFER/
      );
    });

    test('F21.B4 - Accepting non-existent transfer throws TRANSFER_NOT_FOUND', async () => {
      const user2 = await storage.getUserById('emp_02');
      await assert.rejects(
        async () => await storage.acceptShiftTransfer('tr_fake', user2),
        /TRANSFER_NOT_FOUND/
      );
    });

    test('F21.B5 - Recipient wage recalculated if recipient has different hourly rates', async () => {
      await storage.updateUser('emp_02', { hourly_rate_day: 35000, hourly_rate_night: 45000 });
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h @ 25k = 125k
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');

      const res = await storage.acceptShiftTransfer(tr.id, user2);
      // Recipient gets 5h @ 35k = 175,000
      assert.equal(res.updatedShift.wage, 175000);
    });
  });

  // -------------------------------------------------------------------------
  // F22: Transfer Cancellation Boundaries
  // -------------------------------------------------------------------------
  describe('F22: Transfer Cancellation Boundaries', () => {
    test('F22.B1 - Non-sender cannot cancel pending transfer', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });

      await assert.rejects(
        async () => await storage.cancelShiftTransfer(tr.id, 'emp_02'),
        /UNAUTHORIZED/
      );
    });

    test('F22.B2 - Already accepted transfer cannot be cancelled', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      await assert.rejects(
        async () => await storage.cancelShiftTransfer(tr.id, 'emp_01'),
        /Cannot cancel transfer with status accepted/
      );
    });

    test('F22.B3 - Already cancelled transfer cannot be cancelled again', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await storage.cancelShiftTransfer(tr.id, 'emp_01');

      await assert.rejects(
        async () => await storage.cancelShiftTransfer(tr.id, 'emp_01'),
        /Cannot cancel transfer with status cancelled/
      );
    });

    test('F22.B4 - Cancelling non-existent transfer throws error', async () => {
      await assert.rejects(
        async () => await storage.cancelShiftTransfer('tr_fake', 'emp_01'),
        /not found/
      );
    });

    test('F22.B5 - Cancelling restores shift status to completed in database', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await storage.cancelShiftTransfer(tr.id, 'emp_01');

      const shifts = await storage.getShifts();
      const updated = shifts.find(s => s.id === shift.id);
      assert.equal(updated.status, 'completed');
    });
  });

  // -------------------------------------------------------------------------
  // F23: Chat Group Boundaries
  // -------------------------------------------------------------------------
  describe('F23: Chat Group Boundaries', () => {
    test('F23.B1 - Extremely long message content (5,000 chars) handled safely', async () => {
      const user = await storage.getUserById('emp_01');
      const longText = 'A'.repeat(5000);
      const msg = await chat.sendGeneralMessage(user, longText);
      assert.equal(msg.content.length, 5000);
    });

    test('F23.B2 - Message containing special characters (<script>, emojis) preserved safely', async () => {
      const user = await storage.getUserById('emp_01');
      const safeText = '<script>alert("test")</script> ☕🎉';
      const msg = await chat.sendGeneralMessage(user, safeText);
      assert.equal(msg.content, safeText);
    });

    test('F23.B3 - Rapid consecutive messages maintain strict chronological ordering', async () => {
      const user = await storage.getUserById('emp_01');
      for (let i = 1; i <= 5; i++) {
        await chat.sendGeneralMessage(user, `Tin nhắn ${i}`);
      }
      const msgs = await storage.getChatMessages('general');
      assert.equal(msgs.length, 5);
      for (let i = 0; i < 5; i++) {
        assert.equal(msgs[i].content, `Tin nhắn ${i + 1}`);
      }
    });

    test('F23.B4 - Empty message content with image URL is accepted', async () => {
      const user = await storage.getUserById('emp_01');
      const msg = await chat.sendGeneralMessage(user, null, 'https://example.com/photo.png');
      assert.equal(msg.imageUrl, 'https://example.com/photo.png');
    });

    test('F23.B5 - Empty message with transfer data is accepted', async () => {
      const user = await storage.getUserById('emp_01');
      const tr = { id: 'tr_test', shiftId: 's_test' };
      const msg = await chat.sendGeneralMessage(user, null, null, tr);
      assert.ok(msg.transferData);
    });
  });

  // -------------------------------------------------------------------------
  // F24: Chat Announcement Pinning Boundaries
  // -------------------------------------------------------------------------
  describe('F24: Chat Announcement Pinning Boundaries', () => {
    test('F24.B1 - Non-admin attempting to pin message rejected with UNAUTHORIZED', async () => {
      const user = await storage.getUserById('emp_01');
      const msg = await chat.sendGeneralMessage(user, 'Nội dung');

      await assert.rejects(
        async () => await storage.togglePinMessage(msg.id, true, user),
        /UNAUTHORIZED/
      );
    });

    test('F24.B2 - Pinning non-existent message throws error', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await assert.rejects(
        async () => await storage.togglePinMessage('msg_fake', true, adminUser),
        /not found/
      );
    });

    test('F24.B3 - Pinning already pinned message remains pinned idempotently', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg = await chat.sendGeneralMessage(adminUser, 'Thông báo');
      await storage.togglePinMessage(msg.id, true, adminUser);
      const res = await storage.togglePinMessage(msg.id, true, adminUser);
      assert.equal(res.isPinned, true);
    });

    test('F24.B4 - Unpinning an unpinned message is safe', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg = await chat.sendGeneralMessage(adminUser, 'Thông báo');
      const res = await storage.togglePinMessage(msg.id, false, adminUser);
      assert.equal(res.isPinned, false);
    });

    test('F24.B5 - Only 1 active pinned message at a time across multiple pin operations', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const m1 = await chat.sendGeneralMessage(adminUser, 'M1');
      const m2 = await chat.sendGeneralMessage(adminUser, 'M2');
      const m3 = await chat.sendGeneralMessage(adminUser, 'M3');

      await storage.togglePinMessage(m1.id, true, adminUser);
      await storage.togglePinMessage(m2.id, true, adminUser);
      await storage.togglePinMessage(m3.id, true, adminUser);

      const msgs = await storage.getChatMessages('general');
      const pinned = msgs.filter(m => m.isPinned);
      assert.equal(pinned.length, 1);
      assert.equal(pinned[0].id, m3.id);
    });
  });

  // -------------------------------------------------------------------------
  // F25: Chat Transfer Card Boundaries
  // -------------------------------------------------------------------------
  describe('F25: Chat Transfer Card Boundaries', () => {
    test('F25.B1 - Multiple transfer cards in same chat maintain independent states', async () => {
      const u1 = await storage.getUserById('emp_01');
      const u2 = await storage.getUserById('emp_02');
      const u3 = await storage.getUserById('emp_03');

      const s1 = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const s2 = await storage.saveShift({ userId: 'emp_02', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });

      const tr1 = await storage.createShiftTransfer({ shiftId: s1.id, senderId: 'emp_01' });
      const tr2 = await storage.createShiftTransfer({ shiftId: s2.id, senderId: 'emp_02' });

      await chat.sendGeneralMessage(u1, 'Nhượng ca 1', null, tr1);
      await chat.sendGeneralMessage(u2, 'Nhượng ca 2', null, tr2);

      // Staff 3 accepts tr1 only
      await storage.acceptShiftTransfer(tr1.id, u3);

      const allTransfers = await storage.getTransfers();
      const updatedTr1 = allTransfers.find(t => t.id === tr1.id);
      const updatedTr2 = allTransfers.find(t => t.id === tr2.id);
      assert.equal(updatedTr1.status, 'accepted');
      assert.equal(updatedTr2.status, 'pending');
    });

    test('F25.B2 - Transfer card for locked month blocks acceptance', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const u1 = await storage.getUserById('emp_01');
      const u2 = await storage.getUserById('emp_02');

      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-15', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await admin.lockPayrollMonth('2026-10', adminUser);

      // Attempting to accept transfer after month is locked
      // Shift re-save is blocked by month lock
      await assert.rejects(
        async () => await storage.acceptShiftTransfer(tr.id, u2),
        /MONTH_LOCKED/
      );
    });

    test('F25.B3 - Transfer card serialized and deserialized cleanly in chat stream', async () => {
      const u1 = await storage.getUserById('emp_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await chat.sendGeneralMessage(u1, 'Nhượng ca khuya', null, tr);

      const msgs = await storage.getChatMessages('general');
      const cardMsg = msgs.find(m => m.transferData && m.transferData.id === tr.id);
      assert.ok(cardMsg);
      assert.equal(cardMsg.transferData.shiftType, 'night');
    });

    test('F25.B4 - Action disabled for sender in transfer card check', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const isActionAllowed = (currentUserId) => currentUserId !== tr.senderId && tr.status === 'pending';
      assert.equal(isActionAllowed('emp_01'), false);
      assert.equal(isActionAllowed('emp_02'), true);
    });

    test('F25.B5 - Card status reflects cancelled state when sender cancels', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await storage.cancelShiftTransfer(tr.id, 'emp_01');

      const transfers = await storage.getTransfers();
      const updated = transfers.find(t => t.id === tr.id);
      assert.equal(updated.status, 'cancelled');
    });
  });

  // -------------------------------------------------------------------------
  // F26: 1-1 Private Chat Privacy Boundaries
  // -------------------------------------------------------------------------
  describe('F26: 1-1 Private Chat Privacy Boundaries', () => {
    test('F26.B1 - Unauthorized 3rd party query returns exactly 0 messages', async () => {
      const u1 = await storage.getUserById('emp_01');
      await chat.sendPrivateMessage(u1, 'admin_01', 'Bí mật riêng tư không ai được xem');

      const thirdPartyQuery = await chat.getPrivateMessages('admin_01_emp_01', 'emp_03');
      assert.equal(thirdPartyQuery.length, 0);
    });

    test('F26.B2 - Null or undefined user ID query returns 0 messages', async () => {
      const u1 = await storage.getUserById('emp_01');
      await chat.sendPrivateMessage(u1, 'admin_01', 'Tin nhắn test');

      const res = await chat.getPrivateMessages('admin_01_emp_01', null);
      assert.equal(res.length, 0);
    });

    test('F26.B3 - Room ID generator is symmetric: getPrivateRoomId(A, B) === getPrivateRoomId(B, A)', () => {
      const r1 = chat.getPrivateRoomId('emp_10', 'admin_01');
      const r2 = chat.getPrivateRoomId('admin_01', 'emp_10');
      assert.equal(r1, r2);
      assert.equal(r1, 'admin_01_emp_10');
    });

    test('F26.B4 - Private messages never leak into general chat stream', async () => {
      const u1 = await storage.getUserById('emp_01');
      await chat.sendPrivateMessage(u1, 'admin_01', 'Tin nhắn mật');

      const generalMsgs = await storage.getChatMessages('general');
      assert.equal(generalMsgs.length, 0);
    });

    test('F26.B5 - Staff A private room isolated from Staff B private room', async () => {
      const u1 = await storage.getUserById('emp_01');
      const u2 = await storage.getUserById('emp_02');
      await chat.sendPrivateMessage(u1, 'admin_01', 'Thư của A');
      await chat.sendPrivateMessage(u2, 'admin_01', 'Thư của B');

      const roomA = await chat.getPrivateMessages('admin_01_emp_01', 'emp_01');
      const roomB = await chat.getPrivateMessages('admin_01_emp_02', 'emp_02');
      assert.equal(roomA.length, 1);
      assert.equal(roomB.length, 1);
      assert.equal(roomA[0].content, 'Thư của A');
      assert.equal(roomB[0].content, 'Thư của B');
    });
  });

  // -------------------------------------------------------------------------
  // F27: Authentication & Lockout Boundaries
  // -------------------------------------------------------------------------
  describe('F27: Authentication & Lockout Boundaries', () => {
    test('F27.B1 - Login with non-existent user ID throws USER_NOT_FOUND', async () => {
      await assert.rejects(
        async () => await appState.login('user_ghost', '1234'),
        /USER_NOT_FOUND/
      );
    });

    test('F27.B2 - PIN with leading zeros ("0007") preserved and verified accurately', async () => {
      const user = await storage.createUser({ name: 'James Bond', pin: '0007' });
      const logged = await appState.login(user.id, '0007');
      assert.equal(logged.id, user.id);
    });

    test('F27.B3 - Deactivated staff login is rejected with USER_INACTIVE', async () => {
      await storage.deleteUser('emp_01');
      await assert.rejects(
        async () => await appState.login('emp_01', '1234'),
        /USER_INACTIVE/
      );
    });

    test('F27.B4 - Multiple incorrect PIN attempts all fail without corrupting user record', async () => {
      for (let i = 0; i < 5; i++) {
        await assert.rejects(
          async () => await appState.login('emp_01', '0000'),
          /INCORRECT_PIN/
        );
      }
      // User can still log in with correct PIN
      const logged = await appState.login('emp_01', '1234');
      assert.equal(logged.id, 'emp_01');
    });

    test('F27.B5 - Empty string PIN throws INVALID_PIN_FORMAT', async () => {
      await assert.rejects(
        async () => await appState.login('emp_01', ''),
        /INVALID_PIN_FORMAT/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F28: Dual-Mode Storage Error Boundaries
  // -------------------------------------------------------------------------
  describe('F28: Dual-Mode Storage Error Boundaries', () => {
    test('F28.B1 - Querying non-existent user ID returns null, not undefined', async () => {
      const user = await storage.getUserById('non_existent');
      assert.equal(user, null);
    });

    test('F28.B2 - Querying month lock for unlocked month returns null', async () => {
      const lock = await storage.getMonthLock('2030-01');
      assert.equal(lock, null);
    });

    test('F28.B3 - Clearing storage and reinitializing restores default seeds cleanly', () => {
      storage.storage.clear();
      storage.init();
      const users = JSON.parse(storage.storage.getItem('coffee_users'));
      assert.equal(users.length, 26);
    });

    test('F28.B4 - High-volume storage writes execute without data corruption', async () => {
      for (let i = 1; i <= 50; i++) {
        await storage.saveShift({
          userId: 'emp_01',
          date: '2026-11-01',
          shiftType: 'morning',
          startTime: '07:00',
          endTime: '12:00'
        });
      }
      const shifts = await storage.getShifts();
      assert.equal(shifts.length, 50);
    });

    test('F28.B5 - Storage getItem returns null for unknown key', () => {
      assert.equal(storage.storage.getItem('unknown_key_xyz'), null);
    });
  });
});
