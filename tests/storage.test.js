import test from 'node:test';
import assert from 'node:assert/strict';
import { Storage } from '../src/js/storage.js';
import { AppState } from '../src/js/state.js';

test('Storage Adapter - Initial Seeding (1 Admin + 25 Staff)', async () => {
  await Storage._resetForTesting();

  const users = await Storage.getUsers();
  assert.ok(users.length >= 26, `Expected at least 26 users, got ${users.length}`);

  const admin = users.find(u => u.role === 'admin');
  assert.ok(admin, 'Admin must exist in seeded users');
  assert.equal(admin.id, 'admin_01');
  assert.equal(admin.name, 'Nguyễn Quốc Huy');

  const staffList = users.filter(u => u.role === 'staff');
  assert.ok(staffList.length >= 25, 'At least 25 staff members must be seeded');
});

test('Storage Adapter - User CRUD Operations', async () => {
  await Storage._resetForTesting();

  // Get user by ID
  const emp1 = await Storage.getUserById('emp_01');
  assert.ok(emp1);
  assert.equal(emp1.name, 'Lê Hoàng Long');

  // Create new user
  const created = await Storage.createUser({
    id: 'emp_test_99',
    name: 'Nhân Viên Thử Nghiệm',
    role: 'staff',
    position: 'Phục vụ',
    phone: '0988888888',
    hourly_rate_day: 25000,
    hourly_rate_night: 35000
  });
  assert.equal(created.id, 'emp_test_99');

  const fetched = await Storage.getUserById('emp_test_99');
  assert.equal(fetched.name, 'Nhân Viên Thử Nghiệm');

  // Update user
  const updated = await Storage.updateUser('emp_test_99', { phone: '0977777777' });
  assert.equal(updated.phone, '0977777777');

  // Delete user (soft-delete status)
  await Storage.deleteUser('emp_test_99');
  const allUsers = await Storage.getUsers();
  assert.ok(!allUsers.some(u => u.id === 'emp_test_99'), 'Deleted user must be excluded from active users list');
});

test('Storage Adapter - Shifts CRUD & Month Lock Enforcement', async () => {
  await Storage._resetForTesting();

  // Query shifts by month
  const novShifts = await Storage.getShiftsByMonth('2026-11');
  assert.ok(novShifts.length > 0, 'Seeded November shifts should be present');

  // Query shifts for specific user
  const emp1Shifts = await Storage.getShiftsByMonth('2026-11', 'emp_01');
  assert.ok(emp1Shifts.every(s => (s.userId || s.user_id) === 'emp_01'));

  // Save new shift in unlocked month
  const newShift = await Storage.saveShift({
    userId: 'emp_01',
    userName: 'Lê Hoàng Long',
    date: '2026-11-25',
    startTime: '07:00',
    endTime: '12:00',
    rateDay: 28000,
    rateNight: 38000
  });
  assert.ok(newShift.id);
  assert.equal(newShift.wage, 140000); // 5h * 28,000

  // Month Lock Protection Test
  await Storage.setMonthLock('2026-10', { isLocked: true, lockedBy: 'admin_01' });
  const lock = await Storage.getMonthLock('2026-10');
  assert.equal(lock.isLocked, true);

  // Attempt to save shift in locked month should throw
  await assert.rejects(
    async () => {
      await Storage.saveShift({
        userId: 'emp_01',
        date: '2026-10-15',
        startTime: '07:00',
        endTime: '12:00'
      });
    },
    /khóa sổ/i
  );

  // Unlock month and confirm write succeeds
  await Storage.setMonthLock('2026-10', { isLocked: false });
  const shiftOct = await Storage.saveShift({
    userId: 'emp_01',
    date: '2026-10-15',
    startTime: '07:00',
    endTime: '12:00'
  });
  assert.ok(shiftOct.id);

  // Delete shift
  const deleteResult = await Storage.deleteShift(shiftOct.id);
  assert.equal(deleteResult.success, true);
});

test('Storage Adapter - Adjustments (Bonus/Penalty)', async () => {
  await Storage._resetForTesting();

  const adjs = await Storage.getAdjustments('2026-11');
  assert.ok(adjs.length >= 3, 'Seeded adjustments should be present');

  // Add new adjustment
  const bonus = await Storage.addAdjustment({
    userId: 'emp_03',
    userName: 'Nguyễn Văn Tuấn',
    yearMonth: '2026-11',
    type: 'bonus',
    amount: 80000,
    reason: 'Hỗ trợ ca đột xuất cuối tuần'
  });
  assert.equal(bonus.amount, 80000);
  assert.equal(bonus.type, 'bonus');

  const emp3Adjs = await Storage.getAdjustments('2026-11', 'emp_03');
  assert.ok(emp3Adjs.some(a => a.id === bonus.id));
});

test('Storage Adapter - Autonomous Shift Transfer Flow (F20, F21, F22)', async () => {
  await Storage._resetForTesting();

  // Create a shift for emp_01
  const shift = await Storage.saveShift({
    userId: 'emp_01',
    userName: 'Lê Hoàng Long',
    date: '2026-11-28',
    shiftType: 'morning',
    startTime: '07:00',
    endTime: '12:00',
    rateDay: 28000,
    rateNight: 38000
  });

  // emp_01 creates transfer request
  const transfer = await Storage.createShiftTransfer({
    shiftId: shift.id,
    senderUserId: 'emp_01',
    senderName: 'Lê Hoàng Long',
    note: 'Bận việc gia đình cần nhượng lại ca'
  });
  assert.equal(transfer.status, 'pending');

  const pendingList = await Storage.getPendingTransfers();
  assert.ok(pendingList.some(t => t.id === transfer.id));

  // Test self-acceptance prevention: emp_01 cannot accept their own shift
  const emp1User = await Storage.getUserById('emp_01');
  await assert.rejects(
    async () => {
      await Storage.acceptShiftTransfer(transfer.id, emp1User);
    },
    /chính mình/i
  );

  // emp_04 accepts the shift transfer
  // emp_04 has dayRate = 25000, nightRate = 35000
  const emp4User = await Storage.getUserById('emp_04');
  const acceptResult = await Storage.acceptShiftTransfer(transfer.id, emp4User);
  assert.equal(acceptResult.success, true);
  assert.equal(acceptResult.shift.userId, 'emp_04');
  assert.equal(acceptResult.shift.userName, 'Phạm Thu Hà');
  // Re-evaluated wage with emp_04 rates (5h * 25,000 = 125,000)
  assert.equal(acceptResult.shift.wage, 125000);
  assert.equal(acceptResult.shift.transferHistory.length, 1);
  assert.equal(acceptResult.transfer.status, 'accepted');

  // Duplicate acceptance attempt should throw
  const emp5User = await Storage.getUserById('emp_05');
  await assert.rejects(
    async () => {
      await Storage.acceptShiftTransfer(transfer.id, emp5User);
    },
    /đã được nhận/i
  );
});

test('Storage Adapter - Chat Messages & Pinning (F23, F24, F26)', async () => {
  await Storage._resetForTesting();

  // Send general message
  const msg = await Storage.sendChatMessage({
    channelType: 'general',
    roomId: 'general',
    senderId: 'emp_01',
    senderName: 'Lê Hoàng Long',
    senderRole: 'staff',
    text: 'Chào mọi người, chúc một ngày làm việc vui vẻ!'
  });
  assert.ok(msg.id);

  const generalMsgs = await Storage.getChatMessages('general', 'general');
  assert.ok(generalMsgs.some(m => m.id === msg.id));

  // Chat Privacy test: Private room between admin_01 and emp_01
  const privMsg = await Storage.sendChatMessage({
    channelType: 'private',
    roomId: 'admin_01_emp_01',
    senderId: 'emp_01',
    senderName: 'Lê Hoàng Long',
    text: 'Em đã nộp đơn nghỉ phép thứ 6 tuần này ạ'
  });

  const roomMessages = await Storage.getChatMessages('private', 'admin_01_emp_01');
  assert.ok(roomMessages.some(m => m.id === privMsg.id));

  // Different room must NOT see this message
  const otherRoomMessages = await Storage.getChatMessages('private', 'admin_01_emp_02');
  assert.ok(!otherRoomMessages.some(m => m.id === privMsg.id));

  // Pinning: Admin can pin message
  const admin = await Storage.getUserById('admin_01');
  const pinned = await Storage.togglePinMessage(msg.id, true, admin);
  assert.equal(pinned.isPinned, true);

  // Staff CANNOT pin message (must throw error)
  const staff = await Storage.getUserById('emp_01');
  await assert.rejects(
    async () => {
      await Storage.togglePinMessage(msg.id, false, staff);
    },
    /Quản trị viên/i
  );
});

test('State Manager - AppState Pub/Sub Events', () => {
  let eventFired = false;
  let receivedUser = null;

  const unsubscribe = AppState.subscribe('auth:change', (user) => {
    eventFired = true;
    receivedUser = user;
  });

  const testUser = { id: 'admin_01', name: 'Nguyễn Quốc Huy', role: 'admin' };
  AppState.setCurrentUser(testUser);

  assert.equal(eventFired, true);
  assert.equal(receivedUser.id, 'admin_01');
  assert.equal(AppState.isAuthenticated, true);

  // Logout
  AppState.logout();
  assert.equal(AppState.currentUser, null);
  assert.equal(AppState.isAuthenticated, false);

  unsubscribe();
});
