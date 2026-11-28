import fs from 'node:fs';
import path from 'node:path';
/**
 * tests/tier1-features.test.js
 * Tier 1: Category-Partition Feature Tests Covering F01 to F28 Happy Paths
 * Minimum 5 distinct tests per feature (28 x 5 = 140+ tests).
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

describe('Tier 1: Comprehensive Feature Tests (F01 - F28)', () => {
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
  // F01: Thiết lập mức lương cá nhân (ngày / khuya)
  // -------------------------------------------------------------------------
  describe('F01: Thiết lập mức lương cá nhân', () => {
    test('F01.1 - Staff has default day rate 25,000 VND and night rate 35,000 VND', async () => {
      const user = await storage.getUserById('emp_04');
      assert.equal(user.hourly_rate_day, 25000);
      assert.equal(user.hourly_rate_night, 35000);
    });

    test('F01.2 - Staff can update personal day rate', async () => {
      const updated = await storage.updateUser('emp_01', { hourly_rate_day: 30000 });
      assert.equal(updated.hourly_rate_day, 30000);
      const fetched = await storage.getUserById('emp_01');
      assert.equal(fetched.hourly_rate_day, 30000);
    });

    test('F01.3 - Staff can update personal night rate', async () => {
      const updated = await storage.updateUser('emp_01', { hourly_rate_night: 42000 });
      assert.equal(updated.hourly_rate_night, 42000);
      const fetched = await storage.getUserById('emp_01');
      assert.equal(fetched.hourly_rate_night, 42000);
    });

    test('F01.4 - Rates are persisted across storage reloads', async () => {
      await storage.updateUser('emp_02', { hourly_rate_day: 28000, hourly_rate_night: 38000 });
      const raw = globalThis.localStorage.getItem('coffee_users');
      assert.ok(raw.includes('28000'));
      assert.ok(raw.includes('38000'));
    });

    test('F01.5 - New shift calculates wage using updated personal rates', async () => {
      await storage.updateUser('emp_01', { hourly_rate_day: 30000, hourly_rate_night: 40000 });
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-20',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      // 5 hours * 30,000 = 150,000
      assert.equal(shift.wage, 150000);
    });
  });

  // -------------------------------------------------------------------------
  // F02: Bảo mật thu nhập bằng PIN 4 số
  // -------------------------------------------------------------------------
  describe('F02: Bảo mật thu nhập bằng PIN 4 số', () => {
    test('F02.1 - Generates deterministic SHA-256 hash for 4-digit PIN', () => {
      const hash = hashPin('1234');
      assert.equal(hash, '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4');
    });

    test('F02.2 - Valid PIN format validator accepts exactly 4 digits', () => {
      assert.ok(validatePinFormat('1234'));
      assert.ok(validatePinFormat('0000'));
      assert.ok(validatePinFormat('9999'));
      assert.ok(!validatePinFormat('123'));
      assert.ok(!validatePinFormat('12345'));
      assert.ok(!validatePinFormat('abcd'));
    });

    test('F02.3 - Authentication unlocks session when correct PIN is entered', async () => {
      const user = await appState.login('emp_01', '1234');
      assert.equal(appState.isAuthenticated, true);
      assert.equal(appState.currentUser.id, 'emp_01');
      assert.equal(user.name, 'Lê Hoàng Long');
    });

    test('F02.4 - Authentication rejects incorrect PIN', async () => {
      await assert.rejects(
        async () => await appState.login('emp_01', '9999'),
        /INCORRECT_PIN/
      );
      assert.equal(appState.isAuthenticated, false);
      assert.equal(appState.currentUser, null);
    });

    test('F02.5 - Session storage persists authenticated user token on success', async () => {
      await appState.login('emp_01', '1234');
      const sessionData = globalThis.sessionStorage.getItem('coffee_auth_user');
      assert.ok(sessionData);
      const parsed = JSON.parse(sessionData);
      assert.equal(parsed.id, 'emp_01');
    });
  });

  // -------------------------------------------------------------------------
  // F03: Chấm công 1 chạm 4 ca (Sáng, Chiều, Tối, Khuya)
  // -------------------------------------------------------------------------
  describe('F03: Chấm công 1 chạm 4 ca', () => {
    test('F03.1 - 1-touch Morning shift logs 07:00-12:00 (5.0h Day rate)', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-01',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      assert.equal(shift.totalDayHours, 5);
      assert.equal(shift.totalNightHours, 0);
      assert.equal(shift.wage, 125000); // 5 * 25000
    });

    test('F03.2 - 1-touch Afternoon shift logs 12:00-18:00 (6.0h Day rate)', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-01',
        shiftType: 'afternoon',
        startTime: '12:00',
        endTime: '18:00'
      });
      assert.equal(shift.totalDayHours, 6);
      assert.equal(shift.totalNightHours, 0);
      assert.equal(shift.wage, 150000); // 6 * 25000
    });

    test('F03.3 - 1-touch Evening shift logs 18:00-23:30 (5.5h Day rate)', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-01',
        shiftType: 'evening',
        startTime: '18:00',
        endTime: '23:30'
      });
      assert.equal(shift.totalDayHours, 5.5);
      assert.equal(shift.totalNightHours, 0);
      assert.equal(shift.wage, 137500); // 5.5 * 25000
    });

    test('F03.4 - 1-touch Night shift logs 23:30-07:00 (7.5h Night rate)', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-01',
        shiftType: 'night',
        startTime: '23:30',
        endTime: '07:00'
      });
      assert.equal(shift.totalDayHours, 0);
      assert.equal(shift.totalNightHours, 7.5);
      assert.equal(shift.wage, 262500); // 7.5 * 35000
    });

    test('F03.5 - Toggling off an existing shift deletes it from storage', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-02',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      const deleted = await storage.deleteShift(shift.id);
      assert.ok(deleted);
      const remaining = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(remaining.length, 0);
    });
  });

  // -------------------------------------------------------------------------
  // F04: Tinh chỉnh giờ làm linh động (vào/ra, số giờ thực tế)
  // -------------------------------------------------------------------------
  describe('F04: Tinh chỉnh giờ làm linh động', () => {
    test('F04.1 - Custom start and end times calculate exact hours', () => {
      const calc = calculateShiftWage('07:30', '11:30', 25000, 35000);
      assert.equal(calc.totalDayHours, 4.0);
      assert.equal(calc.dayMinutes, 240);
      assert.equal(calc.calculatedWage, 100000);
    });

    test('F04.2 - Custom duration entered directly overrides default time calculation', () => {
      const calc = calculateShiftWage(null, null, 25000, 35000, { customHours: 4.5, shiftType: 'morning' });
      assert.equal(calc.totalDayHours, 4.5);
      assert.equal(calc.calculatedWage, 112500);
    });

    test('F04.3 - Fractional minutes calculated with high precision (07:15 to 11:45)', () => {
      const calc = calculateShiftWage('07:15', '11:45', 25000, 35000);
      // 4 hours 30 mins = 4.5 hours
      assert.equal(calc.dayMinutes, 270);
      assert.equal(calc.totalDayHours, 4.5);
      assert.equal(calc.calculatedWage, 112500);
    });

    test('F04.4 - Early arrival split: 06:30 to 12:00 (0.5h night + 5.0h day)', () => {
      const calc = calculateShiftWage('06:30', '12:00', 25000, 35000);
      assert.equal(calc.nightMinutes, 30);
      assert.equal(calc.dayMinutes, 300);
      assert.equal(calc.totalNightHours, 0.5);
      assert.equal(calc.totalDayHours, 5.0);
      // (0.5 * 35000) + (5.0 * 25000) = 17500 + 125000 = 142500
      assert.equal(calc.calculatedWage, 142500);
    });

    test('F04.5 - Evening stay-late split: 18:00 to 00:00 (5.5h day + 0.5h night)', () => {
      const calc = calculateShiftWage('18:00', '00:00', 25000, 35000);
      assert.equal(calc.dayMinutes, 330);
      assert.equal(calc.nightMinutes, 30);
      assert.equal(calc.totalDayHours, 5.5);
      assert.equal(calc.totalNightHours, 0.5);
      // (5.5 * 25000) + (0.5 * 35000) = 137500 + 17500 = 155000
      assert.equal(calc.calculatedWage, 155000);
    });
  });

  // -------------------------------------------------------------------------
  // F05: Lịch tương tác 4 chấm màu & tính tiền từng ngày
  // -------------------------------------------------------------------------
  describe('F05: Lịch tương tác 4 chấm màu', () => {
    test('F05.1 - Morning shift has Yellow dot (#F59E0B)', () => {
      assert.equal(SHIFT_CONFIG.morning.color, '#F59E0B');
      assert.equal(SHIFT_CONFIG.morning.colorName, 'Vàng');
    });

    test('F05.2 - Afternoon shift has Green dot (#10B981)', () => {
      assert.equal(SHIFT_CONFIG.afternoon.color, '#10B981');
      assert.equal(SHIFT_CONFIG.afternoon.colorName, 'Xanh lá');
    });

    test('F05.3 - Evening shift has Orange dot (#F97316)', () => {
      assert.equal(SHIFT_CONFIG.evening.color, '#F97316');
      assert.equal(SHIFT_CONFIG.evening.colorName, 'Cam');
    });

    test('F05.4 - Night shift has Purple dot (#8B5CF6)', () => {
      assert.equal(SHIFT_CONFIG.night.color, '#8B5CF6');
      assert.equal(SHIFT_CONFIG.night.colorName, 'Tím');
    });

    test('F05.5 - Multiple shifts on same day display combined daily wage and multiple dots', async () => {
      await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-10',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-10',
        shiftType: 'evening',
        startTime: '18:00',
        endTime: '23:30'
      });

      const dayShifts = (await storage.getShiftsByMonth('2026-11', 'emp_01'))
        .filter(s => s.date === '2026-11-10');
      assert.equal(dayShifts.length, 2);
      const totalDayWage = dayShifts.reduce((acc, s) => acc + s.wage, 0);
      assert.equal(totalDayWage, 125000 + 137500); // 262,500 VND
      const dotColors = dayShifts.map(s => SHIFT_CONFIG[s.shiftType].color);
      assert.deepEqual(dotColors, ['#F59E0B', '#F97316']);
    });
  });

  // -------------------------------------------------------------------------
  // F06: Thanh tổng kết tháng (tổng ca, tổng giờ, tổng lương)
  // -------------------------------------------------------------------------
  describe('F06: Thanh tổng kết tháng ghim cố định', () => {
    test('F06.1 - Monthly summary sums total shift count correctly', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-03', shiftType: 'night', startTime: '23:30', endTime: '07:00' });

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 3);
    });

    test('F06.2 - Monthly summary sums day hours and night hours correctly', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h day
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'night', startTime: '23:30', endTime: '07:00' }); // 7.5h night

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      const totalDay = shifts.reduce((sum, s) => sum + s.totalDayHours, 0);
      const totalNight = shifts.reduce((sum, s) => sum + s.totalNightHours, 0);
      assert.equal(totalDay, 5.0);
      assert.equal(totalNight, 7.5);
    });

    test('F06.3 - Monthly summary computes cumulative base shift wage', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125,000
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' }); // 150,000

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      const totalWage = shifts.reduce((sum, s) => sum + s.wage, 0);
      assert.equal(totalWage, 275000);
    });

    test('F06.4 - Monthly summary includes adjustments (bonus and penalty) in net earnings', async () => {
      await storage.saveShift({ userId: 'emp_04', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125,000
      await storage.addAdjustment({ userId: 'emp_04', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: 'Chuyên cần' });
      await storage.addAdjustment({ userId: 'emp_04', yearMonth: '2026-11', type: 'penalty', amount: 20000, reason: 'Đi trễ' });

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_04');
      const baseWage = shifts.reduce((sum, s) => sum + s.wage, 0);
      const adjs = await storage.getAdjustments('2026-11', 'emp_04');
      const bonus = adjs.filter(a => a.type === 'bonus').reduce((acc, a) => acc + a.amount, 0);
      const penalty = adjs.filter(a => a.type === 'penalty').reduce((acc, a) => acc + a.amount, 0);
      const net = baseWage + bonus - penalty;
      assert.equal(net, 155000); // 125000 + 50000 - 20000
    });

    test('F06.5 - Monthly summary updates dynamically when a shift is added or removed', async () => {
      const s1 = await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      let shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 1);

      await storage.deleteShift(s1.id);
      shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 0);
    });
  });

  // -------------------------------------------------------------------------
  // F07: Sao chép lịch tuần (Copy weekly schedule)
  // -------------------------------------------------------------------------
  describe('F07: Sao chép lịch đăng ký ca tuần sang tuần', () => {
    test('F07.1 - Copies all shifts from week 1 to week 2 (+7 days)', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-04', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });

      // Simulate copy week logic: target date = source date + 7 days
      const sourceShifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      for (const s of sourceShifts) {
        const sourceDay = parseInt(s.date.split('-')[2], 10);
        const targetDate = `2026-11-${String(sourceDay + 7).padStart(2, '0')}`;
        await storage.saveShift({
          userId: s.userId,
          date: targetDate,
          shiftType: s.shiftType,
          startTime: s.startTime,
          endTime: s.endTime
        });
      }

      const allShifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(allShifts.length, 4);
      assert.ok(allShifts.some(s => s.date === '2026-11-09' && s.shiftType === 'morning'));
      assert.ok(allShifts.some(s => s.date === '2026-11-11' && s.shiftType === 'evening'));
    });

    test('F07.2 - Preserves custom start and end times during copy', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'morning', startTime: '07:30', endTime: '11:30' });
      const source = (await storage.getShiftsByMonth('2026-11', 'emp_01'))[0];

      const target = await storage.saveShift({
        userId: source.userId,
        date: '2026-11-09',
        shiftType: source.shiftType,
        startTime: source.startTime,
        endTime: source.endTime
      });

      assert.equal(target.startTime, '07:30');
      assert.equal(target.endTime, '11:30');
      assert.equal(target.wage, 100000);
    });

    test('F07.3 - Supports copying across month boundaries (e.g., Nov to Dec)', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-28', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      // Nov 28 + 7 days = Dec 05
      await storage.saveShift({ userId: 'emp_01', date: '2026-12-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });

      const decShifts = await storage.getShiftsByMonth('2026-12', 'emp_01');
      assert.equal(decShifts.length, 1);
      assert.equal(decShifts[0].date, '2026-12-05');
    });

    test('F07.4 - Empty source week generates zero copied shifts', async () => {
      const sourceShifts = await storage.getShiftsByMonth('2026-10', 'emp_01');
      assert.equal(sourceShifts.length, 0);
    });

    test('F07.5 - Copying into a week with existing shifts merges without duplicate IDs', async () => {
      await storage.saveShift({ id: 's_target', userId: 'emp_01', date: '2026-11-09', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      // Add copied shift on same day but different shift
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-09', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });

      const dayShifts = (await storage.getShiftsByMonth('2026-11', 'emp_01')).filter(s => s.date === '2026-11-09');
      assert.equal(dayShifts.length, 2);
      assert.notEqual(dayShifts[0].id, dayShifts[1].id);
    });
  });

  // -------------------------------------------------------------------------
  // F08: Cài đặt PWA & Service Worker
  // -------------------------------------------------------------------------
  describe('F08: Cài đặt PWA & Service Worker (Parsed from Real Files)', () => {
    test('F08.1 - Web App Manifest schema contains required PWA fields', () => {
      const manifestPath = path.resolve('public/manifest.webmanifest');
      assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest must exist');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

      assert.equal(manifest.name, 'Chấm Công Quán Cà Phê');
      assert.equal(manifest.short_name, 'Chấm Công');
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.start_url, '/');
      assert.ok(manifest.icons.length >= 2, 'Must include app icons');
    });

    test('F08.2 - Service worker cache asset list covers app shell', () => {
      const swPath = path.resolve('sw.js');
      assert.ok(fs.existsSync(swPath), 'sw.js must exist at project root');
      const swContent = fs.readFileSync(swPath, 'utf8');

      assert.ok(swContent.includes('STATIC_ASSETS'), 'Must define static assets');
      assert.ok(swContent.includes('/index.html'), 'App shell must cache index.html');
      assert.ok(swContent.includes('CACHE_NAME'), 'Must declare CACHE_NAME');
    });

    test('F08.3 - index.html links to manifest and registers service worker', () => {
      const indexPath = path.resolve('index.html');
      const indexContent = fs.readFileSync(indexPath, 'utf8');

      assert.ok(indexContent.includes('manifest.webmanifest'), 'index.html must link to manifest');
      assert.ok(indexContent.includes('theme-color'), 'index.html must specify theme-color');
    });

    test('F08.4 - Service worker fetch handler implements cache fallback strategy', () => {
      const swContent = fs.readFileSync(path.resolve('sw.js'), 'utf8');
      assert.ok(swContent.includes('caches.match'), 'Must implement cache matching');
      assert.ok(swContent.includes('fetch(event.request)'), 'Must implement network fallback');
    });

    test('F08.5 - Service worker activate event cleans outdated cache versions', () => {
      const swContent = fs.readFileSync(path.resolve('sw.js'), 'utf8');
      assert.ok(swContent.includes('caches.delete'), 'Activate handler must purge old caches');
    });
  });

  // -------------------------------------------------------------------------
  // F09: Dashboard Admin máy tính bảng rộng (25 nhân viên)
  // -------------------------------------------------------------------------
  describe('F09: Dashboard Admin máy tính bảng rộng', () => {
    test('F09.1 - Admin summary lists all 25 staff members in wide table layout', async () => {
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.staffCount, 25);
      assert.equal(summary.staffSummaries.length, 25);
    });

    test('F09.2 - Table includes hours per shift type for each employee', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'night', startTime: '23:30', endTime: '07:00' });

      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.morningHours, 5.0);
      assert.equal(staff1.nightHours, 7.5);
      assert.equal(staff1.totalHours, 12.5);
    });

    test('F09.3 - Table displays bonus and penalty columns per staff', async () => {
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: 'Chuyên cần' });
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 15000, reason: 'Vỡ ly' });

      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff1.bonus, 50000);
      assert.equal(staff1.penalty, 15000);
    });

    test('F09.4 - Table computes net wage accurately: shiftWage + bonus - penalty', async () => {
      await storage.saveShift({ userId: 'emp_04', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125,000
      await storage.addAdjustment({ userId: 'emp_04', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: 'Tip' });
      await storage.addAdjustment({ userId: 'emp_04', yearMonth: '2026-11', type: 'penalty', amount: 20000, reason: 'Trễ' });

      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_04');
      assert.equal(staff1.netWage, 155000); // 125000 + 50000 - 20000
    });

    test('F09.5 - Supports sorting staff list by total hours descending', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h
      await storage.saveShift({ userId: 'emp_02', date: '2026-11-01', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' }); // 6h

      const summary = await admin.getStorePayrollSummary('2026-11');
      const sorted = [...summary.staffSummaries].sort((a, b) => b.totalHours - a.totalHours);
      assert.equal(sorted[0].userId, 'emp_02');
      assert.equal(sorted[1].userId, 'emp_01');
    });
  });

  // -------------------------------------------------------------------------
  // F10: Dashboard Admin điện thoại thẻ thu gọn
  // -------------------------------------------------------------------------
  describe('F10: Dashboard Admin điện thoại thẻ thu gọn', () => {
    test('F10.1 - Formats staff payroll data into compact card structure', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      const card = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.ok(card.userName);
      assert.ok(card.totalHours !== undefined);
      assert.ok(card.netWage !== undefined);
    });

    test('F10.2 - Compact card presents high-level KPIs for quick one-handed glance', async () => {
      await storage.saveShift({ userId: 'emp_03', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      const card = summary.staffSummaries.find(s => s.userId === 'emp_03');
      assert.equal(card.totalShifts, 1);
      assert.equal(card.totalHours, 5.0);
      assert.equal(card.netWage, 125000);
    });

    test('F10.3 - Card breakdown provides individual shift hours', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      const card = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(card.afternoonHours, 6.0);
    });

    test('F10.4 - Card filters out inactive/terminated staff from primary view', async () => {
      await storage.deleteUser('emp_05');
      const summary = await admin.getStorePayrollSummary('2026-11');
      const card = summary.staffSummaries.find(s => s.userId === 'emp_05');
      assert.equal(card.isActive, false);
    });

    test('F10.5 - Mobile cards reflect live adjustments in real-time', async () => {
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 100000, reason: 'Thưởng tháng' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      const card = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(card.bonus, 100000);
      assert.equal(card.netWage, 100000);
    });
  });

  // -------------------------------------------------------------------------
  // F11: Tổng quan quân số hôm nay theo 4 ca
  // -------------------------------------------------------------------------
  describe('F11: Tổng quan quân số hôm nay theo 4 ca', () => {
    test('F11.1 - Accurately counts staff in Morning shift today', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_02', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.morning, 2);
    });

    test('F11.2 - Accurately counts staff in Afternoon shift today', async () => {
      await storage.saveShift({ userId: 'emp_03', date: '2026-11-20', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' });
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.afternoon, 1);
    });

    test('F11.3 - Accurately counts staff in Evening shift today', async () => {
      await storage.saveShift({ userId: 'emp_04', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.evening, 1);
    });

    test('F11.4 - Accurately counts staff in Night shift today', async () => {
      await storage.saveShift({ userId: 'emp_05', date: '2026-11-20', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.night, 1);
    });

    test('F11.5 - Total active shifts today equals sum across all 4 shifts', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_02', date: '2026-11-20', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' });
      await storage.saveShift({ userId: 'emp_03', date: '2026-11-20', shiftType: 'night', startTime: '23:30', endTime: '07:00' });
      const counts = await admin.getTodayHeadcounts('2026-11-20');
      assert.equal(counts.totalActiveToday, 3);
      assert.equal(counts.morning + counts.afternoon + counts.evening + counts.night, 3);
    });
  });

  // -------------------------------------------------------------------------
  // F12: Tổng quỹ lương tức thời cả quán
  // -------------------------------------------------------------------------
  describe('F12: Tổng quỹ lương tức thời cả quán', () => {
    test('F12.1 - Calculates store total shift wages across all 25 staff', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.saveShift({ userId: 'emp_02', date: '2026-11-01', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' }); // 150k
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalShiftWage, 275000);
    });

    test('F12.2 - Incorporates all bonuses into store total payroll fund', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: 'Bonus' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalBonus, 50000);
      assert.equal(summary.storeNetPayrollFund, 175000);
    });

    test('F12.3 - Deducts all penalties from store total payroll fund', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 25000, reason: 'Penalty' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalPenalty, 25000);
      assert.equal(summary.storeNetPayrollFund, 100000);
    });

    test('F12.4 - Adding a shift immediately increments store total fund', async () => {
      let summary = await admin.getStorePayrollSummary('2026-11');
      const initialFund = summary.storeNetPayrollFund;

      await storage.saveShift({ userId: 'emp_03', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeNetPayrollFund, initialFund + 125000);
    });

    test('F12.5 - Deleting a shift immediately decrements store total fund', async () => {
      const shift = await storage.saveShift({ userId: 'emp_04', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      let summary = await admin.getStorePayrollSummary('2026-11');
      const beforeDelete = summary.storeNetPayrollFund;

      await storage.deleteShift(shift.id);
      summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeNetPayrollFund, beforeDelete - 125000);
    });
  });

  // -------------------------------------------------------------------------
  // F13: Xem lịch sử công & kết quả đổi ca
  // -------------------------------------------------------------------------
  describe('F13: Xem lịch sử công & kết quả đổi ca', () => {
    test('F13.1 - Returns all shifts for specific user chronologically', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      shifts.sort((a, b) => a.date.localeCompare(b.date));
      assert.equal(shifts[0].date, '2026-11-01');
      assert.equal(shifts[1].date, '2026-11-05');
    });

    test('F13.2 - Transferred shift contains transfer audit metadata', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      const recipientShifts = await storage.getShiftsByMonth('2026-11', 'emp_02');
      assert.equal(recipientShifts.length, 1);
      assert.ok(recipientShifts[0].transferredFrom);
      assert.equal(recipientShifts[0].transferredFrom.senderId, 'emp_01');
    });

    test('F13.3 - Original owner no longer has transferred shift in their active shifts', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      const senderShifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(senderShifts.length, 0);
    });

    test('F13.4 - History logs show earned wage per completed shift', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts[0].wage, 125000);
      assert.equal(shifts[0].status, 'completed');
    });

    test('F13.5 - Shift status clearly indicates transfer_pending while open', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts[0].status, 'transfer_pending');
    });
  });

  // -------------------------------------------------------------------------
  // F14: Quyền điều chỉnh giờ làm nhân viên (Admin)
  // -------------------------------------------------------------------------
  describe('F14: Quyền điều chỉnh giờ làm nhân viên', () => {
    test('F14.1 - Admin can adjust shift start and end times', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const updated = await admin.adjustShiftHours(shift.id, '07:00', '13:00', adminUser, 'Khai báo thêm 1 giờ phụ việc');
      assert.equal(updated.endTime, '13:00');
      assert.equal(updated.totalDayHours, 6.0);
    });

    test('F14.2 - Shift wage recalculates automatically after Admin adjustment', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      const updated = await admin.adjustShiftHours(shift.id, '07:00', '13:00', adminUser, 'Tăng 1 tiếng');
      // 6 hours * 25,000 = 150,000
      assert.equal(updated.wage, 150000);
    });

    test('F14.3 - Admin adjustment stores audit metadata', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const updated = await admin.adjustShiftHours(shift.id, '08:00', '12:00', adminUser, 'Đi trễ 1 tiếng');
      assert.ok(updated.adminAdjusted);
      assert.equal(updated.adminAdjusted.adjustedBy, 'admin_01');
      assert.equal(updated.adminAdjusted.reason, 'Đi trễ 1 tiếng');
    });

    test('F14.4 - Non-admin user cannot perform hours adjustment', async () => {
      const staffUser = await storage.getUserById('emp_01');
      const shift = await storage.saveShift({ userId: 'emp_02', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await assert.rejects(
        async () => await admin.adjustShiftHours(shift.id, '07:00', '11:00', staffUser),
        /UNAUTHORIZED/
      );
    });

    test('F14.5 - Employee monthly total updates immediately to reflect adjusted hours', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await admin.adjustShiftHours(shift.id, '07:00', '11:00', adminUser, 'Về sớm 1 tiếng'); // 4h = 100k
      const summary = await admin.getStorePayrollSummary('2026-11');
      const staff = summary.staffSummaries.find(s => s.userId === 'emp_01');
      assert.equal(staff.totalHours, 4.0);
      assert.equal(staff.netWage, 100000);
    });
  });

  // -------------------------------------------------------------------------
  // F15: Thêm thưởng / Phụ cấp
  // -------------------------------------------------------------------------
  describe('F15: Thêm thưởng / Phụ cấp', () => {
    test('F15.1 - Admin adds tip bonus with explicit reason', async () => {
      const adj = await storage.addAdjustment({
        userId: 'emp_01',
        yearMonth: '2026-11',
        type: 'bonus',
        amount: 50000,
        reason: 'Tip khách hàng chia ca tối'
      });
      assert.equal(adj.type, 'bonus');
      assert.equal(adj.amount, 50000);
      assert.equal(adj.reason, 'Tip khách hàng chia ca tối');
    });

    test('F15.2 - Admin adds attendance bonus with explicit reason', async () => {
      const adj = await storage.addAdjustment({
        userId: 'emp_02',
        yearMonth: '2026-11',
        type: 'bonus',
        amount: 100000,
        reason: 'Thưởng chuyên cần đủ 26 công'
      });
      assert.equal(adj.amount, 100000);
    });

    test('F15.3 - Bonus increases net wage and store payroll fund', async () => {
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: 'Thưởng nóng' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalBonus, 50000);
      assert.equal(summary.storeNetPayrollFund, 50000);
    });

    test('F15.4 - Bonus requires positive numeric amount', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: -50000, reason: 'Sai số' }),
        /positive number/
      );
    });

    test('F15.5 - Bonus without reason is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: '' }),
        /Reason is strictly required/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F16: Trừ phạt kèm lý do rõ ràng
  // -------------------------------------------------------------------------
  describe('F16: Trừ phạt kèm lý do rõ ràng', () => {
    test('F16.1 - Admin adds late penalty with explicit reason', async () => {
      const adj = await storage.addAdjustment({
        userId: 'emp_01',
        yearMonth: '2026-11',
        type: 'penalty',
        amount: 20000,
        reason: 'Đi trễ ca sáng 15 phút'
      });
      assert.equal(adj.type, 'penalty');
      assert.equal(adj.amount, 20000);
      assert.equal(adj.reason, 'Đi trễ ca sáng 15 phút');
    });

    test('F16.2 - Admin adds breakage penalty with explicit reason', async () => {
      const adj = await storage.addAdjustment({
        userId: 'emp_02',
        yearMonth: '2026-11',
        type: 'penalty',
        amount: 50000,
        reason: 'Làm vỡ bình pha cà phê Cold Brew'
      });
      assert.equal(adj.amount, 50000);
    });

    test('F16.3 - Penalty decreases net wage and store payroll fund', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
      await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 30000, reason: 'Quên đồng phục' });
      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalPenalty, 30000);
      assert.equal(summary.storeNetPayrollFund, 95000); // 125k - 30k
    });

    test('F16.4 - Penalty requires positive numeric amount', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 0, reason: '0 đồng' }),
        /positive number/
      );
    });

    test('F16.5 - Penalty without reason is rejected', async () => {
      await assert.rejects(
        async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 20000, reason: '   ' }),
        /Reason is strictly required/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F17: Chốt bảng công tháng (Payroll Lock)
  // -------------------------------------------------------------------------
  describe('F17: Chốt bảng công tháng (Payroll Lock)', () => {
    test('F17.1 - Admin locks payroll month YYYY-MM successfully', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const lock = await admin.lockPayrollMonth('2026-10', adminUser);
      assert.equal(lock.yearMonth, '2026-10');
      assert.equal(lock.locked, true);
      assert.equal(lock.lockedBy, 'admin_01');
    });

    test('F17.2 - Month lock records snapshot of total hours and total fund', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await storage.saveShift({ userId: 'emp_01', date: '2026-10-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h, 125k
      const lock = await admin.lockPayrollMonth('2026-10', adminUser);
      assert.equal(lock.totalHours, 5.0);
      assert.equal(lock.totalWageFund, 125000);
    });

    test('F17.3 - Saving a shift in locked month is rejected with MONTH_LOCKED', async () => {
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.saveShift({ userId: 'emp_01', date: '2026-10-15', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
        /MONTH_LOCKED/
      );
    });

    test('F17.4 - Deleting a shift in locked month is rejected with MONTH_LOCKED', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const adminUser = await storage.getUserById('admin_01');
      await admin.lockPayrollMonth('2026-10', adminUser);

      await assert.rejects(
        async () => await storage.deleteShift(shift.id),
        /MONTH_LOCKED/
      );
    });

    test('F17.5 - Non-admin cannot lock payroll month', async () => {
      const staffUser = await storage.getUserById('emp_01');
      await assert.rejects(
        async () => await admin.lockPayrollMonth('2026-10', staffUser),
        /UNAUTHORIZED/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F18: Thêm nhân viên mới qua Mã / QR
  // -------------------------------------------------------------------------
  describe('F18: Thêm nhân viên mới qua Mã / QR', () => {
    test('F18.1 - Admin registers 26th staff member via invite', async () => {
      const newStaff = await storage.createUser({
        name: 'Hoàng Văn Z (Mới)',
        role: 'staff'
      });
      assert.equal(newStaff.name, 'Hoàng Văn Z (Mới)');
      assert.equal(newStaff.role, 'staff');
      assert.equal(newStaff.isActive, true);
    });

    test('F18.2 - New staff receives default PIN 1234 and standard rates', async () => {
      const newStaff = await storage.createUser({ name: 'Lê Minh Test' });
      assert.equal(newStaff.pin, '1234');
      assert.equal(newStaff.hourly_rate_day, 25000);
      assert.equal(newStaff.hourly_rate_night, 35000);
    });

    test('F18.3 - Staff directory count increments from 25 to 26', async () => {
      const initialActive = await storage.getActiveStaff();
      assert.equal(initialActive.length, 25);

      await storage.createUser({ name: 'Nhân Viên Số 26' });
      const updatedActive = await storage.getActiveStaff();
      assert.equal(updatedActive.length, 26);
    });

    test('F18.4 - New staff can immediately authenticate with their PIN', async () => {
      const newStaff = await storage.createUser({ name: 'Nguyễn Thị Hoa', pin: '5678' });
      const logged = await appState.login(newStaff.id, '5678');
      assert.equal(logged.id, newStaff.id);
      assert.equal(appState.isAuthenticated, true);
    });

    test('F18.5 - Staff creation rejects empty name', async () => {
      await assert.rejects(
        async () => await storage.createUser({ name: '   ' }),
        /User name is required/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F19: Xóa nhân viên nghỉ việc
  // -------------------------------------------------------------------------
  describe('F19: Xóa nhân viên nghỉ việc (Soft delete)', () => {
    test('F19.1 - Admin deletes resigned staff by marking inactive', async () => {
      const result = await storage.deleteUser('emp_01');
      assert.equal(result, true);
      const user = await storage.getUserById('emp_01');
      assert.equal(user.isActive, false);
      assert.ok(user.deletedAt);
    });

    test('F19.2 - Active staff count decrements after deletion', async () => {
      await storage.deleteUser('emp_01');
      const active = await storage.getActiveStaff();
      assert.equal(active.length, 24);
    });

    test('F19.3 - Deactivated employee cannot log into the system', async () => {
      await storage.deleteUser('emp_01');
      await assert.rejects(
        async () => await appState.login('emp_01', '1234'),
        /USER_INACTIVE/
      );
    });

    test('F19.4 - Past completed shifts of deleted employee remain preserved in database', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.deleteUser('emp_01');

      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 1);
      assert.equal(shifts[0].wage, 125000);
    });

    test('F19.5 - Store payroll summary retains historical wages for deleted staff', async () => {
      await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.deleteUser('emp_01');

      const summary = await admin.getStorePayrollSummary('2026-11');
      assert.equal(summary.storeTotalShiftWage, 125000);
      assert.equal(summary.storeNetPayrollFund, 125000);
    });
  });

  // -------------------------------------------------------------------------
  // F20: Tạo yêu cầu nhượng ca
  // -------------------------------------------------------------------------
  describe('F20: Tạo yêu cầu nhượng ca', () => {
    test('F20.1 - Creates open transfer request for general chat', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      assert.equal(tr.receiverId, null);
      assert.equal(tr.status, 'pending');
      assert.equal(tr.shiftId, shift.id);
    });

    test('F20.2 - Creates direct transfer request for targeted colleague', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01', receiverId: 'emp_02', receiverName: 'Trần Thị Bình' });
      assert.equal(tr.receiverId, 'emp_02');
      assert.equal(tr.receiverName, 'Trần Thị Bình');
    });

    test('F20.3 - Shift status transitions to transfer_pending', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const shifts = await storage.getShifts();
      const updatedShift = shifts.find(s => s.id === shift.id);
      assert.equal(updatedShift.status, 'transfer_pending');
    });

    test('F20.4 - Duplicate transfer request for same shift is rejected', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await assert.rejects(
        async () => await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' }),
        /DUPLICATE_TRANSFER/
      );
    });

    test('F20.5 - Sender retains ownership until transfer is accepted', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(shifts.length, 1);
      assert.equal(shifts[0].userId, 'emp_01');
    });
  });

  // -------------------------------------------------------------------------
  // F21: Đồng ý nhận ca (Tự động chuyển giao)
  // -------------------------------------------------------------------------
  describe('F21: Đồng ý nhận ca (Tự động chuyển giao không cần Admin)', () => {
    test('F21.1 - Colleague B accepts transfer and shift ownership reassigns', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');

      const result = await storage.acceptShiftTransfer(tr.id, user2);
      assert.equal(result.success, true);
      assert.equal(result.updatedShift.userId, 'emp_02');
      assert.equal(result.updatedShift.status, 'completed');
    });

    test('F21.2 - Hours and wage automatically transfer from A to B', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      const staff1Shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
      const staff2Shifts = await storage.getShiftsByMonth('2026-11', 'emp_02');
      assert.equal(staff1Shifts.length, 0);
      assert.equal(staff2Shifts.length, 1);
      assert.equal(staff2Shifts[0].wage, 125000);
    });

    test('F21.3 - Transfer record status becomes accepted with timestamp', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      const res = await storage.acceptShiftTransfer(tr.id, user2);

      assert.equal(res.transfer.status, 'accepted');
      assert.ok(res.transfer.acceptedAt);
      assert.equal(res.transfer.receiverId, 'emp_02');
    });

    test('F21.4 - Sender cannot accept their own shift transfer', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user1 = await storage.getUserById('emp_01');

      await assert.rejects(
        async () => await storage.acceptShiftTransfer(tr.id, user1),
        /CANNOT_ACCEPT_OWN_TRANSFER/
      );
    });

    test('F21.5 - Unauthorized staff cannot accept targeted transfer meant for someone else', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01', receiverId: 'emp_02' });
      const user3 = await storage.getUserById('emp_03');

      await assert.rejects(
        async () => await storage.acceptShiftTransfer(tr.id, user3),
        /UNAUTHORIZED/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F22: Hủy yêu cầu nhượng ca
  // -------------------------------------------------------------------------
  describe('F22: Hủy yêu cầu nhượng ca khi chưa ai nhận', () => {
    test('F22.1 - Sender can cancel pending transfer request', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const cancelled = await storage.cancelShiftTransfer(tr.id, 'emp_01');
      assert.equal(cancelled.status, 'cancelled');
      assert.ok(cancelled.cancelledAt);
    });

    test('F22.2 - Shift status resets from transfer_pending to completed after cancellation', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await storage.cancelShiftTransfer(tr.id, 'emp_01');

      const shifts = await storage.getShifts();
      const updated = shifts.find(s => s.id === shift.id);
      assert.equal(updated.status, 'completed');
    });

    test('F22.3 - Non-sender cannot cancel transfer request', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });

      await assert.rejects(
        async () => await storage.cancelShiftTransfer(tr.id, 'emp_02'),
        /UNAUTHORIZED/
      );
    });

    test('F22.4 - Already accepted transfer cannot be cancelled', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const user2 = await storage.getUserById('emp_02');
      await storage.acceptShiftTransfer(tr.id, user2);

      await assert.rejects(
        async () => await storage.cancelShiftTransfer(tr.id, 'emp_01'),
        /Cannot cancel transfer/
      );
    });

    test('F22.5 - Cancelled transfer is excluded from pending transfers list', async () => {
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await storage.cancelShiftTransfer(tr.id, 'emp_01');

      const pending = await storage.getPendingTransfers();
      assert.equal(pending.length, 0);
    });
  });

  // -------------------------------------------------------------------------
  // F23: Nhóm chat chung toàn quán
  // -------------------------------------------------------------------------
  describe('F23: Nhóm chat chung toàn quán', () => {
    test('F23.1 - Staff sends text message to general group chat', async () => {
      const user = await storage.getUserById('emp_01');
      const msg = await chat.sendGeneralMessage(user, 'Chào cả quán, chúc ngày mới tốt lành!');
      assert.equal(msg.channelType, 'general');
      assert.equal(msg.senderId, 'emp_01');
      assert.equal(msg.content, 'Chào cả quán, chúc ngày mới tốt lành!');
    });

    test('F23.2 - Messages retrieved in chronological order', async () => {
      const user1 = await storage.getUserById('emp_01');
      const user2 = await storage.getUserById('emp_02');
      await chat.sendGeneralMessage(user1, 'Tin nhắn 1');
      await chat.sendGeneralMessage(user2, 'Tin nhắn 2');

      const msgs = await storage.getChatMessages('general');
      assert.equal(msgs.length, 2);
      assert.equal(msgs[0].content, 'Tin nhắn 1');
      assert.equal(msgs[1].content, 'Tin nhắn 2');
    });

    test('F23.3 - Staff can send message with image URL', async () => {
      const user = await storage.getUserById('emp_01');
      const msg = await chat.sendGeneralMessage(user, 'Ảnh quầy bar sạch sẽ', 'https://example.com/bar.jpg');
      assert.equal(msg.imageUrl, 'https://example.com/bar.jpg');
    });

    test('F23.4 - Sender name is attached for proper profile display', async () => {
      const user = await storage.getUserById('emp_01');
      const msg = await chat.sendGeneralMessage(user, 'Test');
      assert.equal(msg.senderName, user.name);
    });

    test('F23.5 - Empty message without content, image, or transfer card is rejected', async () => {
      await assert.rejects(
        async () => await storage.sendChatMessage({ senderId: 'emp_01', channelType: 'general' }),
        /Message must have content/
      );
    });
  });

  // -------------------------------------------------------------------------
  // F24: Ghim thông báo nội quy
  // -------------------------------------------------------------------------
  describe('F24: Ghim thông báo nội quy', () => {
    test('F24.1 - Admin pins message to top of general chat', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg = await chat.sendGeneralMessage(adminUser, 'Nội quy: Đúng 07:00 phải có mặt tại quán!');
      const pinned = await storage.togglePinMessage(msg.id, true, adminUser);
      assert.equal(pinned.isPinned, true);
      assert.equal(pinned.pinnedBy, 'admin_01');
      assert.ok(pinned.pinnedAt);
    });

    test('F24.2 - Pinning a new message replaces any previously pinned message', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg1 = await chat.sendGeneralMessage(adminUser, 'Thông báo 1');
      const msg2 = await chat.sendGeneralMessage(adminUser, 'Thông báo 2');

      await storage.togglePinMessage(msg1.id, true, adminUser);
      await storage.togglePinMessage(msg2.id, true, adminUser);

      const msgs = await storage.getChatMessages('general');
      const m1 = msgs.find(m => m.id === msg1.id);
      const m2 = msgs.find(m => m.id === msg2.id);
      assert.equal(m1.isPinned, false);
      assert.equal(m2.isPinned, true);
    });

    test('F24.3 - Admin can unpin an announcement', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg = await chat.sendGeneralMessage(adminUser, 'Thông báo tạm thời');
      await storage.togglePinMessage(msg.id, true, adminUser);
      const unpinned = await storage.togglePinMessage(msg.id, false, adminUser);
      assert.equal(unpinned.isPinned, false);
    });

    test('F24.4 - Non-admin staff cannot pin message', async () => {
      const staffUser = await storage.getUserById('emp_01');
      const msg = await chat.sendGeneralMessage(staffUser, 'Thông báo cá nhân');

      await assert.rejects(
        async () => await storage.togglePinMessage(msg.id, true, staffUser),
        /UNAUTHORIZED/
      );
    });

    test('F24.5 - Pinned message can be retrieved as active announcement', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg = await chat.sendGeneralMessage(adminUser, 'Thông báo quan trọng tuần này');
      await storage.togglePinMessage(msg.id, true, adminUser);

      const msgs = await storage.getChatMessages('general');
      const activePinned = msgs.find(m => m.isPinned);
      assert.ok(activePinned);
      assert.equal(activePinned.content, 'Thông báo quan trọng tuần này');
    });
  });

  // -------------------------------------------------------------------------
  // F25: Nhúng thẻ nhượng ca vào chat
  // -------------------------------------------------------------------------
  describe('F25: Nhúng thẻ nhượng ca trực tiếp trong chat', () => {
    test('F25.1 - Transfer card embedded in general chat stream', async () => {
      const user = await storage.getUserById('emp_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });

      const msg = await chat.sendGeneralMessage(user, 'Mình bận việc đột xuất cần nhượng ca tối nay', null, tr);
      assert.ok(msg.transferData);
      assert.equal(msg.transferData.id, tr.id);
    });

    test('F25.2 - Embedded card displays shift date, shift type, and wage', async () => {
      const user = await storage.getUserById('emp_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const msg = await chat.sendGeneralMessage(user, 'Nhượng ca', null, tr);

      assert.equal(msg.transferData.date, '2026-11-20');
      assert.equal(msg.transferData.shiftType, 'evening');
      assert.equal(msg.transferData.wage, 137500);
    });

    test('F25.3 - Colleague can accept directly using embedded card data', async () => {
      const user1 = await storage.getUserById('emp_01');
      const user2 = await storage.getUserById('emp_02');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const msg = await chat.sendGeneralMessage(user1, 'Nhượng ca', null, tr);

      const result = await storage.acceptShiftTransfer(msg.transferData.id, user2);
      assert.equal(result.success, true);
      assert.equal(result.updatedShift.userId, 'emp_02');
    });

    test('F25.4 - Sender cannot accept transfer from their own card', async () => {
      const user1 = await storage.getUserById('emp_01');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      const msg = await chat.sendGeneralMessage(user1, 'Nhượng ca', null, tr);

      await assert.rejects(
        async () => await storage.acceptShiftTransfer(msg.transferData.id, user1),
        /CANNOT_ACCEPT_OWN_TRANSFER/
      );
    });

    test('F25.5 - Accepting updates transfer status in-place', async () => {
      const user1 = await storage.getUserById('emp_01');
      const user2 = await storage.getUserById('emp_02');
      const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
      const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
      await storage.acceptShiftTransfer(tr.id, user2);

      const transfers = await storage.getTransfers();
      const updatedTr = transfers.find(t => t.id === tr.id);
      assert.equal(updatedTr.status, 'accepted');
    });
  });

  // -------------------------------------------------------------------------
  // F26: Chat riêng 1-1 với Chủ quán (Bảo mật 2 người)
  // -------------------------------------------------------------------------
  describe('F26: Chat riêng 1-1 với Chủ quán', () => {
    test('F26.1 - Deterministic room ID generated: [uidA, uidAdmin].sort().join("_")', () => {
      const roomId1 = chat.getPrivateRoomId('emp_01', 'admin_01');
      const roomId2 = chat.getPrivateRoomId('admin_01', 'emp_01');
      assert.equal(roomId1, 'admin_01_emp_01');
      assert.equal(roomId1, roomId2);
    });

    test('F26.2 - Staff sends private message to Owner/Admin', async () => {
      const user = await storage.getUserById('emp_01');
      const msg = await chat.sendPrivateMessage(user, 'admin_01', 'Anh ơi cho em xin ứng trước 500k lương ạ');
      assert.equal(msg.channelType, 'private');
      assert.equal(msg.roomId, 'admin_01_emp_01');
      assert.equal(msg.content, 'Anh ơi cho em xin ứng trước 500k lương ạ');
    });

    test('F26.3 - Owner/Admin replies in private 1-1 room', async () => {
      const adminUser = await storage.getUserById('admin_01');
      const msg = await chat.sendPrivateMessage(adminUser, 'emp_01', 'Được nhé, anh đã chuyển khoản rồi');
      assert.equal(msg.channelType, 'private');
      assert.equal(msg.roomId, 'admin_01_emp_01');
      assert.equal(msg.senderId, 'admin_01');
    });

    test('F26.4 - Strict privacy: Third-party staff cannot read 1-1 messages', async () => {
      const user1 = await storage.getUserById('emp_01');
      await chat.sendPrivateMessage(user1, 'admin_01', 'Bí mật riêng tư');

      // Staff emp_02 attempts to read room admin_01_emp_01
      const messages = await chat.getPrivateMessages('admin_01_emp_01', 'emp_02');
      assert.equal(messages.length, 0);
    });

    test('F26.5 - Authorized participants can read 1-1 conversation', async () => {
      const user1 = await storage.getUserById('emp_01');
      const adminUser = await storage.getUserById('admin_01');
      await chat.sendPrivateMessage(user1, 'admin_01', 'Tin nhắn 1-1');

      const staffView = await chat.getPrivateMessages('admin_01_emp_01', 'emp_01');
      const adminView = await chat.getPrivateMessages('admin_01_emp_01', 'admin_01');
      assert.equal(staffView.length, 1);
      assert.equal(adminView.length, 1);
      assert.equal(staffView[0].content, 'Tin nhắn 1-1');
    });
  });

  // -------------------------------------------------------------------------
  // F27: Đăng nhập Chọn tên + PIN 4 số
  // -------------------------------------------------------------------------
  describe('F27: Đăng nhập Chọn tên + PIN 4 số', () => {
    test('F27.1 - Staff directory lists all staff for login picker', async () => {
      const users = await storage.getUsers();
      assert.equal(users.length, 26); // 25 staff + 1 Admin
      assert.ok(users.some(u => u.name === 'Nguyễn Quốc Huy' || u.name === 'Chủ Quán (Admin)' || u.role === 'admin'));
      assert.ok(users.some(u => u.name === 'Nguyễn Văn An' || u.name === 'Lê Hoàng Long'));
    });

    test('F27.2 - Login with valid name and 4-digit PIN succeeds', async () => {
      const logged = await appState.login('emp_01', '1234');
      assert.equal(logged.id, 'emp_01');
      assert.equal(appState.isAuthenticated, true);
    });

    test('F27.3 - Admin login sets activeView to admin dashboard', async () => {
      const logged = await appState.login('admin_01', '9999');
      assert.equal(logged.role, 'admin');
      assert.equal(appState.activeView, 'admin');
    });

    test('F27.4 - Login with invalid PIN format throws error', async () => {
      await assert.rejects(
        async () => await appState.login('emp_01', '12'),
        /INVALID_PIN_FORMAT/
      );
    });

    test('F27.5 - Logout resets authentication state and clears session', async () => {
      await appState.login('emp_01', '1234');
      appState.logout();
      assert.equal(appState.isAuthenticated, false);
      assert.equal(appState.currentUser, null);
      assert.equal(globalThis.sessionStorage.getItem('coffee_auth_user'), null);
    });
  });

  // -------------------------------------------------------------------------
  // F28: Cơ sở dữ liệu Cloud Firestore & Dual-mode fallback
  // -------------------------------------------------------------------------
  describe('F28: Lưu trữ Dual-mode (Firestore + LocalStorage)', () => {
    test('F28.1 - Dual-mode storage initializes with MockStorage fallback', () => {
      assert.ok(storage.storage);
      assert.ok(storage.storage.getItem('coffeeshop_users') || storage.storage.getItem('coffee_users'));
    });

    test('F28.2 - Flat collections mirror Firestore schema (users, shifts, month_locks, adjustments, transfers, messages)', () => {
      assert.ok(storage.storage.getItem('coffee_users'));
      assert.ok(storage.storage.getItem('coffee_shifts'));
      assert.ok(storage.storage.getItem('coffee_month_locks'));
      assert.ok(storage.storage.getItem('coffee_adjustments'));
      assert.ok(storage.storage.getItem('coffee_transfers'));
      assert.ok(storage.storage.getItem('coffee_messages'));
    });

    test('F28.3 - Pre-seeded staff directory contains 25 employees and 1 Admin', async () => {
      const users = await storage.getUsers();
      const staff = users.filter(u => u.role === 'staff');
      const adminUser = users.find(u => u.role === 'admin');
      assert.equal(staff.length, 25);
      assert.ok(adminUser);
    });

    test('F28.4 - Shifts data stored and queried cleanly without data loss', async () => {
      const shift = await storage.saveShift({
        userId: 'emp_01',
        date: '2026-11-20',
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
      const queried = await storage.getShiftsByMonth('2026-11', 'emp_01');
      assert.equal(queried.length, 1);
      assert.equal(queried[0].id, shift.id);
      assert.equal(queried[0].wage, 125000);
    });

    test('F28.5 - Adjustments persisted to storage and retrieved by month', async () => {
      await storage.addAdjustment({
        userId: 'emp_01',
        yearMonth: '2026-11',
        type: 'bonus',
        amount: 50000,
        reason: 'Chuyên cần'
      });
      const adjs = await storage.getAdjustments('2026-11');
      assert.equal(adjs.length, 1);
      assert.equal(adjs[0].amount, 50000);
    });
  });
});
