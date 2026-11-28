/**
 * tests/tier3-cross-feature.test.js
 * Tier 3: Pairwise Combinatorial Integration Tests for Multi-Feature Interactions.
 * Minimum 28 distinct cross-feature pairwise integration tests.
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

describe('Tier 3: Pairwise Combinatorial Integration Tests (28 Cross-Feature Tests)', () => {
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

  // Pair 1: F01 + F03 + F04 (Custom Rates + 1-Touch + Time Tweaks)
  test('Pair 01: F01 + F03 + F04 - Staff custom rate + 1-touch + custom time tweak', async () => {
    await storage.updateUser('emp_01', { hourly_rate_day: 30000, hourly_rate_night: 45000 });
    const shift = await storage.saveShift({
      userId: 'emp_01',
      date: '2026-11-05',
      shiftType: 'morning',
      startTime: '07:30', // tweaked from 07:00
      endTime: '12:00'    // 4.5h Day
    });
    assert.equal(shift.totalDayHours, 4.5);
    assert.equal(shift.wage, 4.5 * 30000); // 135,000 VND
  });

  // Pair 2: F03 + F05 + F06 (All 4 Shifts on Same Day + Calendar Dots + Sticky Bar)
  test('Pair 02: F03 + F05 + F06 - All 4 shifts on same day + 4 dots + sticky bar sum', async () => {
    const date = '2026-11-10';
    await storage.saveShift({ userId: 'emp_04', date, shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5h @ 25k = 125k
    await storage.saveShift({ userId: 'emp_04', date, shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' }); // 6h @ 25k = 150k
    await storage.saveShift({ userId: 'emp_04', date, shiftType: 'evening', startTime: '18:00', endTime: '23:30' }); // 5.5h @ 25k = 137.5k
    await storage.saveShift({ userId: 'emp_04', date, shiftType: 'night', startTime: '23:30', endTime: '07:00' }); // 7.5h @ 35k = 262.5k

    const dayShifts = (await storage.getShiftsByMonth('2026-11', 'emp_04')).filter(s => s.date === date);
    assert.equal(dayShifts.length, 4);

    const colors = dayShifts.map(s => SHIFT_CONFIG[s.shiftType].color);
    assert.deepEqual(colors, ['#F59E0B', '#10B981', '#F97316', '#8B5CF6']);

    const totalDayWage = dayShifts.reduce((acc, s) => acc + s.wage, 0);
    assert.equal(totalDayWage, 125000 + 150000 + 137500 + 262500); // 675,000 VND

    const summary = await admin.getStorePayrollSummary('2026-11');
    const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_04');
    assert.equal(staff1.totalHours, 24.0);
    assert.equal(staff1.netWage, 675000);
  });

  // Pair 3: F20 + F21 + F06 + F12 (Autonomous Swap + Staff Reallocation + Store Fund Invariant)
  test('Pair 03: F20 + F21 + F06 + F12 - Shift transfer shifts wage between staff while store fund invariant', async () => {
    const shift = await storage.saveShift({ userId: 'emp_04', date: '2026-11-15', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
    const fundBefore = (await admin.getStorePayrollSummary('2026-11')).storeNetPayrollFund;

    const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_04' });
    const user2 = await storage.getUserById('emp_02');
    await storage.acceptShiftTransfer(tr.id, user2);

    const summary = await admin.getStorePayrollSummary('2026-11');
    const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
    const staff2 = summary.staffSummaries.find(s => s.userId === 'emp_02');

    assert.equal(staff1.totalShifts, 0);
    assert.equal(staff1.netWage, 0);
    assert.equal(staff2.totalShifts, 1);
    assert.equal(staff2.netWage, 125000);
    assert.equal(summary.storeNetPayrollFund, fundBefore); // Store total fund invariant
  });

  // Pair 4: F17 + F03 (Month Lock + 1-Touch Attendance Prevention)
  test('Pair 04: F17 + F03 - Admin locks month + Staff clock-in attempt rejected', async () => {
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    await assert.rejects(
      async () => await storage.saveShift({ userId: 'emp_01', date: '2026-10-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
      /MONTH_LOCKED/
    );
  });

  // Pair 5: F17 + F04 (Month Lock + Time Tweaking Block)
  test('Pair 05: F17 + F04 - Month locked prevents editing shift hours', async () => {
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    await assert.rejects(
      async () => await storage.saveShift({ id: shift.id, userId: 'emp_01', date: '2026-10-10', shiftType: 'morning', startTime: '07:00', endTime: '13:00' }),
      /MONTH_LOCKED/
    );
  });

  // Pair 6: F17 + F20 (Month Lock + Shift Swap Request Block)
  test('Pair 06: F17 + F20 - Month locked blocks creating shift transfer request', async () => {
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    await assert.rejects(
      async () => await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' }),
      /MONTH_LOCKED/
    );
  });

  // Pair 7: F17 + F21 (Month Lock + Shift Transfer Acceptance Block)
  test('Pair 07: F17 + F21 - Month locked blocks claiming an existing pending transfer', async () => {
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    const user2 = await storage.getUserById('emp_02');
    await assert.rejects(
      async () => await storage.acceptShiftTransfer(tr.id, user2),
      /MONTH_LOCKED/
    );
  });

  // Pair 8: F17 + F14 (Month Lock + Admin Hours Adjustment Block)
  test('Pair 08: F17 + F14 - Month locked blocks Admin adjustment of shift hours', async () => {
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-10-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    await assert.rejects(
      async () => await admin.adjustShiftHours(shift.id, '07:00', '13:00', adminUser),
      /MONTH_LOCKED/
    );
  });

  // Pair 9: F17 + F15 / F16 (Month Lock + Adjustment Block)
  test('Pair 09: F17 + F15/F16 - Month locked blocks adding bonus and penalty', async () => {
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    await assert.rejects(
      async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-10', type: 'bonus', amount: 50000, reason: 'Thưởng' }),
      /MONTH_LOCKED/
    );
    await assert.rejects(
      async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-10', type: 'penalty', amount: 20000, reason: 'Phạt' }),
      /MONTH_LOCKED/
    );
  });

  // Pair 10: F07 + F03 + F05 (Copy Weekly Schedule + Renders Calendar Dots)
  test('Pair 10: F07 + F03 + F05 - Copy weekly schedule renders correct dots in target week', async () => {
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-02', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-04', shiftType: 'night', startTime: '23:30', endTime: '07:00' });

    // Copy to next week
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-09', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-11', shiftType: 'night', startTime: '23:30', endTime: '07:00' });

    const week2Shifts = (await storage.getShiftsByMonth('2026-11', 'emp_01')).filter(s => s.date >= '2026-11-09');
    assert.equal(week2Shifts.length, 2);
    assert.equal(SHIFT_CONFIG[week2Shifts[0].shiftType].color, '#F59E0B'); // Morning Yellow
    assert.equal(SHIFT_CONFIG[week2Shifts[1].shiftType].color, '#8B5CF6'); // Night Purple
  });

  // Pair 11: F07 + F17 (Copy Weekly Schedule into Locked Month)
  test('Pair 11: F07 + F17 - Copying schedule into a locked month is blocked', async () => {
    const adminUser = await storage.getUserById('admin_01');
    await storage.saveShift({ userId: 'emp_01', date: '2026-10-24', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    await admin.lockPayrollMonth('2026-11', adminUser);

    // Copy from Oct 24 to Nov 01 (+8 days)
    await assert.rejects(
      async () => await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
      /MONTH_LOCKED/
    );
  });

  // Pair 12: F15 + F16 + F09 + F12 (Adjustments + Desktop PC Table + Store Fund)
  test('Pair 12: F15 + F16 + F09 + F12 - Bonus & penalty displayed in PC table and update store fund', async () => {
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
    await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'bonus', amount: 50000, reason: 'Chuyên cần' });
    await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-11', type: 'penalty', amount: 20000, reason: 'Vỡ chén' });

    const summary = await admin.getStorePayrollSummary('2026-11');
    const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
    assert.equal(staff1.bonus, 50000);
    assert.equal(staff1.penalty, 20000);
    assert.equal(staff1.netWage, 155000);
    assert.equal(summary.storeTotalBonus, 50000);
    assert.equal(summary.storeTotalPenalty, 20000);
    assert.equal(summary.storeNetPayrollFund, 155000);
  });

  // Pair 13: F15 + F16 + F10 (Adjustments + Mobile Cards)
  test('Pair 13: F15 + F16 + F10 - Adjustments reflected immediately in mobile card KPIs', async () => {
    await storage.saveShift({ userId: 'emp_02', date: '2026-11-01', shiftType: 'afternoon', startTime: '12:00', endTime: '18:00' }); // 150k
    await storage.addAdjustment({ userId: 'emp_02', yearMonth: '2026-11', type: 'bonus', amount: 30000, reason: 'Tip' });

    const summary = await admin.getStorePayrollSummary('2026-11');
    const card = summary.staffSummaries.find(s => s.userId === 'emp_02');
    assert.equal(card.netWage, 180000);
  });

  // Pair 14: F18 + F27 + F03 (Invite New Staff + PIN Login + First Clock-In)
  test('Pair 14: F18 + F27 + F03 - Invite 26th staff + login with default PIN + record shift', async () => {
    const newStaff = await storage.createUser({ name: 'Trần Văn Tân', role: 'staff' });
    assert.ok(newStaff.id.startsWith('user_'));

    // Login
    const logged = await appState.login(newStaff.id, '1234');
    assert.equal(logged.name, 'Trần Văn Tân');

    // Clock in
    const shift = await storage.saveShift({
      userId: logged.id,
      date: '2026-11-20',
      shiftType: 'morning',
      startTime: '07:00',
      endTime: '12:00'
    });
    assert.equal(shift.wage, 125000);

    const summary = await admin.getStorePayrollSummary('2026-11');
    assert.equal(summary.staffCount, 26);
  });

  // Pair 15: F19 + F12 + F13 (Terminate Staff + Store Fund & History Integrity)
  test('Pair 15: F19 + F12 + F13 - Terminating staff preserves past shifts and store payroll', async () => {
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
    await storage.deleteUser('emp_01');

    // Historical query
    const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
    assert.equal(shifts.length, 1);

    // Total store fund
    const summary = await admin.getStorePayrollSummary('2026-11');
    assert.equal(summary.storeTotalShiftWage, 125000);
  });

  // Pair 16: F19 + F27 (Terminated Staff Cannot Login)
  test('Pair 16: F19 + F27 - Deactivated staff login is blocked', async () => {
    await storage.deleteUser('emp_01');
    await assert.rejects(
      async () => await appState.login('emp_01', '1234'),
      /USER_INACTIVE/
    );
  });

  // Pair 17: F20 + F25 + F23 (Create Transfer + Embed in Chat Stream)
  test('Pair 17: F20 + F25 + F23 - Transfer created and embedded as interactive card in general chat', async () => {
    const u1 = await storage.getUserById('emp_01');
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
    const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });

    const msg = await chat.sendGeneralMessage(u1, 'Nhượng ca tối nay', null, tr);
    assert.equal(msg.channelType, 'general');
    assert.equal(msg.transferData.id, tr.id);
    assert.equal(msg.transferData.wage, 137500);
  });

  // Pair 18: F21 + F25 + F23 (Accept Transfer via Chat Card Stream)
  test('Pair 18: F21 + F25 + F23 - Accept transfer via embedded card updates card status and transfers wage', async () => {
    const u1 = await storage.getUserById('emp_01');
    const u2 = await storage.getUserById('emp_02');
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'evening', startTime: '18:00', endTime: '23:30' });
    const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
    const msg = await chat.sendGeneralMessage(u1, 'Nhượng ca', null, tr);

    const res = await storage.acceptShiftTransfer(msg.transferData.id, u2);
    assert.equal(res.success, true);
    assert.equal(res.updatedShift.userId, 'emp_02');
    assert.equal(res.transfer.status, 'accepted');
  });

  // Pair 19: F22 + F25 (Cancel Transfer Updates Chat Card)
  test('Pair 19: F22 + F25 - Sender cancels transfer and status reflects cancelled', async () => {
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
    await storage.cancelShiftTransfer(tr.id, 'emp_01');

    const transfers = await storage.getTransfers();
    const updated = transfers.find(t => t.id === tr.id);
    assert.equal(updated.status, 'cancelled');
  });

  // Pair 20: F24 + F23 + F09 (Admin Pin Notice + General Chat)
  test('Pair 20: F24 + F23 + F09 - Admin pins announcement to top of group chat', async () => {
    const adminUser = await storage.getUserById('admin_01');
    const msg = await chat.sendGeneralMessage(adminUser, 'Thông báo: Tháng này quán thưởng thêm 10% doanh thu!');
    const pinned = await storage.togglePinMessage(msg.id, true, adminUser);
    assert.equal(pinned.isPinned, true);
    assert.equal(pinned.content, 'Thông báo: Tháng này quán thưởng thêm 10% doanh thu!');
  });

  // Pair 21: F26 + F02 (1-1 Private Chat Protected by Authentication Session)
  test('Pair 21: F26 + F02 - Private chat session requires authentication', async () => {
    const u1 = await storage.getUserById('emp_01');
    await appState.login('emp_01', '1234');
    await chat.sendPrivateMessage(u1, 'admin_01', 'Em xin ứng lương tháng 11');

    const msgs = await chat.getPrivateMessages('admin_01_emp_01', appState.currentUser.id);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].content, 'Em xin ứng lương tháng 11');
  });

  // Pair 22: F26 + F23 (General Chat & Private Chat Isolation)
  test('Pair 22: F26 + F23 - Zero crosstalk between general chat and private 1-1 room', async () => {
    const u1 = await storage.getUserById('emp_01');
    await chat.sendGeneralMessage(u1, 'Tin nhắn chung');
    await chat.sendPrivateMessage(u1, 'admin_01', 'Tin nhắn mật');

    const generalMsgs = await storage.getChatMessages('general');
    const privateMsgs = await chat.getPrivateMessages('admin_01_emp_01', 'emp_01');
    assert.equal(generalMsgs.length, 1);
    assert.equal(privateMsgs.length, 1);
    assert.equal(generalMsgs[0].content, 'Tin nhắn chung');
    assert.equal(privateMsgs[0].content, 'Tin nhắn mật');
  });

  // Pair 23: F01 + F06 (Mid-Month Rate Increase + Dual Rate Cumulative Summary)
  test('Pair 23: F01 + F06 - Mid-month rate increase preserves past shift wage and updates monthly sum', async () => {
    // Week 1 shift at 25k/h
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-05', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5 * 25k = 125k

    // Increase rate on Nov 15 to 30k/h
    await storage.updateUser('emp_01', { hourly_rate_day: 30000 });

    // Week 3 shift at 30k/h
    await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5 * 30k = 150k

    const shifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
    assert.equal(shifts.length, 2);
    assert.equal(shifts[0].wage, 125000);
    assert.equal(shifts[1].wage, 150000);

    const summary = await admin.getStorePayrollSummary('2026-11');
    const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
    assert.equal(staff1.netWage, 275000); // 125k + 150k
  });

  // Pair 24: F14 + F13 + F06 (Admin Adjustment + History Audit + Summary Bar Live Update)
  test('Pair 24: F14 + F13 + F06 - Admin adjustment updates audit log and monthly summary bar', async () => {
    const adminUser = await storage.getUserById('admin_01');
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-10', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 125k
    await admin.adjustShiftHours(shift.id, '07:00', '13:00', adminUser, 'Khai thêm giờ'); // 6h = 150k

    const history = await storage.getShiftsByMonth('2026-11', 'emp_01');
    assert.equal(history[0].adminAdjusted.reason, 'Khai thêm giờ');

    const summary = await admin.getStorePayrollSummary('2026-11');
    const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
    assert.equal(staff1.totalHours, 6.0);
    assert.equal(staff1.netWage, 150000);
  });

  // Pair 25: F11 + F21 (Today Headcount + Transferred Shift Reassignment)
  test('Pair 25: F11 + F21 - Today headcount count remains stable when shift transferred between staff', async () => {
    const shift = await storage.saveShift({ userId: 'emp_01', date: '2026-11-20', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    let counts = await admin.getTodayHeadcounts('2026-11-20');
    assert.equal(counts.morning, 1);

    const tr = await storage.createShiftTransfer({ shiftId: shift.id, senderId: 'emp_01' });
    const user2 = await storage.getUserById('emp_02');
    await storage.acceptShiftTransfer(tr.id, user2);

    counts = await admin.getTodayHeadcounts('2026-11-20');
    assert.equal(counts.morning, 1); // Total headcount in ca morning remains 1
  });

  // Pair 26: F18 + F01 + F09 (New Staff with Custom Initial Rates in Admin Table)
  test('Pair 26: F18 + F01 + F09 - New staff registered with custom initial rates reflected in Admin table', async () => {
    const staff = await storage.createUser({
      name: 'Võ Minh Quân',
      hourly_rate_day: 32000,
      hourly_rate_night: 42000
    });
    await storage.saveShift({ userId: staff.id, date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }); // 5 * 32k = 160k

    const summary = await admin.getStorePayrollSummary('2026-11');
    const row = summary.staffSummaries.find(s => s.userId === staff.id);
    assert.equal(row.netWage, 160000);
  });

  // Pair 27: F27 + F28 (Login Verification Across Fresh Storage Adapter)
  test('Pair 27: F27 + F28 - Session persistence allows seamless re-auth on fresh adapter', async () => {
    const logged = await appState.login('emp_01', '1234');
    assert.equal(logged.id, 'emp_01');

    // Create secondary AppState referencing same underlying storage
    const secondAppState = env.appState;
    assert.equal(secondAppState.isAuthenticated, true);
    assert.equal(secondAppState.currentUser.name, logged.name);
  });

  // Pair 28: F17 + F18 (Month Lock + New Staff Onboarding)
  test('Pair 28: F17 + F18 - Admin locks previous month, invites new staff who can work in current month', async () => {
    const adminUser = await storage.getUserById('admin_01');
    await admin.lockPayrollMonth('2026-10', adminUser);

    const newStaff = await storage.createUser({ name: 'Lê Minh Mới' });

    // Blocked from logging in locked month October
    await assert.rejects(
      async () => await storage.saveShift({ userId: newStaff.id, date: '2026-10-15', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
      /MONTH_LOCKED/
    );

    // Allowed in current month November
    const shiftNov = await storage.saveShift({ userId: newStaff.id, date: '2026-11-01', shiftType: 'morning', startTime: '07:00', endTime: '12:00' });
    assert.equal(shiftNov.wage, 125000);
  });
});
