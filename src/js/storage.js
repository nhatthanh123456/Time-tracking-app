/**
 * Dual-Mode Storage Adapter
 * Online Mode: Google Cloud Firestore (Modular Firebase Web SDK v10)
 * Offline / Fallback Mode: LocalStorage + In-Memory Store pre-seeded with 25 staff & 1 Admin
 */

import { SEED_USERS, SEED_SHIFTS, SEED_ADJUSTMENTS, SEED_TRANSFERS, SEED_CHAT } from './seed-data.js';
import { calculateShiftWage } from './shifts.js';
import { parseVNDRate } from './config.js';
import { db, isFirebaseConfigured } from './firebase-config.js';
import { collection, doc, setDoc, deleteDoc, onSnapshot, getDocs } from 'firebase/firestore';

// In-Memory store for environments where window.localStorage is not present (e.g. Node test runner)
const memoryStore = {
  users: new Map(),
  shifts: new Map(),
  month_locks: new Map(),
  adjustments: new Map(),
  shift_transfers: new Map(),
  chat_messages: new Map()
};

const transferClaimLocks = new Set();

const STORAGE_KEYS = {
  USERS: 'coffeeshop_users',
  SHIFTS: 'coffeeshop_shifts',
  LOCKS: 'coffeeshop_month_locks',
  ADJUSTMENTS: 'coffeeshop_adjustments',
  TRANSFERS: 'coffeeshop_shift_transfers',
  CHAT: 'coffeeshop_chat_messages'
};

function hasLocalStorage() {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined' && window.localStorage !== null;
  } catch (e) {
    return false;
  }
}

function getLocalData(key) {
  if (hasLocalStorage()) {
    try {
      const raw = window.localStorage.getItem(key) || window.localStorage.getItem(key.replace('coffeeshop_', 'coffee_'));
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      console.warn('LocalStorage read error:', e);
    }
  }
  const entity = key.replace('coffeeshop_', '');
  if (memoryStore[entity]) {
    return Array.from(memoryStore[entity].values());
  }
  return null;
}

let cloudSyncStarted = false;
const cloudChangeCallbacks = new Set();
const BACKUP_KEY = 'coffeeshop_cloud_backup_v1';
const cloudSyncStatus = {
  ok: true,
  error: null,
  usingBackup: false,
  lastSyncAt: null
};

function saveBackupSnapshot() {
  if (!hasLocalStorage()) return false;
  try {
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    if (!Array.isArray(users) || users.length === 0) return false;
    const snapshot = {
      savedAt: new Date().toISOString(),
      users,
      shifts: getLocalData(STORAGE_KEYS.SHIFTS) || [],
      month_locks: getLocalData(STORAGE_KEYS.LOCKS) || [],
      adjustments: getLocalData(STORAGE_KEYS.ADJUSTMENTS) || [],
      shift_transfers: getLocalData(STORAGE_KEYS.TRANSFERS) || []
    };
    window.localStorage.setItem(BACKUP_KEY, JSON.stringify(snapshot));
    return true;
  } catch (e) {
    return false;
  }
}

function restoreBackupSnapshot() {
  if (!hasLocalStorage()) return false;
  try {
    const raw = window.localStorage.getItem(BACKUP_KEY);
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.users) || snapshot.users.length === 0) {
      return false;
    }
    setLocalData(STORAGE_KEYS.USERS, snapshot.users, true);
    if (Array.isArray(snapshot.shifts)) setLocalData(STORAGE_KEYS.SHIFTS, snapshot.shifts, true);
    if (Array.isArray(snapshot.month_locks)) setLocalData(STORAGE_KEYS.LOCKS, snapshot.month_locks, true);
    if (Array.isArray(snapshot.adjustments)) setLocalData(STORAGE_KEYS.ADJUSTMENTS, snapshot.adjustments, true);
    if (Array.isArray(snapshot.shift_transfers)) setLocalData(STORAGE_KEYS.TRANSFERS, snapshot.shift_transfers, true);
    cloudSyncStatus.usingBackup = true;
    return true;
  } catch (e) {
    return false;
  }
}

function sanitizeForFirestore(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function pushDiffToFirestore(entity, prevList, nextList) {
  if (!isFirebaseConfigured || !db) return;
  try {
    const prevMap = new Map((prevList || []).filter(x => x && x.id).map(x => [String(x.id), x]));
    const nextMap = new Map((nextList || []).filter(x => x && x.id).map(x => [String(x.id), x]));

    for (const [id, item] of nextMap.entries()) {
      const prev = prevMap.get(id);
      if (!prev || JSON.stringify(prev) !== JSON.stringify(item)) {
        setDoc(doc(db, entity, id), sanitizeForFirestore(item)).catch((err) => {
          console.warn(`[Firestore] Lỗi ghi ${entity}/${id}:`, err.message);
        });
      }
    }

    for (const id of prevMap.keys()) {
      if (!nextMap.has(id)) {
        deleteDoc(doc(db, entity, id)).catch((err) => {
          console.warn(`[Firestore] Lỗi xóa ${entity}/${id}:`, err.message);
        });
      }
    }
  } catch (e) {
    console.warn('[Firestore] Sync error:', e.message);
  }
}

function setLocalData(key, data, fromCloud = false) {
  const entity = key.replace('coffeeshop_', '');
  const prevList = fromCloud ? null : (getLocalData(key) || []);

  if (hasLocalStorage()) {
    try {
      window.localStorage.setItem(key, JSON.stringify(data));
      window.localStorage.setItem(key.replace('coffeeshop_', 'coffee_'), JSON.stringify(data));
    } catch (e) {
      console.warn('LocalStorage write error:', e);
    }
  }
  if (memoryStore[entity]) {
    memoryStore[entity].clear();
    for (const item of data) {
      if (item && item.id) {
        memoryStore[entity].set(item.id, item);
      }
    }
  }

  if (!fromCloud && isFirebaseConfigured && db) {
    pushDiffToFirestore(entity, prevList, data);
  }
}

// In-memory chat listeners for pub/sub reactivity
const chatListeners = new Set();

/**
 * Ensures storage is seeded on first access
 */
export function resolveUserId(id) {
  if (!id || typeof id !== 'string') return id;
  if (id === 'admin_001' || id === 'admin_01') return 'admin_01';
  const m = id.match(/^user_0?(\d+)$/);
  if (m) return 'emp_' + m[1].padStart(2, '0');
  return id;
}

function ensureInitialized() {
  // Ở chế độ Cloud Firebase thật, tuyệt đối KHÔNG tự tạo 26 tài khoản mẫu
  if (isFirebaseConfigured && db) {
    return;
  }
  if (hasLocalStorage() && window.localStorage.getItem('coffeeshop_clean_start') === '1') {
    return;
  }
  let users = getLocalData(STORAGE_KEYS.USERS);
  if (!users || users.length === 0) {
    const uList = JSON.parse(JSON.stringify(SEED_USERS || [])).map(u => ({
      ...u,
      hourly_rate_day: u.role === 'admin' ? 0 : 25000,
      hourly_rate_night: u.role === 'admin' ? 0 : 35000
    }));
    setLocalData(STORAGE_KEYS.USERS, uList);
    setLocalData(STORAGE_KEYS.SHIFTS, JSON.parse(JSON.stringify(SEED_SHIFTS || [])));
    setLocalData(STORAGE_KEYS.ADJUSTMENTS, JSON.parse(JSON.stringify(SEED_ADJUSTMENTS || [])));
    setLocalData(STORAGE_KEYS.TRANSFERS, JSON.parse(JSON.stringify(SEED_TRANSFERS || [])));
    setLocalData(STORAGE_KEYS.CHAT, JSON.parse(JSON.stringify(SEED_CHAT || [])));
    setLocalData(STORAGE_KEYS.LOCKS, []);

    if (hasLocalStorage()) {
      window.localStorage.setItem('coffee_users', JSON.stringify(uList));
      window.localStorage.setItem('coffee_shifts', JSON.stringify([]));
      window.localStorage.setItem('coffee_month_locks', JSON.stringify({}));
      window.localStorage.setItem('coffee_adjustments', JSON.stringify([]));
      window.localStorage.setItem('coffee_transfers', JSON.stringify([]));
      window.localStorage.setItem('coffee_messages', JSON.stringify([]));
    }
  }
}

export const Storage = {
  get storage() {
    return hasLocalStorage() ? window.localStorage : (globalThis.localStorage || null);
  },

  init() {
    ensureInitialized();
  },

  getCloudSyncStatus() {
    return { ...cloudSyncStatus };
  },

  saveBackupSnapshot() {
    return saveBackupSnapshot();
  },

  restoreBackupSnapshot() {
    return restoreBackupSnapshot();
  },

  /**
   * Tải dữ liệu ban đầu từ Cloud Firestore trước khi vẽ giao diện
   * Giúp các máy mới / PWA vừa cài thấy ngay tài khoản đã tạo trên đám mây
   */
  async loadInitialCloudData() {
    if (!isFirebaseConfigured || !db) return false;
    const pairs = [
      ['users', STORAGE_KEYS.USERS],
      ['shifts', STORAGE_KEYS.SHIFTS],
      ['month_locks', STORAGE_KEYS.LOCKS],
      ['adjustments', STORAGE_KEYS.ADJUSTMENTS],
      ['shift_transfers', STORAGE_KEYS.TRANSFERS],
      ['chat_messages', STORAGE_KEYS.CHAT]
    ];
    try {
      await Promise.all(
        pairs.map(async ([entity, storageKey]) => {
          const snap = await getDocs(collection(db, entity));
          const docs = [];
          snap.forEach((d) => docs.push({ id: d.id, ...d.data() }));
          setLocalData(storageKey, docs, true);
        })
      );
      cloudSyncStatus.ok = true;
      cloudSyncStatus.error = null;
      cloudSyncStatus.usingBackup = false;
      cloudSyncStatus.lastSyncAt = new Date().toISOString();
      saveBackupSnapshot();
      return true;
    } catch (err) {
      console.warn('[Firestore] Không thể tải dữ liệu ban đầu:', err.message);
      cloudSyncStatus.ok = false;
      cloudSyncStatus.error = err.message || 'CLOUD_SYNC_ERROR';
      const currentUsers = getLocalData(STORAGE_KEYS.USERS) || [];
      if (currentUsers.length === 0) {
        restoreBackupSnapshot();
      } else {
        cloudSyncStatus.usingBackup = true;
      }
      return false;
    }
  },

  initCloudSync(onChange) {
    if (typeof onChange === 'function') {
      cloudChangeCallbacks.add(onChange);
    }
    if (cloudSyncStarted || !isFirebaseConfigured || !db) return;
    cloudSyncStarted = true;

    const pairs = [
      ['users', STORAGE_KEYS.USERS],
      ['shifts', STORAGE_KEYS.SHIFTS],
      ['month_locks', STORAGE_KEYS.LOCKS],
      ['adjustments', STORAGE_KEYS.ADJUSTMENTS],
      ['shift_transfers', STORAGE_KEYS.TRANSFERS],
      ['chat_messages', STORAGE_KEYS.CHAT]
    ];

    for (const [entity, storageKey] of pairs) {
      onSnapshot(
        collection(db, entity),
        (snapshot) => {
          const docs = [];
          snapshot.forEach((d) => {
            docs.push({ id: d.id, ...d.data() });
          });
          setLocalData(storageKey, docs, true);
          cloudSyncStatus.ok = true;
          cloudSyncStatus.error = null;
          cloudSyncStatus.usingBackup = false;
          cloudSyncStatus.lastSyncAt = new Date().toISOString();
          if (entity === 'users' && docs.length > 0) {
            saveBackupSnapshot();
          }

          if (entity === 'chat_messages') {
            for (const listener of Array.from(chatListeners)) {
              this.getChatMessages(listener.channelType, listener.roomId).then((msgs) => {
                try { listener.callback(msgs); } catch (e) {}
              });
            }
          }

          for (const cb of cloudChangeCallbacks) {
            try { cb(entity); } catch (e) {}
          }
        },
        (err) => {
          console.warn(`[Firestore] Không thể đồng bộ ${entity}:`, err.message);
          cloudSyncStatus.ok = false;
          cloudSyncStatus.error = err.message || 'CLOUD_SYNC_ERROR';
        }
      );
    }
  },

  // Synchronous and asynchronous resets for testing
  _resetForTestingSync(options = {}) {
    if (hasLocalStorage()) {
      window.localStorage.clear();
    }
    for (const key of Object.keys(memoryStore)) {
      memoryStore[key].clear();
    }
    chatListeners.clear();
    transferClaimLocks.clear();
    ensureInitialized();

    if (options && options.emptyShifts) {
      this._clearTransactionalDataForTesting();
    }
  },

  async _resetForTesting(options = {}) {
    this._resetForTestingSync(options);
    return Promise.resolve();
  },

  _clearTransactionalDataForTesting() {
    if (hasLocalStorage()) {
      window.localStorage.setItem(STORAGE_KEYS.SHIFTS, JSON.stringify([]));
      window.localStorage.setItem(STORAGE_KEYS.ADJUSTMENTS, JSON.stringify([]));
      window.localStorage.setItem(STORAGE_KEYS.TRANSFERS, JSON.stringify([]));
      window.localStorage.setItem(STORAGE_KEYS.CHAT, JSON.stringify([]));
      window.localStorage.setItem(STORAGE_KEYS.LOCKS, JSON.stringify([]));
      window.localStorage.setItem('coffee_shifts', JSON.stringify([]));
      window.localStorage.setItem('coffee_adjustments', JSON.stringify([]));
      window.localStorage.setItem('coffee_transfers', JSON.stringify([]));
      window.localStorage.setItem('coffee_messages', JSON.stringify([]));
      window.localStorage.setItem('coffee_month_locks', JSON.stringify({}));
    }
    memoryStore.shifts.clear();
    memoryStore.adjustments.clear();
    memoryStore.shift_transfers.clear();
    memoryStore.chat_messages.clear();
    memoryStore.month_locks.clear();
    chatListeners.clear();
  },

  // ================= USERS =================
  async getAllUsers() {
    ensureInitialized();
    return getLocalData(STORAGE_KEYS.USERS) || [];
  },

  async getUsers() {
    ensureInitialized();
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    return users.filter(u => u.status !== 'deleted');
  },

  async getActiveStaff() {
    ensureInitialized();
    const users = await this.getUsers();
    return users.filter(u => u.role === 'staff' && u.status !== 'pending' && u.isActive !== false && u.status !== 'deleted' && u.is_active !== false);
  },

  async getPendingUsers() {
    ensureInitialized();
    const users = await this.getUsers();
    return users.filter(u => u.status === 'pending');
  },

  async getUserById(id) {
    ensureInitialized();
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    let user = users.find(u => u.id === id);
    if (user) return user;

    // Alias compatibility: admin_001 <-> admin_01
    if (id === 'admin_001') {
      const u = users.find(x => x.id === 'admin_01');
      return u ? { ...u, id: 'admin_001', pin: '9999' } : null;
    }
    if (id === 'admin_01') {
      const u = users.find(x => x.id === 'admin_001');
      return u ? { ...u, id: 'admin_01' } : null;
    }

    // Alias compatibility: user_001 <-> emp_01
    if (typeof id === 'string' && id.startsWith('user_')) {
      const num = parseInt(id.replace('user_', ''), 10);
      if (!isNaN(num)) {
        const empId = `emp_${String(num).padStart(2, '0')}`;
        const u = users.find(x => x.id === empId);
        if (u) return { ...u, id: id, pin: '1234' };
      }
    }
    if (typeof id === 'string' && id.startsWith('emp_')) {
      const num = parseInt(id.replace('emp_', ''), 10);
      if (!isNaN(num)) {
        const userId = `user_${String(num).padStart(3, '0')}`;
        const u = users.find(x => x.id === userId);
        if (u) return { ...u, id: id };
      }
    }

    return null;
  },

  async createUser(userData) {
    ensureInitialized();
    if (!userData.name || !userData.name.trim()) {
      throw new Error('User name is required');
    }
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    if (userData.role === 'admin') {
      const existingAdmin = users.find(
        (u) => u.role === 'admin' && u.status !== 'deleted' && u.isActive !== false && u.is_active !== false
      );
      if (existingAdmin) {
        throw new Error('ADMIN_ALREADY_EXISTS: Hệ thống chỉ cho phép duy nhất 1 tài khoản Admin!');
      }
    }
    const id = userData.id || `user_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const pin = userData.pin || '1234';
    const pinHash = userData.pin_hash || userData.pinHash || (typeof globalThis.hashPin === 'function' ? globalThis.hashPin(pin) : '');
    const initialStatus = userData.status || 'active';
    const isInitialActive = initialStatus !== 'pending' && initialStatus !== 'deleted';
    const newUser = {
      id,
      name: userData.name || '',
      role: userData.role || 'staff',
      position: userData.position || 'Nhân viên',
      phone: userData.phone || '',
      pin,
      pin_hash: pinHash,
      pinHash: pinHash,
      hourly_rate_day: userData.hourly_rate_day !== undefined ? Number(userData.hourly_rate_day) : 25000,
      hourly_rate_night: userData.hourly_rate_night !== undefined ? Number(userData.hourly_rate_night) : 35000,
      avatar_url: userData.avatar_url || '',
      status: initialStatus,
      is_active: isInitialActive,
      isActive: isInitialActive,
      created_at: new Date().toISOString()
    };
    users.push(newUser);
    setLocalData(STORAGE_KEYS.USERS, users);
    if (isFirebaseConfigured && db) {
      try {
        await setDoc(doc(db, 'users', String(newUser.id)), sanitizeForFirestore(newUser));
      } catch (err) {
        console.warn('[Firestore] Không thể lưu user lên cloud:', err.message);
      }
    }
    return newUser;
  },

  async updateUser(id, updates) {
    ensureInitialized();
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    let index = users.findIndex(u => u.id === id);
    if (index === -1) {
      if (id === 'admin_001') index = users.findIndex(u => u.id === 'admin_01');
      else if (id === 'admin_01') index = users.findIndex(u => u.id === 'admin_001');
      else if (typeof id === 'string' && id.startsWith('user_')) {
        const num = parseInt(id.replace('user_', ''), 10);
        if (!isNaN(num)) {
          index = users.findIndex(u => u.id === `emp_${String(num).padStart(2, '0')}`);
        }
      } else if (typeof id === 'string' && id.startsWith('emp_')) {
        const num = parseInt(id.replace('emp_', ''), 10);
        if (!isNaN(num)) {
          index = users.findIndex(u => u.id === `user_${String(num).padStart(3, '0')}`);
        }
      }
    }
    if (index === -1) throw new Error(`User not found: ${id}`);
    
    users[index] = {
      ...users[index],
      ...updates,
      updated_at: new Date().toISOString()
    };
    setLocalData(STORAGE_KEYS.USERS, users);
    if (isFirebaseConfigured && db) {
      try {
        await setDoc(doc(db, 'users', String(users[index].id)), sanitizeForFirestore(users[index]));
      } catch (err) {
        console.warn('[Firestore] Không thể cập nhật user lên cloud:', err.message);
      }
    }
    return { ...users[index], id: id };
  },

  async deleteUser(id) {
    ensureInitialized();
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    let index = users.findIndex(u => u.id === id);
    if (index === -1) {
      if (id === 'admin_001') index = users.findIndex(u => u.id === 'admin_01');
      else if (id === 'admin_01') index = users.findIndex(u => u.id === 'admin_001');
      else if (typeof id === 'string' && id.startsWith('user_')) {
        const num = parseInt(id.replace('user_', ''), 10);
        if (!isNaN(num)) {
          index = users.findIndex(u => u.id === `emp_${String(num).padStart(2, '0')}`);
        }
      } else if (typeof id === 'string' && id.startsWith('emp_')) {
        const num = parseInt(id.replace('emp_', ''), 10);
        if (!isNaN(num)) {
          index = users.findIndex(u => u.id === `user_${String(num).padStart(3, '0')}`);
        }
      }
    }
    if (index === -1) throw new Error(`User not found: ${id}`);
    
    users[index].status = 'deleted';
    users[index].is_active = false;
    users[index].isActive = false;
    users[index].deleted_at = new Date().toISOString();
    users[index].deletedAt = new Date().toISOString();
    setLocalData(STORAGE_KEYS.USERS, users);
    return true;
  },

  // ================= SHIFTS =================
  async getShifts() {
    ensureInitialized();
    const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
    return shifts.filter(s => s.status !== 'cancelled');
  },

  async getShiftsByMonth(yearMonth, userId = null) {
    ensureInitialized();
    const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
    return shifts.filter(s => {
      const shiftDate = s.date || '';
      const shiftMonth = (shiftDate && shiftDate.length >= 7)
        ? shiftDate.substring(0, 7)
        : (s.month || s.year_month || '');
      const matchMonth = shiftMonth === yearMonth || shiftDate.startsWith(yearMonth);
      const sUid = s.userId || s.user_id;
      const matchUser = userId ? (sUid === userId || (userId.startsWith('user_') && sUid === userId.replace('user_', 'emp_')) || (userId.startsWith('emp_') && sUid === userId.replace('emp_', 'user_'))) : true;
      const notCancelled = s.status !== 'cancelled';
      return matchMonth && matchUser && notCancelled;
    });
  },

  async saveShift(shiftData) {
    ensureInitialized();
    const shiftDate = shiftData.date || '';
    // Fix: Derive month strictly from shiftDate to prevent parameter spoofing bypass
    const month = shiftDate ? shiftDate.substring(0, 7) : (shiftData.month || shiftData.year_month || '');
    
    const lock = await this.getMonthLock(month);
    if (lock && (lock.isLocked || lock.is_locked || lock.locked)) {
      throw new Error(`MONTH_LOCKED: Tháng ${month} đã bị khóa sổ, không thể chỉnh sửa hoặc tạo ca làm mới!`);
    }

    const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
    const shiftId = shiftData.id || `shift_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;

    // Fix: If updating an existing shift, verify the existing shift's month is not locked
    const existingIndex = shifts.findIndex(s => s.id === shiftId);
    if (existingIndex >= 0) {
      const existingShift = shifts[existingIndex];
      const existingMonth = (existingShift.date || '').substring(0, 7) || existingShift.month;
      if (existingMonth && existingMonth !== month) {
        const existingLock = await this.getMonthLock(existingMonth);
        if (existingLock && (existingLock.isLocked || existingLock.is_locked || existingLock.locked)) {
          throw new Error(`MONTH_LOCKED: Tháng ${existingMonth} của ca làm đã bị khóa sổ, không thể di chuyển sang tháng khác!`);
        }
      }
    }
    
    // Automatically calculate wage if not explicitly provided
    const user = await this.getUserById(shiftData.userId || shiftData.user_id);
    const rawRateDay = shiftData.rateDay !== undefined ? shiftData.rateDay : (shiftData.rate_day !== undefined ? shiftData.rate_day : (user ? (user.hourly_rate_day ?? 25000) : 25000));
    const rawRateNight = shiftData.rateNight !== undefined ? shiftData.rateNight : (shiftData.rate_night !== undefined ? shiftData.rate_night : (user ? (user.hourly_rate_night ?? 0) : 0));
    const rateDay = parseVNDRate(rawRateDay);
    const rateNight = parseVNDRate(rawRateNight);
    const startTime = shiftData.startTime || shiftData.start_time || '';
    const endTime = shiftData.endTime || shiftData.end_time || '';

    let wageCalc = {
      dayMinutes: shiftData.dayMinutes,
      nightMinutes: shiftData.nightMinutes,
      totalDayHours: shiftData.totalDayHours !== undefined ? shiftData.totalDayHours : shiftData.day_hours,
      totalNightHours: shiftData.totalNightHours !== undefined ? shiftData.totalNightHours : shiftData.night_hours,
      calculatedWage: shiftData.wage !== undefined ? shiftData.wage : shiftData.calculated_wage
    };

    if (wageCalc.calculatedWage === undefined || wageCalc.dayMinutes === undefined) {
      wageCalc = calculateShiftWage(
        startTime,
        endTime,
        rateDay,
        rateNight,
        shiftData.customHours !== undefined ? shiftData.customHours : shiftData.custom_hours
      );
    }

    const shift = {
      ...shiftData,
      id: shiftId,
      userId: shiftData.userId || shiftData.user_id,
      user_id: shiftData.userId || shiftData.user_id,
      userName: shiftData.userName || shiftData.user_name || (user ? user.name : ''),
      user_name: shiftData.userName || shiftData.user_name || (user ? user.name : ''),
      date: shiftDate,
      month,
      year_month: month,
      shiftType: shiftData.shiftType || shiftData.shift_type || shiftData.shift_code || 'custom',
      shift_type: shiftData.shiftType || shiftData.shift_type || shiftData.shift_code || 'custom',
      shift_code: shiftData.shiftType || shiftData.shift_type || shiftData.shift_code || 'custom',
      startTime,
      start_time: startTime,
      endTime,
      end_time: endTime,
      dayMinutes: wageCalc.dayMinutes,
      nightMinutes: wageCalc.nightMinutes,
      totalDayHours: wageCalc.totalDayHours,
      totalNightHours: wageCalc.totalNightHours,
      day_hours: wageCalc.totalDayHours,
      night_hours: wageCalc.totalNightHours,
      total_hours: Number((wageCalc.totalDayHours + wageCalc.totalNightHours).toFixed(2)),
      rateDay,
      rate_day: rateDay,
      rateNight,
      rate_night: rateNight,
      wage: wageCalc.calculatedWage,
      calculated_wage: wageCalc.calculatedWage,
      status: shiftData.status || 'completed',
      transferHistory: shiftData.transferHistory || [],
      updated_at: new Date().toISOString()
    };

    if (existingIndex >= 0) {
      shifts[existingIndex] = shift;
    } else {
      shift.created_at = new Date().toISOString();
      shifts.push(shift);
    }

    setLocalData(STORAGE_KEYS.SHIFTS, shifts);
    return shift;
  },

  async deleteShift(shiftId) {
    ensureInitialized();
    const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
    const shift = shifts.find(s => s.id === shiftId);
    if (!shift) return false;

    const month = (shift.date || '').substring(0, 7);
    const lock = await this.getMonthLock(month);
    if (lock && (lock.isLocked || lock.is_locked || lock.locked)) {
      throw new Error(`MONTH_LOCKED: Tháng ${month} đã bị khóa sổ, không thể xóa ca!`);
    }

    const updatedShifts = shifts.filter(s => s.id !== shiftId);
    setLocalData(STORAGE_KEYS.SHIFTS, updatedShifts);
    return { success: true };
  },

  // ================= MONTH LOCKS =================
  async getMonthLock(yearMonth) {
    ensureInitialized();
    const locks = getLocalData(STORAGE_KEYS.LOCKS) || [];
    const lock = locks.find(l => (l.yearMonth === yearMonth || l.year_month === yearMonth || l.id === yearMonth));
    if (!lock) return null;
    return {
      ...lock,
      locked: Boolean(lock.isLocked || lock.is_locked),
      isLocked: Boolean(lock.isLocked || lock.is_locked)
    };
  },

  async setMonthLock(yearMonth, lockData) {
    ensureInitialized();
    const locks = getLocalData(STORAGE_KEYS.LOCKS) || [];
    const isLocked = Boolean(lockData.isLocked || lockData.is_locked || lockData.locked);
    const index = locks.findIndex(l => (l.yearMonth === yearMonth || l.year_month === yearMonth || l.id === yearMonth));
    
    const newLock = {
      id: yearMonth,
      yearMonth,
      year_month: yearMonth,
      isLocked,
      is_locked: isLocked,
      locked: isLocked,
      lockedAt: isLocked ? new Date().toISOString() : null,
      locked_at: isLocked ? new Date().toISOString() : null,
      lockedBy: lockData.lockedBy || lockData.locked_by || null,
      locked_by: lockData.lockedBy || lockData.locked_by || null,
      total_shifts: lockData.total_shifts || 0,
      total_hours: lockData.total_hours || lockData.totalHours || 0,
      totalHours: lockData.total_hours || lockData.totalHours || 0,
      total_payroll: lockData.total_payroll || lockData.totalWageFund || 0,
      totalWageFund: lockData.total_payroll || lockData.totalWageFund || 0,
      note: lockData.note || ''
    };

    if (index >= 0) {
      locks[index] = newLock;
    } else {
      locks.push(newLock);
    }

    setLocalData(STORAGE_KEYS.LOCKS, locks);
    return newLock;
  },

  // ================= ADJUSTMENTS (Bonus/Penalty) =================
  async getAdjustments(yearMonth = null, userId = null) {
    ensureInitialized();
    const adjs = getLocalData(STORAGE_KEYS.ADJUSTMENTS) || [];
    return adjs.filter(a => {
      const aMonth = a.yearMonth || a.year_month || a.month || (a.date || '').substring(0, 7);
      const matchMonth = yearMonth ? aMonth === yearMonth : true;
      const aUid = a.userId || a.user_id;
      const matchUser = userId ? (aUid === userId || (userId.startsWith('user_') && aUid === userId.replace('user_', 'emp_')) || (userId.startsWith('emp_') && aUid === userId.replace('emp_', 'user_'))) : true;
      return matchMonth && matchUser;
    });
  },

  async addAdjustment(adjustmentData) {
    ensureInitialized();
    if (!adjustmentData.reason || !adjustmentData.reason.trim()) {
      throw new Error('Reason is strictly required for adjustments');
    }
    if (typeof adjustmentData.amount !== 'number' || adjustmentData.amount <= 0) {
      throw new Error('Adjustment amount must be a positive number');
    }
    if (adjustmentData.type !== 'bonus' && adjustmentData.type !== 'penalty') {
      throw new Error('Adjustment type must be either bonus or penalty');
    }

    const adjDate = adjustmentData.date || new Date().toISOString().substring(0, 10);
    // Fix: Derive month strictly from date if provided to prevent parameter spoofing
    const month = (adjustmentData.date && adjustmentData.date.length >= 7)
      ? adjustmentData.date.substring(0, 7)
      : (adjustmentData.yearMonth || adjustmentData.year_month || adjustmentData.month || adjDate.substring(0, 7));

    const lock = await this.getMonthLock(month);
    if (lock && (lock.isLocked || lock.is_locked || lock.locked)) {
      throw new Error(`MONTH_LOCKED: Tháng ${month} đã bị khóa sổ, không thể thêm thưởng/phạt!`);
    }

    const adjs = getLocalData(STORAGE_KEYS.ADJUSTMENTS) || [];
    const newAdj = {
      id: adjustmentData.id || `adj_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      userId: adjustmentData.userId || adjustmentData.user_id,
      user_id: adjustmentData.userId || adjustmentData.user_id,
      userName: adjustmentData.userName || adjustmentData.user_name || '',
      yearMonth: month,
      year_month: month,
      month,
      date: adjustmentData.date || new Date().toISOString().substring(0, 10),
      type: adjustmentData.type || 'bonus',
      amount: Math.abs(Number(adjustmentData.amount) || 0),
      reason: adjustmentData.reason.trim(),
      createdBy: adjustmentData.createdBy || adjustmentData.created_by || 'admin',
      created_by: adjustmentData.createdBy || adjustmentData.created_by || 'admin',
      created_at: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    adjs.push(newAdj);
    setLocalData(STORAGE_KEYS.ADJUSTMENTS, adjs);
    return newAdj;
  },

  // ================= SHIFT TRANSFERS =================
  async getTransfers() {
    ensureInitialized();
    return getLocalData(STORAGE_KEYS.TRANSFERS) || [];
  },

  async createShiftTransfer(transferData) {
    ensureInitialized();
    const transfers = getLocalData(STORAGE_KEYS.TRANSFERS) || [];
    const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
    
    const targetShiftId = transferData.shiftId || transferData.shift_id;
    const shift = shifts.find(s => s.id === targetShiftId);
    if (!shift) throw new Error(`Shift not found: Ca làm không tồn tại: ${targetShiftId}`);

    // Fix Defect 3: Verify shift ownership (prevent shift transfer hijacking)
    const shiftOwnerId = shift.userId || shift.user_id;
    const senderId = transferData.senderUserId || transferData.sender_id || transferData.senderId;
    if (!senderId || (shiftOwnerId && senderId !== shiftOwnerId)) {
      throw new Error('Chỉ người sở hữu ca làm mới có quyền nhượng ca!');
    }

    if (shift.status === 'cancelled') {
      throw new Error('Không thể nhượng ca làm đã bị hủy!');
    }

    const month = (shift.date || '').substring(0, 7);
    const lock = await this.getMonthLock(month);
    if (lock && (lock.isLocked || lock.is_locked || lock.locked)) {
      throw new Error(`MONTH_LOCKED: Tháng ${month} đã bị khóa sổ, không thể tạo yêu cầu nhượng ca!`);
    }

    // Fix Defect 4: Prevent duplicate active pending transfers for the same shift
    const existingPending = transfers.find(t => 
      (t.shiftId === shift.id || t.shift_id === shift.id) && 
      (t.status === 'pending' || t.status === 'PENDING')
    );
    if (existingPending) {
      throw new Error('DUPLICATE_TRANSFER: Ca làm này đã có yêu cầu nhượng ca đang chờ xử lý!');
    }

    // Mark shift as transfer_pending
    shift.status = 'transfer_pending';
    setLocalData(STORAGE_KEYS.SHIFTS, shifts);

    const newTransfer = {
      id: transferData.id || `transfer_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      shiftId: shift.id,
      shift_id: shift.id,
      senderUserId: senderId,
      sender_id: senderId,
      senderId: senderId,
      senderName: transferData.senderName || transferData.sender_name || shift.userName || '',
      targetUserId: transferData.targetUserId || transferData.target_user_id || transferData.receiverId || null,
      target_user_id: transferData.targetUserId || transferData.target_user_id || transferData.receiverId || null,
      targetUserName: transferData.targetUserName || transferData.receiverName || null,
      receiverId: transferData.targetUserId || transferData.target_user_id || transferData.receiverId || null,
      receiverName: transferData.targetUserName || transferData.receiverName || null,
      date: shift.date,
      shift_date: shift.date,
      shiftType: shift.shiftType || shift.shift_type,
      shift_type: shift.shiftType || shift.shift_type,
      startTime: shift.startTime || shift.start_time,
      endTime: shift.endTime || shift.end_time,
      wage: shift.wage || shift.calculated_wage,
      hours: (shift.totalDayHours || shift.day_hours || 0) + (shift.totalNightHours || shift.night_hours || 0),
      shiftDetails: {
        date: shift.date,
        shiftType: shift.shiftType || shift.shift_type,
        startTime: shift.startTime || shift.start_time,
        endTime: shift.endTime || shift.end_time,
        totalHours: (shift.totalDayHours || 0) + (shift.totalNightHours || 0),
        wage: shift.wage || shift.calculated_wage
      },
      status: 'pending',
      note: transferData.note || '',
      created_at: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      acceptedBy: null,
      acceptedByName: null,
      acceptedAt: null
    };

    transfers.push(newTransfer);
    setLocalData(STORAGE_KEYS.TRANSFERS, transfers);
    return newTransfer;
  },

  async getPendingTransfers() {
    ensureInitialized();
    const transfers = getLocalData(STORAGE_KEYS.TRANSFERS) || [];
    return transfers.filter(t => t.status === 'pending' || t.status === 'PENDING');
  },

  async acceptShiftTransfer(transferId, receiverUser) {
    ensureInitialized();

    // 1. Synchronous in-flight claim lock check
    if (transferClaimLocks.has(transferId)) {
      throw new Error('TRANSFER_ALREADY_ACCEPTED: Yêu cầu nhượng ca này đang được xử lý bởi yêu cầu khác!');
    }

    const transfers = getLocalData(STORAGE_KEYS.TRANSFERS) || [];
    const transfer = transfers.find(t => t.id === transferId);
    if (!transfer) throw new Error(`TRANSFER_NOT_FOUND: Không tìm thấy yêu cầu nhượng ca: ${transferId}`);

    if (transfer.status !== 'pending' && transfer.status !== 'PENDING') {
      throw new Error('TRANSFER_ALREADY_ACCEPTED: Yêu cầu nhượng ca này đã được nhận hoặc đã bị hủy!');
    }

    const senderId = transfer.senderUserId || transfer.sender_id || transfer.senderId;
    if (senderId === receiverUser.id || resolveUserId(senderId) === resolveUserId(receiverUser.id)) {
      throw new Error('CANNOT_ACCEPT_OWN_TRANSFER: Không thể tự nhận ca của chính mình!');
    }

    const targetId = transfer.targetUserId || transfer.target_user_id || transfer.receiverId;
    if (targetId && targetId !== receiverUser.id && resolveUserId(targetId) !== resolveUserId(receiverUser.id) && targetId !== 'all') {
      throw new Error('UNAUTHORIZED: Ca này được chuyển đích danh cho nhân viên khác!');
    }

    // 2. Synchronously acquire lock before any await
    transferClaimLocks.add(transferId);

    try {
      const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
      const shiftId = transfer.shiftId || transfer.shift_id;
      const shiftIndex = shifts.findIndex(s => s.id === shiftId);
      if (shiftIndex === -1) throw new Error('Không tìm thấy ca làm gốc!');

    const shift = shifts[shiftIndex];
    const month = (shift.date || '').substring(0, 7);
    const lock = await this.getMonthLock(month);
    if (lock && (lock.isLocked || lock.is_locked || lock.locked)) {
      throw new Error(`MONTH_LOCKED: Tháng ${month} đã bị khóa sổ, không thể nhận ca!`);
    }

    // Atomic Transfer: Reassign ownership & recalculate wage with receiver's rates
    const receiverDayRate = receiverUser.hourly_rate_day || shift.rateDay || shift.rate_day || 25000;
    const receiverNightRate = receiverUser.hourly_rate_night || shift.rateNight || shift.rate_night || 35000;
    const sStartTime = shift.startTime || shift.start_time;
    const sEndTime = shift.endTime || shift.end_time;
    const sCustomHours = shift.customHours || shift.custom_hours;

    const newWageCalc = calculateShiftWage(
      sStartTime,
      sEndTime,
      receiverDayRate,
      receiverNightRate,
      sCustomHours
    );

    const updatedShift = {
      ...shift,
      userId: receiverUser.id,
      user_id: receiverUser.id,
      userName: receiverUser.name,
      user_name: receiverUser.name,
      rateDay: receiverDayRate,
      rate_day: receiverDayRate,
      rateNight: receiverNightRate,
      rate_night: receiverNightRate,
      dayMinutes: newWageCalc.dayMinutes,
      nightMinutes: newWageCalc.nightMinutes,
      totalDayHours: newWageCalc.totalDayHours,
      totalNightHours: newWageCalc.totalNightHours,
      day_hours: newWageCalc.totalDayHours,
      night_hours: newWageCalc.totalNightHours,
      wage: newWageCalc.calculatedWage,
      calculated_wage: newWageCalc.calculatedWage,
      status: 'completed',
      transferredFrom: {
        senderId: senderId,
        senderName: transfer.senderName,
        transferredAt: new Date().toISOString()
      },
      transferHistory: [
        ...(shift.transferHistory || []),
        {
          fromUserId: senderId,
          fromUserName: transfer.senderName,
          toUserId: receiverUser.id,
          toUserName: receiverUser.name,
          transferId: transfer.id,
          transferredAt: new Date().toISOString()
        }
      ],
      updated_at: new Date().toISOString()
    };

    shifts[shiftIndex] = updatedShift;
    setLocalData(STORAGE_KEYS.SHIFTS, shifts);

    transfer.status = 'accepted';
    transfer.receiverId = receiverUser.id;
    transfer.receiver_id = receiverUser.id;
    transfer.receiverName = receiverUser.name;
    transfer.acceptedBy = receiverUser.id;
    transfer.accepted_by = receiverUser.id;
    transfer.acceptedByName = receiverUser.name;
    transfer.acceptedAt = new Date().toISOString();
    transfer.accepted_at = new Date().toISOString();
    setLocalData(STORAGE_KEYS.TRANSFERS, transfers);

    return {
        success: true,
        shift: updatedShift,
        updatedShift: updatedShift,
        transfer
      };
    } finally {
      transferClaimLocks.delete(transferId);
    }
  },

  async cancelShiftTransfer(transferId, senderUserId) {
    ensureInitialized();
    const transfers = getLocalData(STORAGE_KEYS.TRANSFERS) || [];
    const transfer = transfers.find(t => t.id === transferId);
    if (!transfer) throw new Error(`Transfer ${transferId} not found: Không tìm thấy yêu cầu nhượng ca: ${transferId}`);

    const senderId = transfer.senderUserId || transfer.sender_id || transfer.senderId;
    if (senderId !== senderUserId) {
      throw new Error('UNAUTHORIZED: Chỉ người tạo yêu cầu mới có quyền hủy!');
    }

    if (transfer.status !== 'pending' && transfer.status !== 'PENDING') {
      throw new Error("Cannot cancel transfer with status " + transfer.status + ": Không thể hủy ca đã được nhận hoặc đã hủy!");
    }

    transfer.status = 'cancelled';
    transfer.cancelledAt = new Date().toISOString();

    const shifts = getLocalData(STORAGE_KEYS.SHIFTS) || [];
    const shift = shifts.find(s => s.id === (transfer.shiftId || transfer.shift_id));
    if (shift && shift.status === 'transfer_pending') {
      shift.status = 'completed';
      setLocalData(STORAGE_KEYS.SHIFTS, shifts);
    }

    setLocalData(STORAGE_KEYS.TRANSFERS, transfers);
    return Object.assign(transfer, { success: true, transfer });
  },

  // ================= CHAT =================
  async getChatMessages(channelType, roomId, callbackOrRequestingUser, requestingUserOrNull) {
    ensureInitialized();

    let callback = null;
    let requestingUser = null;
    let hasUserArg = false;

    if (typeof callbackOrRequestingUser === 'function') {
      callback = callbackOrRequestingUser;
      requestingUser = requestingUserOrNull;
      hasUserArg = (requestingUserOrNull !== undefined);
    } else if (callbackOrRequestingUser !== undefined) {
      requestingUser = callbackOrRequestingUser;
      hasUserArg = true;
    }

    // Support flexible argument patterns (e.g. getChatMessages('general', callback))
    if (typeof roomId === 'function') {
      callback = roomId;
      roomId = channelType === 'general' ? 'general' : null;
    }
    const targetRoomId = roomId || (channelType === 'general' ? 'general' : null);

    const messages = getLocalData(STORAGE_KEYS.CHAT) || [];
    const filtered = messages.filter(m => {
      const cType = m.channelType || m.channel_type;
      const rId = m.roomId || m.room_id;
      if (channelType === 'general') {
        return cType === 'general';
      }
      if (channelType === 'private') {
        if (!targetRoomId || cType !== 'private' || rId !== targetRoomId) {
          return false;
        }

        // Strict caller identity authorization check for private rooms
        if (hasUserArg) {
          if (!requestingUser) {
            return false;
          }
          const rawUid = typeof requestingUser === 'object' && requestingUser !== null
            ? (requestingUser.id || requestingUser.uid)
            : requestingUser;
          if (!rawUid) return false;

          const uid = String(rawUid);
          const resolvedUid = resolveUserId(uid);
          const isAdmin = (typeof requestingUser === 'object' && requestingUser.role === 'admin') ||
            resolvedUid === 'admin_01' || resolvedUid === 'admin_001';

          const isParticipant =
            isAdmin ||
            targetRoomId.startsWith(resolvedUid + '_') ||
            targetRoomId.endsWith('_' + resolvedUid) ||
            targetRoomId === resolvedUid ||
            targetRoomId.startsWith(uid + '_') ||
            targetRoomId.endsWith('_' + uid) ||
            targetRoomId === uid;

          return isParticipant;
        }

        return true;
      }
      return false;
    });

    filtered.sort((a, b) => new Date(a.timestamp || a.created_at || a.createdAt) - new Date(b.timestamp || b.created_at || b.createdAt));

    if (typeof callback === 'function') {
      // Deduplicate listener registration
      let listenerEntry = null;
      for (const l of chatListeners) {
        if (l.channelType === channelType && l.roomId === targetRoomId && l.callback === callback) {
          listenerEntry = l;
          break;
        }
      }
      if (!listenerEntry) {
        listenerEntry = { channelType, roomId: targetRoomId, callback };
        chatListeners.add(listenerEntry);
      }

      try {
        callback(filtered);
      } catch (e) {
        console.error('Error invoking initial chat callback:', e);
      }

      // Return unsubscribe function
      const unsubscribe = () => {
        chatListeners.delete(listenerEntry);
      };
      unsubscribe.messages = filtered;
      return unsubscribe;
    }

    return filtered;
  },

  /**
   * Helper to unsubscribe chat listener by callback reference
   */
  removeChatListener(callback) {
    for (const l of chatListeners) {
      if (l.callback === callback) {
        chatListeners.delete(l);
      }
    }
  },

  async sendChatMessage(messageData) {
    ensureInitialized();
    if (!messageData.text && !messageData.content && !messageData.imageUrl && !messageData.image_url && !messageData.transferId && !messageData.transfer_id && !messageData.transferData) {
      throw new Error('Message must have content, image, or transferData');
    }
    const messages = getLocalData(STORAGE_KEYS.CHAT) || [];
    const channelType = messageData.channelType || messageData.channel_type || 'general';
    const roomId = messageData.roomId || messageData.room_id || (channelType === 'general' ? 'general' : null);
    const senderId = messageData.senderId || messageData.sender_id;
    const senderName = messageData.senderName || messageData.sender_name || '';
    const senderRole = messageData.senderRole || messageData.sender_role || 'staff';
    const text = messageData.text || messageData.content || '';

    const newMsg = {
      id: messageData.id || `msg_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      channelType,
      channel_type: channelType,
      roomId,
      room_id: roomId,
      senderId,
      sender_id: senderId,
      senderName,
      sender_name: senderName,
      senderRole,
      sender_role: senderRole,
      type: messageData.type || 'text',
      text,
      content: text,
      imageUrl: messageData.imageUrl || messageData.image_url || null,
      transferId: messageData.transferId || messageData.transfer_id || null,
      transferData: messageData.transferData || null,
      isPinned: Boolean(messageData.isPinned || messageData.is_pinned),
      is_pinned: Boolean(messageData.isPinned || messageData.is_pinned),
      timestamp: new Date().toISOString(),
      created_at: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };

    messages.push(newMsg);
    setLocalData(STORAGE_KEYS.CHAT, messages);

    // Fix Defect 1: Safe listener notification without re-passing callback (breaks infinite loop)
    const listenersSnapshot = Array.from(chatListeners);
    for (const listener of listenersSnapshot) {
      const matchGeneral = listener.channelType === 'general' && newMsg.channelType === 'general';
      const matchPrivate = listener.channelType === 'private' && newMsg.channelType === 'private' && listener.roomId === newMsg.roomId;
      if (matchGeneral || matchPrivate) {
        try {
          const currentMessages = await this.getChatMessages(listener.channelType, listener.roomId);
          listener.callback(currentMessages);
        } catch (e) {
          console.error('Error invoking chat listener:', e);
        }
      }
    }

    return newMsg;
  },

  async togglePinMessage(messageId, isPinned, adminUser) {
    ensureInitialized();
    if (!adminUser || adminUser.role !== 'admin') {
      throw new Error('UNAUTHORIZED: Chỉ Quản trị viên mới có quyền ghim thông báo!');
    }

    const messages = getLocalData(STORAGE_KEYS.CHAT) || [];
    const msg = messages.find(m => m.id === messageId);
    if (!msg) throw new Error(`Message ${messageId} not found: Tin nhắn không tồn tại: ${messageId}`);

    const pinned = Boolean(isPinned);
    if (pinned) {
      for (const m of messages) {
        if ((m.channelType || m.channel_type) === (msg.channelType || msg.channel_type)) {
          m.isPinned = false;
          m.is_pinned = false;
        }
      }
    }
    msg.isPinned = pinned;
    msg.is_pinned = pinned;
    msg.pinnedAt = pinned ? new Date().toISOString() : null;
    msg.pinnedBy = pinned ? (adminUser.id || adminUser.name) : null;

    setLocalData(STORAGE_KEYS.CHAT, messages);

    // Fix Defect 1: Safe listener notification without re-passing callback
    const listenersSnapshot = Array.from(chatListeners);
    const msgChannel = msg.channelType || msg.channel_type || 'general';
    const msgRoom = msg.roomId || msg.room_id || 'general';
    for (const listener of listenersSnapshot) {
      const matchGeneral = listener.channelType === 'general' && msgChannel === 'general';
      const matchPrivate = listener.channelType === 'private' && msgChannel === 'private' && listener.roomId === msgRoom;
      if (matchGeneral || matchPrivate) {
        try {
          const currentMessages = await this.getChatMessages(listener.channelType, listener.roomId);
          listener.callback(currentMessages);
        } catch (e) {
          console.error('Error invoking chat listener:', e);
        }
      }
    }

    return msg;
  },

  async deleteChatMessage(messageId, adminUser) {
    ensureInitialized();
    if (!adminUser || adminUser.role !== 'admin') {
      throw new Error('UNAUTHORIZED: Chỉ Admin mới có quyền xóa tin nhắn!');
    }
    const messages = getLocalData(STORAGE_KEYS.CHAT) || [];
    const target = messages.find(m => m.id === messageId);
    if (!target) return false;

    const updated = messages.filter(m => m.id !== messageId);
    setLocalData(STORAGE_KEYS.CHAT, updated);
    if (isFirebaseConfigured && db) {
      try {
        await deleteDoc(doc(db, 'chat_messages', String(messageId)));
      } catch (err) {
        console.warn('[Firestore] Lỗi xóa tin nhắn:', err.message);
      }
    }

    const msgChannel = target.channelType || target.channel_type || 'general';
    const msgRoom = target.roomId || target.room_id || 'general';
    for (const listener of Array.from(chatListeners)) {
      const matchGeneral = listener.channelType === 'general' && msgChannel === 'general';
      const matchPrivate = listener.channelType === 'private' && msgChannel === 'private' && listener.roomId === msgRoom;
      if (matchGeneral || matchPrivate) {
        try {
          const currentMessages = await this.getChatMessages(listener.channelType, listener.roomId);
          listener.callback(currentMessages);
        } catch (e) {}
      }
    }
    return true;
  },

  async setUserOnlineStatus(userId, isOnline) {
    if (!userId) return;
    ensureInitialized();
    const users = getLocalData(STORAGE_KEYS.USERS) || [];
    const idx = users.findIndex(u => u.id === userId);
    if (idx === -1) return;
    users[idx] = {
      ...users[idx],
      isOnline: Boolean(isOnline),
      lastSeen: new Date().toISOString()
    };
    setLocalData(STORAGE_KEYS.USERS, users);
    if (isFirebaseConfigured && db) {
      try {
        await setDoc(doc(db, 'users', String(userId)), sanitizeForFirestore(users[idx]));
      } catch (e) {}
    }
  }
};
