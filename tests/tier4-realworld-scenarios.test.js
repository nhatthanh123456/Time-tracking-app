/**
 * tests/tier4-realworld-scenarios.test.js
 * Tier 4: Real-World Multi-User Workload Simulations
 * 6 comprehensive end-to-end scenarios matching TEST_INFRA.md § Real-World Application Scenarios.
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

describe('Tier 4: Realistic End-to-End Multi-User Scenarios', () => {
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
  // Scenario 1: Full Month Attendance & Payroll for 25 Staff
  // -------------------------------------------------------------------------
  test('Scenario 1: Full Month Attendance & Payroll for 25 Staff (30 days, 120 shifts, 4 dots, total store fund)', async () => {
    const activeStaff = await storage.getActiveStaff();
    assert.equal(activeStaff.length, 25, 'Should have exactly 25 active staff members');

    const shiftTypes = ['morning', 'afternoon', 'evening', 'night'];
    let totalExpectedHours = 0;
    let totalExpectedShiftWage = 0;

    // Simulate 30 days of attendance in November 2026
    for (let day = 1; day <= 30; day++) {
      const dayStr = String(day).padStart(2, '0');
      const date = `2026-11-${dayStr}`;

      for (let sIdx = 0; sIdx < 4; sIdx++) {
        const type = shiftTypes[sIdx];
        const cfg = SHIFT_CONFIG[type];
        // Rotate across 25 staff members evenly
        const staffIndex = ((day - 1) * 4 + sIdx) % 25;
        const staff = activeStaff[staffIndex];

        const saved = await storage.saveShift({
          userId: staff.id,
          date,
          shiftType: type,
          startTime: cfg.start,
          endTime: cfg.end
        });

        totalExpectedHours += (saved.totalDayHours + saved.totalNightHours);
        totalExpectedShiftWage += saved.wage;
      }

      // Check daily headcount
      const headcounts = await admin.getTodayHeadcounts(date);
      assert.equal(headcounts.morning, 1, `Day ${day} morning count`);
      assert.equal(headcounts.afternoon, 1, `Day ${day} afternoon count`);
      assert.equal(headcounts.evening, 1, `Day ${day} evening count`);
      assert.equal(headcounts.night, 1, `Day ${day} night count`);
      assert.equal(headcounts.totalActiveToday, 4, `Day ${day} total active count`);
    }

    // Verify 120 total shifts logged
    const allShifts = await storage.getShiftsByMonth('2026-11');
    assert.equal(allShifts.length, 120, 'Should have logged exactly 120 shifts in 30 days');

    // Expected daily total = 5h + 6h + 5.5h + 7.5h = 24.0h
    // 30 days * 24.0h = 720.0 hours
    assert.equal(totalExpectedHours, 720.0, 'Total hours should be exactly 720.0');

    // Expected daily wage = 125k + 150k + 137.5k + 262.5k = 675,000 VND
    // 30 days * 675,000 = 20,250,000 VND
    assert.equal(totalExpectedShiftWage, 20250000, 'Total store shift wage should be exactly 20,250,000 VND');

    // Verify Admin Store Payroll Fund summary
    const storeSummary = await admin.getStorePayrollSummary('2026-11');
    assert.equal(storeSummary.staffCount, 25);
    assert.equal(storeSummary.storeTotalHours, 720.0);
    assert.equal(storeSummary.storeTotalShiftWage, 20250000);
    assert.equal(storeSummary.storeNetPayrollFund, 20250000);

    // Verify all 25 staff have shifts assigned and non-zero wages
    for (const staffSum of storeSummary.staffSummaries) {
      assert.ok(staffSum.totalShifts >= 4, `${staffSum.userName} should have at least 4 shifts`);
      assert.ok(staffSum.netWage > 0, `${staffSum.userName} should have positive net wage`);
    }

    // Verify day 15 has 4 distinct dots
    const day15Shifts = allShifts.filter(s => s.date === '2026-11-15');
    const day15Colors = day15Shifts.map(s => SHIFT_CONFIG[s.shiftType].color);
    assert.deepEqual(day15Colors, ['#F59E0B', '#10B981', '#F97316', '#8B5CF6']);
  });

  // -------------------------------------------------------------------------
  // Scenario 2: Shift Handover & Autonomous Transfer Race Condition
  // -------------------------------------------------------------------------
  test('Scenario 2: Shift Handover & Autonomous Transfer Race Condition (P2P Swap without Admin, Race Protection)', async () => {
    // Staff A (emp_01) is booked for Night shift on 2026-11-20 (23:30 - 07:00, 7.5h, 262.5k)
    const shift = await storage.saveShift({
      userId: 'emp_01',
      date: '2026-11-20',
      shiftType: 'night',
      startTime: '23:30',
      endTime: '07:00'
    });
    assert.equal(shift.wage, 262500);

    const initialStoreFund = (await admin.getStorePayrollSummary('2026-11')).storeNetPayrollFund;

    // Staff A posts open transfer to general chat
    const userA = await storage.getUserById('emp_01');
    const transfer = await storage.createShiftTransfer({
      shiftId: shift.id,
      senderId: 'emp_01',
      senderName: userA.name
    });

    const chatMsg = await chat.sendGeneralMessage(userA, 'Mình bận việc đột xuất cần nhượng ca khuya hôm nay!', null, transfer);
    assert.ok(chatMsg.transferData);
    assert.equal(chatMsg.transferData.id, transfer.id);

    // Verify shift status is transfer_pending
    const shiftsAfterOffer = await storage.getShifts();
    const offeredShift = shiftsAfterOffer.find(s => s.id === shift.id);
    assert.equal(offeredShift.status, 'transfer_pending');

    // Two colleagues see the card and attempt concurrent acceptance via Promise.allSettled
    const userB = await storage.getUserById('emp_02');
    const userC = await storage.getUserById('emp_03');

    const results = await Promise.allSettled([
      storage.acceptShiftTransfer(transfer.id, userB),
      storage.acceptShiftTransfer(transfer.id, userC)
    ]);

    const fulfilled = results.filter(r => r.status === 'fulfilled');
    const rejected = results.filter(r => r.status === 'rejected');

    assert.equal(fulfilled.length, 1, 'Only one staff member can claim the shift');
    assert.equal(rejected.length, 1, 'Concurrent competing claim must be rejected');
    assert.match(rejected[0].reason.message, /TRANSFER_ALREADY_ACCEPTED|đã được nhận/i);

    const claimResult = fulfilled[0].value;
    assert.equal(claimResult.success, true);
    assert.equal(claimResult.transfer.status, 'accepted');

    const winnerId = claimResult.shift.userId;
    const loserId = winnerId === 'emp_02' ? 'emp_03' : 'emp_02';

    // Verify wage and hours successfully transferred from A to winning colleague
    const userAShifts = await storage.getShiftsByMonth('2026-11', 'emp_01');
    const winnerShifts = await storage.getShiftsByMonth('2026-11', winnerId);
    const loserShifts = await storage.getShiftsByMonth('2026-11', loserId);
    assert.equal(userAShifts.length, 0, 'Staff A has 0 shifts left');
    assert.equal(winnerShifts.length, 1, 'Winning staff now has 1 shift');
    assert.equal(loserShifts.length, 0, 'Competing staff has 0 shifts');
    assert.ok(winnerShifts[0].transferredFrom);
    assert.equal(winnerShifts[0].transferredFrom.senderId, 'emp_01');

    // Store total fund remains unchanged
    const finalStoreFund = (await admin.getStorePayrollSummary('2026-11')).storeNetPayrollFund;
    assert.equal(finalStoreFund, initialStoreFund);
  });

  // -------------------------------------------------------------------------
  // Scenario 3: Mid-Month Rate Revision & Custom Hours Tweaking
  // -------------------------------------------------------------------------
  test('Scenario 3: Mid-Month Rate Revision & Custom Hours Tweaking (Continuous Timeline Math & Admin Review)', async () => {
    // Staff A starts with Day 25,000 / Night 35,000
    // Week 1: 5 Morning shifts (5h each = 25h = 625,000 VND)
    for (let day = 1; day <= 5; day++) {
      await storage.saveShift({
        userId: 'emp_01',
        date: `2026-11-0${day}`,
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
    }

    // Mid-month rate revision: Admin increases Staff A's rates on Nov 15
    await storage.updateUser('emp_01', {
      hourly_rate_day: 30000,
      hourly_rate_night: 40000
    });

    // Day 16: Staff A works custom early arrival shift: 06:45 to 12:15
    // 06:45 - 07:00: 15 mins Night = 0.25h * 40,000 = 10,000 VND
    // 07:00 - 12:15: 315 mins Day = 5.25h * 30,000 = 157,500 VND
    // Total wage = 167,500 VND
    const customShift = await storage.saveShift({
      userId: 'emp_01',
      date: '2026-11-16',
      shiftType: 'morning',
      startTime: '06:45',
      endTime: '12:15'
    });
    assert.equal(customShift.totalNightHours, 0.25);
    assert.equal(customShift.totalDayHours, 5.25);
    assert.equal(customShift.wage, 167500);

    // Day 20: Admin reviews shift logs and discovers staff was 15 mins late for duty start (trim to 07:00 - 12:15)
    const adminUser = await storage.getUserById('admin_01');
    const adjustedShift = await admin.adjustShiftHours(
      customShift.id,
      '07:00',
      '12:15',
      adminUser,
      'Điều chỉnh trừ 15 phút đi trễ'
    );
    // 07:00 to 12:15 = 5.25h Day * 30,000 = 157,500 VND (0 night hours)
    assert.equal(adjustedShift.totalNightHours, 0);
    assert.equal(adjustedShift.totalDayHours, 5.25);
    assert.equal(adjustedShift.wage, 157500);
    assert.equal(adjustedShift.adminAdjusted.reason, 'Điều chỉnh trừ 15 phút đi trễ');

    // Verify monthly totals:
    // Week 1 shifts: 5 * 125,000 = 625,000 VND
    // Adjusted shift: 157,500 VND
    // Total net wage: 782,500 VND
    const summary = await admin.getStorePayrollSummary('2026-11');
    const staff1 = summary.staffSummaries.find(s => s.userId === 'emp_01');
    assert.equal(staff1.totalShifts, 6);
    assert.equal(staff1.totalHours, 30.25); // 25h + 5.25h
    assert.equal(staff1.netWage, 782500);
  });

  // -------------------------------------------------------------------------
  // Scenario 4: Monthly Payroll Lock & Post-Lock Tamper Protection
  // -------------------------------------------------------------------------
  test('Scenario 4: Monthly Payroll Lock & Post-Lock Tamper Protection (Freezes Past Records)', async () => {
    // 10 shifts logged in October 2026
    for (let i = 1; i <= 10; i++) {
      const day = String(i).padStart(2, '0');
      await storage.saveShift({
        userId: 'emp_01',
        date: `2026-10-${day}`,
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
    }

    const preLockSummary = await admin.getStorePayrollSummary('2026-10');
    assert.equal(preLockSummary.storeTotalShiftWage, 1250000); // 10 * 125k

    // Admin locks October payroll
    const adminUser = await storage.getUserById('admin_01');
    const lockRecord = await admin.lockPayrollMonth('2026-10', adminUser);
    assert.equal(lockRecord.locked, true);
    assert.equal(lockRecord.totalWageFund, 1250000);

    // Tamper attempt 1: Clock in new shift in locked month -> REJECTED
    await assert.rejects(
      async () => await storage.saveShift({ userId: 'emp_01', date: '2026-10-25', shiftType: 'morning', startTime: '07:00', endTime: '12:00' }),
      /MONTH_LOCKED/
    );

    // Tamper attempt 2: Delete existing shift in locked month -> REJECTED
    const octShifts = await storage.getShiftsByMonth('2026-10', 'emp_01');
    await assert.rejects(
      async () => await storage.deleteShift(octShifts[0].id),
      /MONTH_LOCKED/
    );

    // Tamper attempt 3: Admin tries to tweak hours in locked month without unlocking -> REJECTED
    await assert.rejects(
      async () => await admin.adjustShiftHours(octShifts[0].id, '07:00', '14:00', adminUser),
      /MONTH_LOCKED/
    );

    // Tamper attempt 4: Add bonus/penalty to locked month -> REJECTED
    await assert.rejects(
      async () => await storage.addAdjustment({ userId: 'emp_01', yearMonth: '2026-10', type: 'bonus', amount: 50000, reason: 'Thưởng' }),
      /MONTH_LOCKED/
    );

    // Verify unlocked month (November) accepts new shifts without issue
    const novShift = await storage.saveShift({
      userId: 'emp_01',
      date: '2026-11-01',
      shiftType: 'morning',
      startTime: '07:00',
      endTime: '12:00'
    });
    assert.equal(novShift.wage, 125000);
  });

  // -------------------------------------------------------------------------
  // Scenario 5: Staff Lifecycle: Invite QR, Attendance, Bonus/Penalty, Termination
  // -------------------------------------------------------------------------
  test('Scenario 5: Staff Lifecycle: Invite QR, Attendance, Bonus/Penalty, Termination (Full Audit Trail)', async () => {
    // 1. Admin creates invite for 26th staff member
    const newStaff = await storage.createUser({
      name: 'Võ Quốc Tuấn',
      role: 'staff',
      pin: '1234'
    });
    assert.ok(newStaff.id.startsWith('user_') || newStaff.id.startsWith('emp_'));

    // 2. Staff logs in with default PIN '1234'
    const logged = await appState.login(newStaff.id, '1234');
    assert.equal(logged.name, 'Võ Quốc Tuấn');

    // 3. Staff updates PIN to '8888' for privacy
    await storage.updateUser(newStaff.id, { pin: '8888' });
    appState.logout();
    const reAuth = await appState.login(newStaff.id, '8888');
    assert.equal(reAuth.id, newStaff.id);

    // 4. Staff logs 5 Morning shifts (5 * 125k = 625k) and 1 Night shift (262.5k)
    for (let i = 1; i <= 5; i++) {
      await storage.saveShift({
        userId: newStaff.id,
        date: `2026-11-0${i}`,
        shiftType: 'morning',
        startTime: '07:00',
        endTime: '12:00'
      });
    }
    await storage.saveShift({
      userId: newStaff.id,
      date: '2026-11-06',
      shiftType: 'night',
      startTime: '23:30',
      endTime: '07:00'
    });

    // 5. Admin adds Tip bonus (+100,000 VND) and Late penalty (-30,000 VND)
    await storage.addAdjustment({
      userId: newStaff.id,
      yearMonth: '2026-11',
      type: 'bonus',
      amount: 100000,
      reason: 'Tip khách hàng chia theo ca'
    });
    await storage.addAdjustment({
      userId: newStaff.id,
      yearMonth: '2026-11',
      type: 'penalty',
      amount: 30000,
      reason: 'Đi trễ 20 phút ngày 03/11'
    });

    // Base: 625k + 262.5k = 887,500 VND. Net: 887.5k + 100k - 30k = 957,500 VND
    let summary = await admin.getStorePayrollSummary('2026-11');
    let staffRecord = summary.staffSummaries.find(s => s.userId === newStaff.id);
    assert.equal(staffRecord.netWage, 957500);

    // 6. Staff resigns at end of month -> Admin deactivates staff account
    await storage.deleteUser(newStaff.id);

    // Verify staff cannot log in anymore
    await assert.rejects(
      async () => await appState.login(newStaff.id, '8888'),
      /USER_INACTIVE/
    );

    // Verify historical payout and completed shifts are preserved
    const shiftsAfterResign = await storage.getShiftsByMonth('2026-11', newStaff.id);
    assert.equal(shiftsAfterResign.length, 6, 'Historical shifts must not be deleted');

    summary = await admin.getStorePayrollSummary('2026-11');
    staffRecord = summary.staffSummaries.find(s => s.userId === newStaff.id);
    assert.equal(staffRecord.isActive, false);
    assert.equal(staffRecord.netWage, 957500, 'Historical payout retained');
  });

  // -------------------------------------------------------------------------
  // Scenario 6: Realtime Dual-Role Chat & Confidential 1-1 Channel
  // -------------------------------------------------------------------------
  test('Scenario 6: Realtime Dual-Role Chat & Confidential 1-1 Channel (Strict Privacy Boundary)', async () => {
    const adminUser = await storage.getUserById('admin_01');
    const userA = await storage.getUserById('emp_01');
    const userB = await storage.getUserById('emp_02');
    const userC = await storage.getUserById('emp_03');

    // 1. Admin pins store announcement in general chat
    const notice = await chat.sendGeneralMessage(
      adminUser,
      'Nội quy quán: Luôn vệ sinh máy pha espresso sạch sẽ trước khi giao ca!'
    );
    await storage.togglePinMessage(notice.id, true, adminUser);

    // 2. Staff A and B participate in general chat
    await chat.sendGeneralMessage(userA, 'Em đã lau dọn sạch sẽ rồi ạ! ☕');
    await chat.sendGeneralMessage(userB, 'Em đang trên đường đến nhận ca chiều!');

    const generalMsgs = await storage.getChatMessages('general');
    assert.equal(generalMsgs.length, 3);
    assert.equal(generalMsgs.find(m => m.isPinned).content, notice.content);

    // 3. Staff A opens private 1-1 chat with Owner/Admin
    const privateRoomId = chat.getPrivateRoomId(userA.id, adminUser.id);
    assert.equal(privateRoomId, 'admin_01_emp_01');

    await chat.sendPrivateMessage(
      userA,
      adminUser.id,
      'Anh ơi cho em xin ứng trước 1.000.000đ tiền lương tháng này có việc gấp ạ'
    );
    await chat.sendPrivateMessage(
      adminUser,
      userA.id,
      'Ok em, anh đã duyệt và chuyển khoản 1tr rồi nhé'
    );

    // 4. Verify Staff A and Admin can read their private conversation
    const staffAView = await chat.getPrivateMessages(privateRoomId, userA.id);
    const adminView = await chat.getPrivateMessages(privateRoomId, adminUser.id);
    assert.equal(staffAView.length, 2);
    assert.equal(adminView.length, 2);

    // 5. Strict Privacy Boundary: Staff B and Staff C attempt to read private room
    const staffBView = await chat.getPrivateMessages(privateRoomId, userB.id);
    const staffCView = await chat.getPrivateMessages(privateRoomId, userC.id);
    const anonView = await chat.getPrivateMessages(privateRoomId, null);

    assert.equal(staffBView.length, 0, 'Staff B must be blocked from reading 1-1 chat');
    assert.equal(staffCView.length, 0, 'Staff C must be blocked from reading 1-1 chat');
    assert.equal(anonView.length, 0, 'Anonymous query must be blocked from reading 1-1 chat');

    // 6. Verify private messages never leaked into general chat
    const updatedGeneral = await storage.getChatMessages('general');
    assert.equal(updatedGeneral.length, 3, 'General chat count unchanged');
    assert.ok(!updatedGeneral.some(m => m.content.includes('ứng trước')));
  });
});
