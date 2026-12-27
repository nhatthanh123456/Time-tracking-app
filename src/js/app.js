/**
 * Điểm khởi chạy chính của Ứng dụng Chấm công & Quản lý Thu nhập Quán Cà phê
 * - Đăng nhập đơn giản: Chọn tên nhân viên + Bàn phím nhập mã PIN 4 số
 * - Điều hướng mượt giữa: Lịch chấm công (Nhân viên), Quản trị (Admin), và Kênh Chat nội bộ
 * - Tương thích đa thiết bị (Mobile bottom nav + Desktop sidebar)
 */

import { Storage } from './storage.js';
import { AppState } from './state.js';
import { parseVNDRate, formatCurrency } from './config.js';
import { initPWA, triggerPWAInstall } from './pwa.js';
import { renderStaffView } from './calendar.js';
import { renderAdminView } from './admin.js';
import { renderChatView, getUnreadCounts } from './chat.js';

/**
 * Hàm băm SHA-256 đồng bộ thuần JS (để kiểm tra mã PIN 4 số khớp 100% với seed-data.js)
 */
function sha256Sync(ascii) {
  const rightRotate = (v, a) => (v >>> a) | (v << (32 - a));
  const maxWord = Math.pow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = ascii.length * 8;
  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};

  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash.unshift((temp1 + temp2) | 0);
      hash[4] = (hash[4] + temp1) | 0;
      hash.pop();
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

// Gắn vào globalThis để AppState.login() sử dụng đồng nhất
if (typeof globalThis.hashPin !== 'function') {
  globalThis.hashPin = sha256Sync;
}

let canInstallPWA = false;
let toastTimer = null;

function showToast(message, type = 'info') {
  const existing = document.querySelector('.toast-box');
  if (existing) existing.remove();
  if (toastTimer) clearTimeout(toastTimer);

  const el = document.createElement('div');
  el.className = `toast-box toast-${type}`;
  el.textContent = message;
  document.body.appendChild(el);

  toastTimer = setTimeout(() => {
    el.remove();
  }, 3000);
}

/**
 * Quản lý lưu mã PIN tiện lợi trên thiết bị người dùng
 */
const SAVED_PINS_KEY = 'coffeeshop_saved_pins';
const LAST_USER_KEY = 'coffeeshop_last_user_id';

function getSavedPins() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_PINS_KEY) || '{}');
  } catch (e) {
    return {};
  }
}

function saveUserPin(userId, pin) {
  try {
    const map = getSavedPins();
    map[userId] = pin;
    localStorage.setItem(SAVED_PINS_KEY, JSON.stringify(map));
    localStorage.setItem(LAST_USER_KEY, userId);
  } catch (e) {}
}

function removeSavedPin(userId) {
  try {
    const map = getSavedPins();
    delete map[userId];
    localStorage.setItem(SAVED_PINS_KEY, JSON.stringify(map));
  } catch (e) {}
}

/**
 * Xóa toàn bộ dữ liệu mẫu dùng thử khi chạy bản chính thức trên trình duyệt
 */
function ensureCleanProductionStart() {
  try {
    if (localStorage.getItem('coffeeshop_clean_start') !== '1') {
      const keysToClear = [
        'coffeeshop_users', 'coffee_users',
        'coffeeshop_shifts', 'coffee_shifts',
        'coffeeshop_month_locks', 'coffee_month_locks',
        'coffeeshop_adjustments', 'coffee_adjustments',
        'coffeeshop_shift_transfers', 'coffee_transfers',
        'coffeeshop_chat_messages', 'coffee_messages'
      ];
      for (const k of keysToClear) {
        localStorage.setItem(k, JSON.stringify([]));
      }
      localStorage.setItem('coffeeshop_clean_start', '1');
      sessionStorage.removeItem('coffeeshop_auth_user');
      sessionStorage.removeItem('coffee_auth_user');
    }
  } catch (e) {}
}

/**
 * Màn hình Đăng nhập & Đăng ký mới (hỗ trợ cả 2 vai trò Admin và Nhân viên)
 */
let authMode = 'login'; // 'login' | 'register'
let userManuallyChoseRegister = false;

async function renderLoginScreen(appEl) {
  const users = await Storage.getUsers();
  const visibleUsers = users.filter((u) => u.status !== 'deleted' && (u.status === 'pending' || (u.isActive !== false && u.is_active !== false)));
  const activeUsers = visibleUsers.filter((u) => u.status !== 'pending');

  // Sắp xếp Admin lên đầu, sau đó tới nhân viên
  activeUsers.sort((a, b) => {
    if (a.role === 'admin' && b.role !== 'admin') return -1;
    if (a.role !== 'admin' && b.role === 'admin') return 1;
    return (a.name || '').localeCompare(b.name || '', 'vi');
  });

  const cloudStatus = Storage.getCloudSyncStatus ? Storage.getCloudSyncStatus() : { ok: true, usingBackup: false };

  // Nếu chưa có tài khoản nào VÀ kết nối server bình thường thì mới mở tab Đăng ký mới
  if (activeUsers.length === 0 && cloudStatus.ok) {
    authMode = 'register';
  }

  if (activeUsers.length === 0 && !cloudStatus.ok) {
    appEl.innerHTML = `
      <div class="login-wrapper">
        <div class="login-card space-y-4 text-center">
          <img src="/icons/icon-192.png?v=16" alt="Logo App" style="width:68px;height:68px;border-radius:16px;margin:0 auto;display:block;object-fit:cover;border:2px solid #f59e0b;">
          <h1 class="text-xl font-bold text-amber-400">Chấm Công Quán Cà Phê</h1>
          <div class="card p-3 space-y-2" style="background: rgba(245,158,11,0.12); border-color: var(--color-amber-500);">
            <div class="text-sm font-bold text-amber-400">⚠️ Chưa kết nối được máy chủ</div>
            <div class="text-xs text-slate-300">Tài khoản của bạn vẫn an toàn trên máy chủ. Hãy kiểm tra mạng và bấm tải lại.</div>
          </div>
          <button type="button" id="btn-retry-cloud-sync" class="btn btn-primary w-full">🔄 Thử kết nối lại</button>
        </div>
      </div>
    `;
    appEl.querySelector('#btn-retry-cloud-sync').onclick = async () => {
      await Storage.loadInitialCloudData();
      renderApp();
    };
    return;
  }

  const hasAdmin = activeUsers.some((u) => u.role === 'admin');

  if (authMode === 'register') {
    appEl.innerHTML = `
      <div class="login-wrapper">
        <div class="login-card space-y-4">
          <div class="text-center">
            <img src="/icons/icon-192.png?v=16" alt="Logo App" style="width:68px;height:68px;border-radius:16px;margin:0 auto 0.5rem auto;display:block;object-fit:cover;border:2px solid #f59e0b;">
            <h1 class="text-xl font-bold text-amber-400">Đăng Ký Tài Khoản</h1>
            <p class="text-xs text-slate-400 mt-1">${hasAdmin ? 'Tạo tài khoản Nhân viên để bắt đầu sử dụng' : 'Tạo tài khoản Admin hoặc Nhân viên để bắt đầu sử dụng'}</p>
          </div>

          <div class="flex gap-2">
            <button type="button" id="tab-auth-login" class="btn btn-secondary flex-1 text-xs" ${activeUsers.length === 0 ? 'disabled' : ''}>🔑 Đăng nhập</button>
            <button type="button" id="tab-auth-register" class="btn btn-primary flex-1 text-xs">➕ Đăng ký mới</button>
          </div>

          <form id="register-form" class="space-y-3">
            <div>
              <label class="text-xs text-slate-400 block mb-1">Vai trò *</label>
              <select id="reg-role" class="input">
                <option value="staff">👤 Nhân viên</option>
                ${hasAdmin ? '' : '<option value="admin">👑 Admin (Chủ quán)</option>'}
              </select>
              ${hasAdmin ? '<div class="text-xs text-slate-400 mt-1">🔒 Quán đã có 1 tài khoản Admin duy nhất.</div>' : ''}
            </div>

            <div>
              <label class="text-xs text-slate-400 block mb-1">Họ và tên *</label>
              <input id="reg-name" type="text" class="input" placeholder="Nhập họ và tên của bạn" required>
            </div>

            <div id="reg-rates-box" class="time-inputs-row">
              <div>
                <label class="text-xs text-slate-400 block mb-1">Lương ngày (đ/giờ)</label>
                <input id="reg-rate-day" type="number" step="any" inputmode="decimal" min="0" class="input" value="25000">
              </div>
              <div>
                <label class="text-xs text-slate-400 block mb-1">Lương khuya (đ/giờ)</label>
                <input id="reg-rate-night" type="number" step="any" inputmode="decimal" min="0" class="input" value="" placeholder="0 (Tự nhập sau)">
              </div>
            </div>

            <div class="time-inputs-row">
              <div>
                <label class="text-xs text-slate-400 block mb-1">Mã PIN 4 số *</label>
                <input id="reg-pin" type="password" inputmode="numeric" maxlength="4" class="input" placeholder="4 chữ số" required>
              </div>
              <div>
                <label class="text-xs text-slate-400 block mb-1">Nhập lại mã PIN *</label>
                <input id="reg-pin-confirm" type="password" inputmode="numeric" maxlength="4" class="input" placeholder="Nhập lại 4 số" required>
              </div>
            </div>

            <label class="flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
              <input id="reg-remember-pin" type="checkbox" checked style="width:18px;height:18px;accent-color:#f59e0b;">
              <span>Lưu mã PIN cho lần đăng nhập kế tiếp</span>
            </label>

            <div id="reg-error" class="text-xs text-red-400 text-center" style="min-height:16px;"></div>

            <button type="submit" class="btn btn-primary w-full">✅ Đăng ký & Vào ứng dụng ngay</button>
          </form>

          <button type="button" id="btn-login-install-app" class="btn btn-secondary w-full text-xs">📲 Cài thành App ra Màn hình chính</button>
        </div>
      </div>
    `;

    appEl.querySelector('#btn-login-install-app').onclick = () => handleInstallClick();

    const retryInlineBtn = appEl.querySelector('#btn-sync-retry-inline');
    if (retryInlineBtn) {
      retryInlineBtn.onclick = async () => {
        await Storage.loadInitialCloudData();
        renderApp();
      };
    }

    appEl.querySelector('#tab-auth-login').onclick = () => {
      if (activeUsers.length === 0) return;
      userManuallyChoseRegister = false;
      authMode = 'login';
      renderLoginScreen(appEl);
    };

    const roleSelect = appEl.querySelector('#reg-role');
    const ratesBox = appEl.querySelector('#reg-rates-box');
    roleSelect.onchange = () => {
      if (roleSelect.value === 'admin') {
        ratesBox.classList.add('hidden');
      } else {
        ratesBox.classList.remove('hidden');
      }
    };

    appEl.querySelector('#register-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = appEl.querySelector('#reg-error');
      const role = roleSelect.value;
      const name = appEl.querySelector('#reg-name').value.trim();
      const position = role === 'admin' ? 'Chủ quán' : 'Nhân viên';
      const rateDay = role === 'admin' ? 0 : (parseVNDRate(appEl.querySelector('#reg-rate-day').value) || 25000);
      const rawNight = appEl.querySelector('#reg-rate-night').value.trim();
      const rateNight = role === 'admin' ? 0 : (rawNight === '' ? 0 : parseVNDRate(rawNight));
      const pin = appEl.querySelector('#reg-pin').value.trim();
      const pinConfirm = appEl.querySelector('#reg-pin-confirm').value.trim();
      const rememberPin = appEl.querySelector('#reg-remember-pin').checked;

      if (!name) {
        errEl.textContent = '❌ Vui lòng nhập họ và tên!';
        return;
      }
      if (!/^\d{4}$/.test(pin)) {
        errEl.textContent = '❌ Mã PIN phải gồm đúng 4 chữ số!';
        return;
      }
      if (pin !== pinConfirm) {
        errEl.textContent = '❌ Mã PIN nhập lại không khớp!';
        return;
      }

      try {
        // Nếu quán đã có Admin và người đăng ký là Nhân viên -> trạng thái chờ Admin xét duyệt
        const needsApproval = role === 'staff' && hasAdmin;
        const newUser = await Storage.createUser({
          name,
          role,
          position,
          pin,
          hourly_rate_day: rateDay,
          hourly_rate_night: rateNight,
          status: needsApproval ? 'pending' : 'active'
        });
        localStorage.setItem(LAST_USER_KEY, newUser.id);
        if (rememberPin) {
          saveUserPin(newUser.id, pin);
        }
        userManuallyChoseRegister = false;
        authMode = 'login';

        if (needsApproval) {
          showToast('⏳ Đã gửi yêu cầu đăng ký! Chờ Chủ quán xét duyệt nhé.', 'info');
          renderApp();
          return;
        }

        await AppState.login(newUser.id, pin, Storage);
        showToast(`Đăng ký thành công! Chào mừng ${newUser.name}!`, 'success');
        renderApp();
      } catch (err) {
        errEl.textContent = '❌ ' + (err.message || 'Không thể tạo tài khoản!');
      }
    };
    return;
  }

  const savedPins = getSavedPins();
  const lastUserId = localStorage.getItem(LAST_USER_KEY);
  let boundUser = visibleUsers.find((u) => u.id === lastUserId) || null;
  let manualNameMode = !boundUser;
  let typedName = '';
  let pinBuffer = '';

  function renderLoginBody() {
    const isBoundPending = boundUser && boundUser.status === 'pending';
    const savedPinForBound = boundUser ? (savedPins[boundUser.id] || '') : '';

    appEl.innerHTML = `
      <div class="login-wrapper">
        <div class="login-card space-y-4">
          <div class="text-center">
            <img src="/icons/icon-192.png?v=16" alt="Logo App" style="width:68px;height:68px;border-radius:16px;margin:0 auto 0.5rem auto;display:block;object-fit:cover;border:2px solid #f59e0b;">
            <h1 class="text-xl font-bold text-amber-400">Chấm Công Quán Cà Phê</h1>
            <p class="text-xs text-slate-400 mt-1">${manualNameMode ? 'Nhập đúng họ tên và mã PIN 4 số của bạn' : 'Đăng nhập tài khoản của bạn'}</p>
          </div>

          ${!cloudStatus.ok || cloudStatus.usingBackup ? `
            <div class="card p-2 flex items-center justify-between gap-2 text-xs" style="background: rgba(245,158,11,0.12); border-color: var(--color-amber-500);">
              <span class="text-amber-300">💾 Đang dùng bản sao lưu trên máy</span>
              <button type="button" id="btn-sync-retry-inline" class="text-amber-400 font-bold" style="background:none;border:none;cursor:pointer;">Đồng bộ</button>
            </div>
          ` : ''}

          <div class="flex gap-2">
            <button type="button" id="tab-auth-login" class="btn btn-primary flex-1 text-xs">🔑 Đăng nhập</button>
            <button type="button" id="tab-auth-register" class="btn btn-secondary flex-1 text-xs">➕ Đăng ký mới</button>
          </div>

          ${!manualNameMode && boundUser ? `
            <div class="card p-3 flex items-center justify-between gap-2" style="background: var(--bg-slate-900); border-color: var(--color-amber-500);">
              <div class="font-bold text-slate-100 text-sm">
                ${boundUser.role === 'admin' ? '👑 [Admin] ' : '👤 '}${escapeHtml(boundUser.name)}
              </div>
              <button type="button" id="btn-switch-account" class="text-xs text-amber-400" style="background:none;border:none;cursor:pointer;">Đổi TK</button>
            </div>
          ` : `
            <div>
              <label class="text-xs text-slate-400 block mb-1">Họ và tên tài khoản *</label>
              <input id="login-name-input" type="text" class="input" value="${escapeHtml(typedName)}" placeholder="Nhập đúng tên đã đăng ký" autocomplete="username">
            </div>
          `}

          ${!manualNameMode && boundUser && isBoundPending ? `
            <div class="card p-3 text-center space-y-2" style="background: rgba(245,158,11,0.12); border-color: var(--color-amber-500);">
              <div class="text-sm font-bold text-amber-400">⏳ Đang chờ Chủ quán xét duyệt</div>
              <div class="text-xs text-slate-300">Yêu cầu đăng ký của bạn đã được gửi tới Admin. Ngay khi được duyệt, màn hình này sẽ tự mở để bạn đăng nhập!</div>
            </div>
          ` : !manualNameMode && boundUser && savedPinForBound ? `
            <div class="space-y-2">
              <button type="button" id="btn-quick-login" class="btn btn-primary w-full">⚡ Đăng nhập nhanh (Đã lưu PIN)</button>
            </div>
          ` : `
            <div>
              <div class="text-xs text-slate-400 text-center">Nhập mã PIN 4 số cá nhân</div>
              <div class="pin-dots" id="pin-dots">
                <span class="pin-dot"></span>
                <span class="pin-dot"></span>
                <span class="pin-dot"></span>
                <span class="pin-dot"></span>
              </div>
              <div id="login-error" class="text-xs text-red-400 text-center" style="min-height:18px;"></div>
            </div>

            <label class="flex items-center justify-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input id="login-remember-pin" type="checkbox" checked style="width:16px;height:16px;accent-color:#f59e0b;">
              <span>Lưu mã PIN cho lần đăng nhập kế tiếp</span>
            </label>

            <div class="pin-keypad">
              ${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Xóa hết', '0', '⌫'].map((key) => `
                <button type="button" class="pin-key ${key.length > 1 ? 'pin-key-action' : ''}" data-key="${key}">${key}</button>
              `).join('')}
            </div>
          `}

          <button type="button" id="btn-login-install-app" class="btn btn-secondary w-full text-xs">📲 Cài thành App ra Màn hình chính</button>
        </div>
      </div>
    `;

    appEl.querySelector('#btn-login-install-app').onclick = () => handleInstallClick();

    const retryInlineBtn = appEl.querySelector('#btn-sync-retry-inline');
    if (retryInlineBtn) {
      retryInlineBtn.onclick = async () => {
        await Storage.loadInitialCloudData();
        renderApp();
      };
    }

    appEl.querySelector('#tab-auth-register').onclick = () => {
      userManuallyChoseRegister = true;
      authMode = 'register';
      renderLoginScreen(appEl);
    };

    const switchBtn = appEl.querySelector('#btn-switch-account');
    if (switchBtn) {
      switchBtn.onclick = () => {
        manualNameMode = true;
        typedName = '';
        pinBuffer = '';
        renderLoginBody();
      };
    }

    const nameInput = appEl.querySelector('#login-name-input');
    if (nameInput) {
      nameInput.oninput = () => {
        typedName = nameInput.value;
      };
    }

    if (!manualNameMode && boundUser && isBoundPending) {
      return;
    }

    if (!manualNameMode && boundUser && savedPinForBound) {
      appEl.querySelector('#btn-quick-login').onclick = async () => {
        try {
          const loggedInUser = await AppState.login(boundUser.id, savedPinForBound, Storage);
          localStorage.setItem(LAST_USER_KEY, boundUser.id);
          showToast(`Chào mừng ${loggedInUser.name}!`, 'success');
          renderApp();
        } catch (err) {
          removeSavedPin(boundUser.id);
          delete savedPins[boundUser.id];
          showToast('Mã PIN đã lưu không còn hợp lệ, vui lòng nhập lại!', 'error');
          renderLoginBody();
        }
      };
      return;
    }

    const dots = appEl.querySelectorAll('.pin-dot');
    const errEl = appEl.querySelector('#login-error');

    function updateDots() {
      dots.forEach((dot, idx) => {
        dot.classList.toggle('filled', idx < pinBuffer.length);
      });
    }

    async function tryLogin() {
      const rememberChecked = appEl.querySelector('#login-remember-pin').checked;
      let targetUser = boundUser;

      if (manualNameMode) {
        const cleanName = typedName.trim().toLowerCase();
        if (!cleanName) {
          pinBuffer = '';
          updateDots();
          errEl.textContent = '❌ Vui lòng nhập họ và tên tài khoản trước!';
          return;
        }
        targetUser = visibleUsers.find((u) => (u.name || '').trim().toLowerCase() === cleanName) || null;
        if (!targetUser) {
          pinBuffer = '';
          updateDots();
          errEl.textContent = '❌ Không tìm thấy tài khoản hoặc mã PIN chưa đúng!';
          return;
        }
        if (targetUser.status === 'pending') {
          pinBuffer = '';
          updateDots();
          errEl.textContent = '⏳ Tài khoản của bạn đang chờ Chủ quán (Admin) xét duyệt!';
          return;
        }
      }

      try {
        const loggedInUser = await AppState.login(targetUser.id, pinBuffer, Storage);
        localStorage.setItem(LAST_USER_KEY, targetUser.id);
        if (rememberChecked) {
          saveUserPin(targetUser.id, pinBuffer);
        }
        showToast(`Chào mừng ${loggedInUser.name}!`, 'success');
        renderApp();
      } catch (err) {
        pinBuffer = '';
        updateDots();
        errEl.textContent = '❌ Tên tài khoản hoặc mã PIN chưa đúng!';
      }
    }

    appEl.querySelectorAll('.pin-key').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.key;
        errEl.textContent = '';
        if (k === 'Xóa hết') {
          pinBuffer = '';
          updateDots();
          return;
        }
        if (k === '⌫') {
          pinBuffer = pinBuffer.slice(0, -1);
          updateDots();
          return;
        }
        if (pinBuffer.length < 4) {
          pinBuffer += k;
          updateDots();
          if (pinBuffer.length === 4) {
            tryLogin();
          }
        }
      };
    });
  }

  renderLoginBody();
}

let presenceHeartbeatTimer = null;

function startPresenceHeartbeat(user) {
  stopPresenceHeartbeat();
  if (!user || !user.id) return;
  Storage.setUserOnlineStatus(user.id, true);
  presenceHeartbeatTimer = setInterval(() => {
    if (AppState.isAuthenticated && AppState.currentUser) {
      Storage.setUserOnlineStatus(AppState.currentUser.id, true);
    }
  }, 45000);
}

function stopPresenceHeartbeat(markOfflineUserId = null) {
  if (presenceHeartbeatTimer) {
    clearInterval(presenceHeartbeatTimer);
    presenceHeartbeatTimer = null;
  }
  if (markOfflineUserId) {
    Storage.setUserOnlineStatus(markOfflineUserId, false);
  }
}

async function refreshChatUnreadBadges() {
  if (!AppState.isAuthenticated || !AppState.currentUser) return;
  const unread = await getUnreadCounts(AppState.currentUser);
  document.querySelectorAll('.js-chat-unread-badge').forEach((el) => {
    if (unread.total > 0) {
      el.textContent = unread.total > 99 ? '99+' : String(unread.total);
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  });
}

/**
 * Vẽ khung ứng dụng chính sau khi đã đăng nhập
 */
async function renderApp() {
  const appEl = document.getElementById('app');
  if (!appEl) return;

  if (!AppState.isAuthenticated || !AppState.currentUser) {
    stopPresenceHeartbeat();
    await renderLoginScreen(appEl);
    return;
  }

  const user = AppState.currentUser;
  const isAdmin = user.role === 'admin';
  const view = AppState.activeView || (isAdmin ? 'admin' : 'staff');
  const [pendingCount, unread] = await Promise.all([
    isAdmin ? Storage.getPendingUsers().then((l) => l.length) : Promise.resolve(0),
    getUnreadCounts(user)
  ]);

  if (!presenceHeartbeatTimer) {
    startPresenceHeartbeat(user);
  }

  const navTabs = isAdmin
    ? [
        { id: 'admin', icon: '📊', label: pendingCount > 0 ? `Quản trị (🔔${pendingCount})` : 'Quản trị quán' },
        { id: 'chat', icon: '💬', label: 'Chat nội bộ', unread: unread.total }
      ]
    : [
        { id: 'staff', icon: '📅', label: 'Lịch & Lương' },
        { id: 'chat', icon: '💬', label: 'Chat & Đổi ca', unread: unread.total }
      ];

  appEl.innerHTML = `
    <div class="app-shell">
      <header class="app-header">
        <div class="flex items-center gap-2 min-w-0">
          <img src="/icons/icon-192.png?v=16" alt="Logo" style="width:36px;height:36px;border-radius:10px;object-fit:cover;flex-shrink:0;">
          <div class="min-w-0">
            <div class="font-bold text-sm text-slate-100 truncate">${escapeHtml(user.name)}</div>
            <div class="text-xs text-slate-400 truncate">
              ${isAdmin ? '👑 Chủ quán (Admin)' : escapeHtml(user.position || 'Nhân viên')}
            </div>
          </div>
        </div>
        <button id="btn-logout" class="btn btn-secondary text-xs px-3 py-1" style="min-height:36px;">🚪 Đăng xuất</button>
      </header>

      <div class="app-body">
        <!-- Sidebar cho Máy tính -->
        <aside class="desktop-sidebar">
          ${navTabs.map((t) => `
            <button class="desktop-nav-btn ${view === t.id ? 'active' : ''}" data-view="${t.id}">
              <span>${t.icon}</span>
              <span class="flex-1">${t.label}</span>
              ${t.id === 'chat' ? `<span class="unread-badge js-chat-unread-badge ${t.unread > 0 ? '' : 'hidden'}">${t.unread > 0 ? (t.unread > 99 ? '99+' : t.unread) : ''}</span>` : ''}
            </button>
          `).join('')}
        </aside>

        <!-- Nội dung chính -->
        <main id="view-container" class="app-main"></main>
      </div>

      <!-- Thanh điều hướng dưới cùng cho Điện thoại -->
      <nav class="mobile-nav">
        ${navTabs.map((t) => `
          <button class="nav-item ${view === t.id ? 'active' : ''}" data-view="${t.id}">
            <span class="nav-icon" style="position:relative;display:inline-flex;align-items:center;gap:4px;">
              <span>${t.icon}</span>
              ${t.id === 'chat' ? `<span class="unread-badge js-chat-unread-badge ${t.unread > 0 ? '' : 'hidden'}">${t.unread > 0 ? (t.unread > 99 ? '99+' : t.unread) : ''}</span>` : ''}
            </span>
            <span>${t.label}</span>
          </button>
        `).join('')}
      </nav>
    </div>
  `;

  // Đăng xuất
  appEl.querySelector('#btn-logout').onclick = () => {
    const uid = user.id;
    stopPresenceHeartbeat(uid);
    AppState.logout();
    renderApp();
  };

  // Chuyển tab
  appEl.querySelectorAll('[data-view]').forEach((btn) => {
    btn.onclick = () => {
      AppState.setActiveView(btn.dataset.view);
    };
  });

  // Render phân hệ tương ứng
  const viewContainer = appEl.querySelector('#view-container');
  if (view === 'admin' && isAdmin) {
    await renderAdminView(viewContainer, showToast);
  } else if (view === 'chat') {
    await renderChatView(viewContainer, showToast, () => refreshChatUnreadBadges());
  } else {
    await renderStaffView(viewContainer, showToast);
  }
}

function openInstallGuideModal() {
  const existing = document.getElementById('pwa-install-modal');
  if (existing) existing.remove();

  const div = document.createElement('div');
  div.id = 'pwa-install-modal';
  div.className = 'modal-backdrop';
  div.innerHTML = `
    <div class="modal-panel space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="text-base font-bold text-amber-400">📱 Cài thành App ra Màn hình chính</h3>
        <button id="btn-close-pwa-guide" class="btn btn-secondary px-3 py-1" style="min-height:34px;">✕</button>
      </div>
      <div class="space-y-2 text-xs text-slate-200">
        <div class="card p-3" style="background: var(--bg-slate-900);">
          <strong class="text-amber-400">🍎 Trên iPhone (dùng Safari):</strong>
          <div class="mt-1 text-slate-300">1. Bấm nút <strong>Chia sẻ (ô vuông có mũi tên lên)</strong> ở thanh dưới cùng.<br>2. Kéo xuống chọn <strong>"Thêm vào Màn hình chính"</strong> → bấm <strong>Thêm</strong>.</div>
        </div>
        <div class="card p-3" style="background: var(--bg-slate-900);">
          <strong class="text-emerald-400">🤖 Trên Android (dùng Chrome):</strong>
          <div class="mt-1 text-slate-300">1. Bấm dấu <strong>⋮ (3 chấm)</strong> góc trên bên phải.<br>2. Chọn <strong>"Cài đặt ứng dụng"</strong> hoặc <strong>"Thêm vào Màn hình chính"</strong>.</div>
        </div>
        <div class="card p-3" style="background: var(--bg-slate-900);">
          <strong class="text-slate-100">💻 Trên Máy tính (Chrome / Edge):</strong>
          <div class="mt-1 text-slate-300">Bấm biểu tượng <strong>Cài đặt (màn hình có mũi tên)</strong> ở góc phải thanh địa chỉ, hoặc menu <strong>⋮ → Lưu và chia sẻ → Cài đặt ứng dụng</strong>.</div>
        </div>
      </div>
      <p class="text-xs text-slate-400 text-center">Sau khi cài xong, mở từ icon ngoài màn hình sẽ chạy toàn màn hình như app thật, không còn thanh địa chỉ web!</p>
    </div>
  `;
  document.body.appendChild(div);
  div.querySelector('#btn-close-pwa-guide').onclick = () => div.remove();
  div.onclick = (e) => { if (e.target.id === 'pwa-install-modal') div.remove(); };
}

async function handleInstallClick() {
  if (canInstallPWA) {
    const accepted = await triggerPWAInstall();
    if (accepted) {
      showToast('🎉 Đã cài ứng dụng ra màn hình chính!', 'success');
      return;
    }
  }
  openInstallGuideModal();
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Khởi động ứng dụng khi trình duyệt tải xong DOM
if (typeof document !== 'undefined') {
  ensureCleanProductionStart();
  Storage.init();
  AppState.init();

  let cloudRenderTimer = null;

  AppState.subscribe('view:change', () => renderApp());
  AppState.subscribe('month:change', () => renderApp());

  initPWA((available) => {
    canInstallPWA = available;
    if (AppState.isAuthenticated) renderApp();
  });

  async function bootApp() {
    const appEl = document.getElementById('app');
    if (appEl && !AppState.isAuthenticated) {
      appEl.innerHTML = `
        <div class="login-wrapper">
          <div class="login-card text-center space-y-2">
            <div class="text-3xl">☕</div>
            <div class="text-sm font-semibold text-amber-400">Đang đồng bộ dữ liệu quán...</div>
          </div>
        </div>
      `;
    }

    // Chờ tải dữ liệu từ Cloud Firestore xong trước khi mở màn hình Đăng nhập
    await Storage.loadInitialCloudData();

    if (AppState.isAuthenticated && AppState.currentUser) {
      const freshUser = await Storage.getUserById(AppState.currentUser.id);
      if (freshUser && freshUser.status !== 'deleted' && freshUser.isActive !== false && freshUser.is_active !== false) {
        AppState.setCurrentUser({ ...freshUser });
      }
    }

    Storage.initCloudSync(async (entity) => {
      if (entity === 'chat_messages') {
        refreshChatUnreadBadges();
        return;
      }
      if (entity === 'users' && AppState.isAuthenticated && AppState.currentUser) {
        const freshUser = await Storage.getUserById(AppState.currentUser.id);
        if (freshUser && freshUser.status !== 'deleted' && freshUser.isActive !== false && freshUser.is_active !== false) {
          AppState.currentUser = { ...freshUser };
        }
      }
      if (!AppState.isAuthenticated && authMode === 'register' && userManuallyChoseRegister) return;
      if (entity === 'users' && !AppState.isAuthenticated && !userManuallyChoseRegister) {
        authMode = 'login';
      }
      if (AppState.isAuthenticated && AppState.activeView === 'chat' && entity === 'users') {
        // Cập nhật trạng thái Online của thành viên mà không làm mất chữ đang gõ
        const inputEl = document.getElementById('chat-text-input');
        if (inputEl && inputEl.value.trim().length > 0) return;
      }
      if (cloudRenderTimer) clearTimeout(cloudRenderTimer);
      cloudRenderTimer = setTimeout(() => {
        renderApp();
      }, 150);
    });

    window.addEventListener('beforeunload', () => {
      if (AppState.isAuthenticated && AppState.currentUser) {
        Storage.setUserOnlineStatus(AppState.currentUser.id, false);
      }
    });

    await renderApp();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => bootApp());
  } else {
    bootApp();
  }
}
