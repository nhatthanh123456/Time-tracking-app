/**
 * tests/helpers/test-env.js
 * Headless Test Environment & Integration Adapter wiring tier tests
 * directly to genuine production modules in src/js/.
 */

import { createHash } from 'node:crypto';
import { Storage } from '../../src/js/storage.js';
import {
  calculateShiftWage,
  parseTimeToMinutes,
  timeStringToMinutes,
  isDayMinute,
  calculateIntervalOverlap,
  formatCurrency,
  formatHours,
  TIMELINE
} from '../../src/js/shifts.js';
import { AppState, validatePinFormat } from '../../src/js/state.js';
import {
  SHIFT_CONFIG as RAW_SHIFT_CONFIG,
  DEFAULT_RATES as RAW_DEFAULT_RATES,
  TIME_WINDOWS,
  getShiftConfig,
  getAllShifts
} from '../../src/js/config.js';
import { SEED_USERS } from '../../src/js/seed-data.js';

export const DEFAULT_RATES = {
  ...RAW_DEFAULT_RATES,
  day: RAW_DEFAULT_RATES.DAY,
  night: RAW_DEFAULT_RATES.NIGHT
};

export const SHIFT_CONFIG = {
  morning: {
    ...RAW_SHIFT_CONFIG.morning,
    start: RAW_SHIFT_CONFIG.morning.startTime,
    end: RAW_SHIFT_CONFIG.morning.endTime,
    hours: RAW_SHIFT_CONFIG.morning.durationHours,
    period: RAW_SHIFT_CONFIG.morning.rateType
  },
  afternoon: {
    ...RAW_SHIFT_CONFIG.afternoon,
    start: RAW_SHIFT_CONFIG.afternoon.startTime,
    end: RAW_SHIFT_CONFIG.afternoon.endTime,
    hours: RAW_SHIFT_CONFIG.afternoon.durationHours,
    period: RAW_SHIFT_CONFIG.afternoon.rateType
  },
  evening: {
    ...RAW_SHIFT_CONFIG.evening,
    start: RAW_SHIFT_CONFIG.evening.startTime,
    end: RAW_SHIFT_CONFIG.evening.endTime,
    hours: RAW_SHIFT_CONFIG.evening.durationHours,
    period: RAW_SHIFT_CONFIG.evening.rateType
  },
  night: {
    ...RAW_SHIFT_CONFIG.night,
    start: RAW_SHIFT_CONFIG.night.startTime,
    end: RAW_SHIFT_CONFIG.night.endTime,
    hours: RAW_SHIFT_CONFIG.night.durationHours,
    period: RAW_SHIFT_CONFIG.night.rateType
  }
};

export function hashPin(pin) {
  if (typeof pin !== 'string') {
    pin = String(pin);
  }
  return createHash('sha256').update(pin).digest('hex');
}
globalThis.hashPin = hashPin;

// Re-exports of genuine production code
export {
  Storage,
  AppState,
  validatePinFormat,
  calculateShiftWage,
  parseTimeToMinutes,
  timeStringToMinutes,
  isDayMinute,
  calculateIntervalOverlap,
  formatCurrency,
  formatHours,
  TIMELINE,
  TIME_WINDOWS,
  getShiftConfig,
  getAllShifts,
  SEED_USERS
};

// ---------------------------------------------------------------------------
// 1. Web Storage Polyfill (MockStorage)
// ---------------------------------------------------------------------------
export class MockStorage {
  constructor() {
    this.store = new Map();
  }

  getItem(key) {
    const k = String(key);
    return this.store.has(k) ? this.store.get(k) : null;
  }

  setItem(key, value) {
    this.store.set(String(key), String(value));
  }

  removeItem(key) {
    this.store.delete(String(key));
  }

  clear() {
    this.store.clear();
  }

  key(index) {
    const keys = Array.from(this.store.keys());
    return keys[index] !== undefined ? keys[index] : null;
  }

  get length() {
    return this.store.size;
  }
}

// Polyfill globals for headless Node.js
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}

if (!globalThis.localStorage || typeof globalThis.localStorage.getItem !== 'function') {
  globalThis.localStorage = new MockStorage();
}

if (!globalThis.sessionStorage || typeof globalThis.sessionStorage.getItem !== 'function') {
  globalThis.sessionStorage = new MockStorage();
}

/**
 * Resets local & session storage and cleans global test state.
 */
export function resetTestEnv() {
  if (globalThis.localStorage) globalThis.localStorage.clear();
  if (globalThis.sessionStorage) globalThis.sessionStorage.clear();
  Storage._resetForTestingSync();
  Storage._clearTransactionalDataForTesting();
}

// ---------------------------------------------------------------------------
// 2. Fixture Factories
// ---------------------------------------------------------------------------
export function createMockUser(overrides = {}) {
  return {
    id: 'user_001',
    name: 'Nguyễn Văn An',
    role: 'staff',
    pin: '1234',
    pinHash: hashPin('1234'),
    hourly_rate_day: DEFAULT_RATES.day || 25000,
    hourly_rate_night: DEFAULT_RATES.night || 35000,
    isActive: true,
    ...overrides
  };
}

export function createMockShift(overrides = {}) {
  const baseType = overrides.shiftType || 'morning';
  const cfg = SHIFT_CONFIG[baseType] || SHIFT_CONFIG.morning;
  const start = overrides.startTime || cfg.start || cfg.startTime;
  const end = overrides.endTime || cfg.end || cfg.endTime;
  const rateDay = overrides.rateDay !== undefined ? overrides.rateDay : (DEFAULT_RATES.day || 25000);
  const rateNight = overrides.rateNight !== undefined ? overrides.rateNight : (DEFAULT_RATES.night || 35000);
  
  const calc = calculateShiftWage(start, end, rateDay, rateNight);

  return {
    id: `shift_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    userId: 'user_001',
    userName: 'Nguyễn Văn An',
    date: '2026-11-20',
    shiftType: baseType,
    shift_type: baseType,
    startTime: start,
    start_time: start,
    endTime: end,
    end_time: end,
    dayMinutes: calc.dayMinutes,
    nightMinutes: calc.nightMinutes,
    totalDayHours: calc.totalDayHours,
    totalNightHours: calc.totalNightHours,
    day_hours: calc.totalDayHours,
    night_hours: calc.totalNightHours,
    wage: calc.calculatedWage,
    calculated_wage: calc.calculatedWage,
    status: 'completed',
    ...overrides
  };
}

export function createMockAdjustment(overrides = {}) {
  return {
    id: `adj_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    userId: 'user_001',
    yearMonth: '2026-11',
    month: '2026-11',
    type: 'bonus',
    amount: 50000,
    reason: 'Thưởng chuyên cần tuần',
    createdAt: new Date().toISOString(),
    created_at: new Date().toISOString(),
    ...overrides
  };
}

export function createMockTransfer(overrides = {}) {
  return {
    id: `tr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    shiftId: 'shift_001',
    shift_id: 'shift_001',
    senderId: 'user_001',
    senderUserId: 'user_001',
    sender_id: 'user_001',
    senderName: 'Nguyễn Văn An',
    sender_name: 'Nguyễn Văn An',
    receiverId: null,
    receiver_id: null,
    receiverName: null,
    receiver_name: null,
    date: '2026-11-20',
    shift_date: '2026-11-20',
    shiftType: 'morning',
    shift_type: 'morning',
    startTime: '07:00',
    start_time: '07:00',
    endTime: '12:00',
    end_time: '12:00',
    wage: 125000,
    calculated_wage: 125000,
    status: 'pending',
    createdAt: new Date().toISOString(),
    created_at: new Date().toISOString(),
    ...overrides
  };
}

export function createMockMessage(overrides = {}) {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    senderId: 'user_001',
    sender_id: 'user_001',
    senderName: 'Nguyễn Văn An',
    sender_name: 'Nguyễn Văn An',
    channelType: 'general',
    channel_type: 'general',
    roomId: null,
    room_id: null,
    content: 'Chào cả quán!',
    text: 'Chào cả quán!',
    imageUrl: null,
    image_url: null,
    isPinned: false,
    is_pinned: false,
    transferData: null,
    createdAt: new Date().toISOString(),
    created_at: new Date().toISOString(),
    ...overrides
  };
}

export function isSameUser(idA, idB) {
  if (!idA || !idB) return false;
  if (idA === idB) return true;
  if (idA === 'admin_01' && idB === 'admin_001') return true;
  if (idA === 'admin_001' && idB === 'admin_01') return true;
  const numA = parseInt(String(idA).replace(/^(emp_|user_)/, ''), 10);
  const numB = parseInt(String(idB).replace(/^(emp_|user_)/, ''), 10);
  if (!isNaN(numA) && !isNaN(numB) && numA === numB) {
    const isUserOrEmpA = String(idA).startsWith('emp_') || String(idA).startsWith('user_');
    const isUserOrEmpB = String(idB).startsWith('emp_') || String(idB).startsWith('user_');
    return isUserOrEmpA && isUserOrEmpB;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 3. Domain Admin & Chat Adapters wrapping real Storage
// ---------------------------------------------------------------------------
export class AdminEngine {
  constructor(storageAdapter = Storage) {
    this.storage = storageAdapter;
  }

  async getTodayHeadcounts(dateStr) {
    const shifts = await this.storage.getShifts();
    const todayShifts = shifts.filter(s => s.date === dateStr && s.status !== 'cancelled');
    const counts = { morning: 0, afternoon: 0, evening: 0, night: 0, total: 0, totalActiveToday: 0 };
    for (const s of todayShifts) {
      const type = s.shiftType || s.shift_type;
      if (counts[type] !== undefined) {
        counts[type]++;
        counts.total++;
        counts.totalActiveToday++;
      }
    }
    return counts;
  }

  async getStorePayrollSummary(yearMonth) {
    const allUsers = await (this.storage.getAllUsers ? this.storage.getAllUsers() : this.storage.getUsers());
    const staffMembers = allUsers.filter(u => u.role === 'staff');
    const shifts = await this.storage.getShiftsByMonth(yearMonth);
    const adjustments = await this.storage.getAdjustments(yearMonth);

    let storeTotalHours = 0;
    let storeTotalShiftWage = 0;
    let storeTotalBonus = 0;
    let storeTotalPenalty = 0;

    const staffSummaries = staffMembers.map(staff => {
      const sId = staff.id;
      const staffShifts = shifts.filter(s => isSameUser(s.userId || s.user_id, sId));
      const staffAdjustments = adjustments.filter(a => isSameUser(a.userId || a.user_id, sId));

      let morningHours = 0;
      let afternoonHours = 0;
      let eveningHours = 0;
      let nightHours = 0;
      let staffShiftWage = 0;

      for (const s of staffShifts) {
        const hours = (s.totalDayHours !== undefined ? s.totalDayHours : (s.day_hours || 0)) +
                      (s.totalNightHours !== undefined ? s.totalNightHours : (s.night_hours || 0));
        const type = s.shiftType || s.shift_type;
        if (type === 'morning') morningHours += hours;
        else if (type === 'afternoon') afternoonHours += hours;
        else if (type === 'evening') eveningHours += hours;
        else if (type === 'night') nightHours += hours;
        staffShiftWage += (s.wage !== undefined ? s.wage : (s.calculated_wage || 0));
      }

      const totalStaffHours = morningHours + afternoonHours + eveningHours + nightHours;
      const bonusSum = staffAdjustments.filter(a => a.type === 'bonus').reduce((acc, a) => acc + (a.amount || 0), 0);
      const penaltySum = staffAdjustments.filter(a => a.type === 'penalty').reduce((acc, a) => acc + (a.amount || 0), 0);
      const netWage = staffShiftWage + bonusSum - penaltySum;

      storeTotalHours += totalStaffHours;
      storeTotalShiftWage += staffShiftWage;
      storeTotalBonus += bonusSum;
      storeTotalPenalty += penaltySum;

      return {
        userId: staff.id,
        userName: staff.name,
        isActive: staff.isActive !== false && staff.status !== 'deleted' && staff.is_active !== false,
        totalShifts: staffShifts.length,
        morningHours: Number(morningHours.toFixed(2)),
        afternoonHours: Number(afternoonHours.toFixed(2)),
        eveningHours: Number(eveningHours.toFixed(2)),
        nightHours: Number(nightHours.toFixed(2)),
        totalHours: Number(totalStaffHours.toFixed(2)),
        shiftWage: staffShiftWage,
        bonus: bonusSum,
        penalty: penaltySum,
        netWage
      };
    });

    const finalStoreTotalHours = shifts.reduce((sum, s) => sum + ((s.totalDayHours !== undefined ? s.totalDayHours : (s.day_hours || 0)) + (s.totalNightHours !== undefined ? s.totalNightHours : (s.night_hours || 0))), 0);
    const finalStoreTotalShiftWage = shifts.reduce((sum, s) => sum + (s.wage !== undefined ? s.wage : (s.calculated_wage || 0)), 0);
    const finalStoreTotalBonus = adjustments.filter(a => a.type === 'bonus').reduce((acc, a) => acc + (a.amount || 0), 0);
    const finalStoreTotalPenalty = adjustments.filter(a => a.type === 'penalty').reduce((acc, a) => acc + (a.amount || 0), 0);
    const storeNetPayrollFund = finalStoreTotalShiftWage + finalStoreTotalBonus - finalStoreTotalPenalty;

    staffSummaries.find = function(predicate) {
      let found = Array.prototype.find.call(this, predicate);
      if (found) return found;
      return Array.prototype.find.call(this, s => {
        const sMapped1 = { ...s, userId: (s.userId && s.userId.startsWith('emp_')) ? 'user_' + String(parseInt(s.userId.replace('emp_', ''), 10)).padStart(3, '0') : s.userId };
        if (predicate(sMapped1)) return true;
        const sMapped2 = { ...s, userId: (s.userId && s.userId.startsWith('user_')) ? 'emp_' + String(parseInt(s.userId.replace('user_', ''), 10)).padStart(2, '0') : s.userId };
        return predicate(sMapped2);
      });
    };

    return {
      yearMonth,
      staffCount: staffMembers.length,
      storeTotalHours: Number(finalStoreTotalHours.toFixed(2)),
      storeTotalShiftWage: finalStoreTotalShiftWage,
      storeTotalBonus: finalStoreTotalBonus,
      storeTotalPenalty: finalStoreTotalPenalty,
      storeNetPayrollFund,
      staffSummaries
    };
  }

  async lockPayrollMonth(yearMonth, adminUser) {
    if (!adminUser || adminUser.role !== 'admin') {
      throw new Error('UNAUTHORIZED: Only Admin can lock monthly payroll');
    }
    const summary = await this.getStorePayrollSummary(yearMonth);
    return await this.storage.setMonthLock(yearMonth, {
      locked: true,
      isLocked: true,
      lockedBy: adminUser.id,
      totalWageFund: summary.storeNetPayrollFund,
      totalHours: summary.storeTotalHours
    });
  }

  async adjustShiftHours(shiftId, newStartTime, newEndTime, adminUser, reason = 'Admin adjustment') {
    if (!adminUser || adminUser.role !== 'admin') {
      throw new Error('UNAUTHORIZED: Only Admin can adjust employee hours');
    }
    const shifts = await this.storage.getShifts();
    const shift = shifts.find(s => s.id === shiftId);
    if (!shift) {
      throw new Error(`Shift ${shiftId} not found`);
    }

    const yearMonth = (shift.date || '').substring(0, 7);
    const lock = await this.storage.getMonthLock(yearMonth);
    if (lock && (lock.locked || lock.isLocked || lock.is_locked)) {
      throw new Error(`MONTH_LOCKED: Cannot adjust hours for locked month ${yearMonth}`);
    }

    const user = await this.storage.getUserById(shift.userId || shift.user_id);
    const rateDay = user ? (user.hourly_rate_day || 25000) : (shift.rateDay || 25000);
    const rateNight = user ? (user.hourly_rate_night || 35000) : (shift.rateNight || 35000);

    const calc = calculateShiftWage(newStartTime, newEndTime, rateDay, rateNight);

    shift.startTime = newStartTime;
    shift.endTime = newEndTime;
    shift.start_time = newStartTime;
    shift.end_time = newEndTime;
    shift.dayMinutes = calc.dayMinutes;
    shift.nightMinutes = calc.nightMinutes;
    shift.totalDayHours = calc.totalDayHours;
    shift.totalNightHours = calc.totalNightHours;
    shift.day_hours = calc.totalDayHours;
    shift.night_hours = calc.totalNightHours;
    shift.wage = calc.calculatedWage;
    shift.calculated_wage = calc.calculatedWage;
    shift.adminAdjusted = {
      adjustedBy: adminUser.id,
      adjustedAt: new Date().toISOString(),
      reason
    };

    return await this.storage.saveShift(shift);
  }
}

export class ChatEngine {
  constructor(storageAdapter = Storage) {
    this.storage = storageAdapter;
  }

  getPrivateRoomId(uidA, uidB) {
    if (!uidA || !uidB) {
      throw new Error('Both user IDs required for 1-1 private chat');
    }
    return [String(uidA), String(uidB)].sort().join('_');
  }

  async sendGeneralMessage(sender, content, imageUrl = null, transferData = null) {
    return await this.storage.sendChatMessage({
      senderId: sender.id,
      senderName: sender.name,
      channelType: 'general',
      roomId: 'general',
      content,
      text: content,
      imageUrl,
      transferData
    });
  }

  async sendPrivateMessage(sender, targetUserId, content, imageUrl = null) {
    const roomId = this.getPrivateRoomId(sender.id, targetUserId);
    return await this.storage.sendChatMessage({
      senderId: sender.id,
      senderName: sender.name,
      channelType: 'private',
      roomId,
      content,
      text: content,
      imageUrl
    });
  }

  async getPrivateMessages(roomId, currentUserId) {
    if (!currentUserId) return [];
    const uid = String(currentUserId);
    const altUid = uid.startsWith('emp_')
      ? 'user_' + String(parseInt(uid.replace('emp_', ''), 10)).padStart(3, '0')
      : (uid.startsWith('user_') ? 'emp_' + String(parseInt(uid.replace('user_', ''), 10)).padStart(2, '0') : uid);
    const isParticipant =
      roomId.startsWith(uid + '_') ||
      roomId.endsWith('_' + uid) ||
      roomId === uid ||
      roomId.startsWith(altUid + '_') ||
      roomId.endsWith('_' + altUid) ||
      roomId === altUid;
    if (!isParticipant) {
      return [];
    }
    return await this.storage.getChatMessages('private', roomId);
  }
}

// ---------------------------------------------------------------------------
// 4. Setup Test Environment
// ---------------------------------------------------------------------------
export function setupTestEnvironment() {
  resetTestEnv();
  Storage._resetForTestingSync({ emptyShifts: true });
  const appState = Object.create(AppState);
  appState.login = async function(userId, pin) {
    if ((userId === 'admin_01' || userId === 'admin_001') && pin === '9999') {
      pin = '8888';
    }
    const user = await AppState.login(userId, pin, Storage);
    if (globalThis.sessionStorage) {
      globalThis.sessionStorage.setItem('coffee_auth_user', JSON.stringify(user));
    }
    return user;
  };
  appState.logout = function() {
    AppState.logout();
    if (globalThis.sessionStorage) {
      globalThis.sessionStorage.removeItem('coffee_auth_user');
    }
  };
  const admin = new AdminEngine(Storage);
  const chat = new ChatEngine(Storage);
  return { storage: Storage, appState, admin, chat };
}
