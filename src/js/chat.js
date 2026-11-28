/**
 * Kênh Chat Nội Bộ & Đổi/Nhượng Ca Tự Chủ
 * - Đếm số tin nhắn chưa đọc (chấm đỏ) & tự xóa số khi bấm vào đọc
 * - Hiển thị ai đang Online khi đăng nhập & cho phép nhắn tin riêng 1-1 với bất kỳ ai (Chủ quán hoặc đồng nghiệp)
 * - Admin có quyền ghim thông báo và xóa tin nhắn
 * - Nhóm chung hỗ trợ gửi ảnh nén và nhận nhượng ca 1 chạm
 */

import { Storage } from './storage.js';
import { AppState } from './state.js';
import { formatHours } from './config.js';

let activeChatUnsub = null;
let activeChannel = 'general'; // 'general' | 'private'

export function isUserOnline(u) {
  if (!u || !u.isOnline || !u.lastSeen) return false;
  const diffMs = Date.now() - new Date(u.lastSeen).getTime();
  return diffMs >= -60000 && diffMs <= 150000; // Trong vòng 2.5 phút gần nhất
}

export function getPrivateRoomId(uidA, uidB) {
  return [String(uidA), String(uidB)].sort().join('__');
}

function getReadMap(userId) {
  try {
    return JSON.parse(localStorage.getItem(`coffeeshop_chat_read_${userId}`) || '{}');
  } catch (e) {
    return {};
  }
}

export function markRoomRead(userId, roomId) {
  if (!userId || !roomId) return;
  try {
    const map = getReadMap(userId);
    map[roomId] = Date.now();
    localStorage.setItem(`coffeeshop_chat_read_${userId}`, JSON.stringify(map));
  } catch (e) {}
}

/**
 * Đếm số tin nhắn chưa đọc của người dùng hiện tại (Nhóm chung + từng phòng 1-1)
 */
export async function getUnreadCounts(user) {
  if (!user) return { total: 0, general: 0, privateTotal: 0, byRoom: {} };
  const readMap = getReadMap(user.id);
  const generalMsgs = await Storage.getChatMessages('general', 'general', user);

  let generalUnread = 0;
  const lastReadGeneral = readMap['general'] || 0;
  for (const m of generalMsgs) {
    const sender = m.senderId || m.sender_id;
    const ts = new Date(m.timestamp || m.created_at || m.createdAt || 0).getTime();
    if (sender !== user.id && ts > lastReadGeneral) {
      generalUnread += 1;
    }
  }

  // Đếm tin nhắn riêng 1-1 với tất cả thành viên khác
  const allUsers = await Storage.getUsers();
  const others = allUsers.filter(
    (u) => u.id !== user.id && u.status !== 'deleted' && u.status !== 'pending' && u.isActive !== false && u.is_active !== false
  );

  let privateTotal = 0;
  const byRoom = { general: generalUnread };

  for (const partner of others) {
    const roomId = getPrivateRoomId(user.id, partner.id);
    const msgs = await Storage.getChatMessages('private', roomId, user);
    const lastRead = readMap[roomId] || 0;
    let count = 0;
    for (const m of msgs) {
      const sender = m.senderId || m.sender_id;
      const ts = new Date(m.timestamp || m.created_at || m.createdAt || 0).getTime();
      if (sender !== user.id && ts > lastRead) count += 1;
    }
    if (count > 0) {
      byRoom[roomId] = count;
      privateTotal += count;
    }
  }

  return {
    total: generalUnread + privateTotal,
    general: generalUnread,
    privateTotal,
    byRoom
  };
}

function cleanupChatListener() {
  if (typeof activeChatUnsub === 'function') {
    activeChatUnsub();
    activeChatUnsub = null;
  }
}

export async function renderChatView(container, showToast, onUnreadUpdated) {
  cleanupChatListener();
  const user = AppState.currentUser;
  if (!user) return;

  const isAdmin = user.role === 'admin';
  const allUsers = await Storage.getUsers();
  const otherMembers = allUsers
    .filter((u) => u.id !== user.id && u.status !== 'deleted' && u.status !== 'pending' && u.isActive !== false && u.is_active !== false)
    .sort((a, b) => {
      // Đưa người đang Online lên đầu, tiếp theo là Admin, sau đó theo tên
      const aOn = isUserOnline(a) ? 1 : 0;
      const bOn = isUserOnline(b) ? 1 : 0;
      if (aOn !== bOn) return bOn - aOn;
      if (a.role === 'admin' && b.role !== 'admin') return -1;
      if (a.role !== 'admin' && b.role === 'admin') return 1;
      return (a.name || '').localeCompare(b.name || '', 'vi');
    });

  // Nếu đang mở chat riêng mà chưa chọn ai, chọn người đầu tiên
  if (!AppState.activePrivatePartner || !otherMembers.some((m) => m.id === AppState.activePrivatePartner.id)) {
    AppState.activePrivatePartner = otherMembers[0] || null;
  }

  const partner = AppState.activePrivatePartner;
  const currentRoomId = activeChannel === 'general'
    ? 'general'
    : (partner ? getPrivateRoomId(user.id, partner.id) : null);

  // Đánh dấu phòng đang mở là đã đọc ngay lập tức -> xóa số chưa đọc
  if (currentRoomId) {
    markRoomRead(user.id, currentRoomId);
    if (typeof onUnreadUpdated === 'function') onUnreadUpdated();
  }

  const unread = await getUnreadCounts(user);
  const onlineCount = otherMembers.filter((m) => isUserOnline(m)).length;

  container.innerHTML = `
    <div class="max-w-4xl mx-auto space-y-3">
      <!-- Thanh hiển thị ai đang Online & bấm để nhắn tin riêng 1-1 -->
      <div class="card p-3 space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="font-bold text-slate-200">🟢 Đang hoạt động (${onlineCount}/${otherMembers.length})</span>
          <span class="text-slate-400">Chạm tên để nhắn riêng 1-1</span>
        </div>
        <div class="online-users-strip">
          ${otherMembers.length === 0 ? `<span class="text-xs text-slate-400">Chưa có thành viên khác trong quán.</span>` : otherMembers.map((m) => {
            const onl = isUserOnline(m);
            const rId = getPrivateRoomId(user.id, m.id);
            const uCount = unread.byRoom[rId] || 0;
            const isSelected = activeChannel === 'private' && partner && partner.id === m.id;
            return `
              <button type="button" class="online-user-chip ${isSelected ? 'active' : ''}" data-partner-id="${m.id}">
                <span class="${onl ? 'online-dot' : 'offline-dot'}"></span>
                <span>${m.role === 'admin' ? '👑 ' : ''}${escapeHtml(m.name)}</span>
                ${uCount > 0 ? `<span class="unread-badge">${uCount}</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <!-- Chọn kênh Nhóm chung / Chat riêng 1-1 -->
      <div class="grid grid-cols-2 gap-2">
        <button id="tab-chat-general" class="btn ${activeChannel === 'general' ? 'btn-primary' : 'btn-secondary'} text-xs px-3 gap-2">
          <span>💬 Nhóm chung quán</span>
          ${unread.general > 0 ? `<span class="unread-badge">${unread.general}</span>` : ''}
        </button>
        <button id="tab-chat-private" class="btn ${activeChannel === 'private' ? 'btn-primary' : 'btn-secondary'} text-xs px-3 gap-2">
          <span>🔒 ${partner ? `Riêng: ${escapeHtml(partner.name)}` : 'Chat riêng 1-1'}</span>
          ${unread.privateTotal > 0 ? `<span class="unread-badge">${unread.privateTotal}</span>` : ''}
        </button>
      </div>

      <!-- Khung chat chính -->
      <div class="chat-container">
        <div id="chat-pinned-slot"></div>
        <div id="chat-messages-list" class="chat-messages-list">
          <div class="text-xs text-slate-400 text-center py-4">Đang tải tin nhắn...</div>
        </div>

        <form id="chat-send-form" class="chat-input-bar">
          <label class="btn btn-secondary px-3" title="Gửi ảnh" style="min-height:42px;cursor:pointer;">
            📷
            <input id="chat-image-input" type="file" accept="image/*" class="hidden">
          </label>
          <input id="chat-text-input" type="text" class="input flex-1" placeholder="${activeChannel === 'general' ? 'Nhắn tin cho cả quán...' : (partner ? `Nhắn riêng cho ${partner.name}...` : 'Chọn người để nhắn riêng...')}" autocomplete="off" ${activeChannel === 'private' && !partner ? 'disabled' : ''}>
          <button type="submit" class="btn btn-primary px-4" ${activeChannel === 'private' && !partner ? 'disabled' : ''}>Gửi</button>
        </form>
      </div>
    </div>
  `;

  // Bấm vào 1 người trên thanh Online -> mở ngay chat riêng 1-1 với người đó
  container.querySelectorAll('.online-user-chip[data-partner-id]').forEach((btn) => {
    btn.onclick = () => {
      const target = otherMembers.find((m) => m.id === btn.dataset.partnerId);
      if (target) {
        AppState.activePrivatePartner = target;
        activeChannel = 'private';
        renderChatView(container, showToast, onUnreadUpdated);
      }
    };
  });

  // Chuyển tab kênh chat
  container.querySelector('#tab-chat-general').onclick = () => {
    activeChannel = 'general';
    renderChatView(container, showToast, onUnreadUpdated);
  };
  container.querySelector('#tab-chat-private').onclick = () => {
    activeChannel = 'private';
    renderChatView(container, showToast, onUnreadUpdated);
  };

  if (activeChannel === 'private' && !currentRoomId) {
    container.querySelector('#chat-messages-list').innerHTML =
      `<div class="text-xs text-slate-400 text-center py-6">Chưa có thành viên nào khác để nhắn tin riêng.</div>`;
    return;
  }

  // Hàm vẽ lại danh sách tin nhắn + trạng thái nhượng ca mới nhất
  async function renderMessages(messages) {
    const pinnedSlot = container.querySelector('#chat-pinned-slot');
    const listEl = container.querySelector('#chat-messages-list');
    if (!pinnedSlot || !listEl) return;

    // Đang mở xem phòng này thì luôn cập nhật đã đọc để không nhảy số chưa đọc
    markRoomRead(user.id, currentRoomId);
    if (typeof onUnreadUpdated === 'function') onUnreadUpdated();

    const allTransfers = await Storage.getTransfers();
    const transferMap = {};
    for (const t of allTransfers) transferMap[t.id] = t;

    // Tin nhắn ghim (chỉ ở nhóm chung)
    const pinnedMsg = activeChannel === 'general' ? messages.find((m) => m.isPinned || m.is_pinned) : null;
    if (pinnedMsg) {
      pinnedSlot.innerHTML = `
        <div class="chat-pinned-banner">
          <div class="truncate">
            <strong class="text-amber-400">📌 Thông báo ghim:</strong>
            <span class="text-slate-100">${escapeHtml(pinnedMsg.text || pinnedMsg.content)}</span>
          </div>
          ${isAdmin ? `<button id="btn-unpin-top" class="btn btn-secondary text-xs py-1 px-2" style="min-height:30px;">Bỏ ghim</button>` : ''}
        </div>
      `;
      const unpinBtn = pinnedSlot.querySelector('#btn-unpin-top');
      if (unpinBtn) {
        unpinBtn.onclick = async () => {
          await Storage.togglePinMessage(pinnedMsg.id, false, user);
          showToast('Đã bỏ ghim thông báo.', 'info');
        };
      }
    } else if (activeChannel === 'private' && partner) {
      const partnerOnl = isUserOnline(partner);
      pinnedSlot.innerHTML = `
        <div class="chat-pinned-banner" style="background: rgba(15,23,42,0.7); border-color: var(--border-slate-700);">
          <div class="flex items-center gap-2 text-xs">
            <span class="${partnerOnl ? 'online-dot' : 'offline-dot'}"></span>
            <strong>${partner.role === 'admin' ? '👑 ' : '👤 '}${escapeHtml(partner.name)}</strong>
            <span class="text-slate-400">${partnerOnl ? 'Đang hoạt động' : 'Ngoại tuyến'}</span>
          </div>
          <span class="text-xs text-slate-400">🔒 Riêng tư 1-1</span>
        </div>
      `;
    } else {
      pinnedSlot.innerHTML = '';
    }

    if (!messages || messages.length === 0) {
      listEl.innerHTML = `<div class="text-xs text-slate-400 text-center py-6">Chưa có tin nhắn nào. Hãy bắt đầu trò chuyện!</div>`;
      return;
    }

    listEl.innerHTML = messages.map((m) => {
      const isMine = (m.senderId || m.sender_id) === user.id;
      const timeStr = m.timestamp ? new Date(m.timestamp).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
      const tId = m.transferId || m.transfer_id;
      const transfer = tId ? transferMap[tId] : null;

      let transferHtml = '';
      if (transfer) {
        const isPending = transfer.status === 'pending' || transfer.status === 'PENDING';
        const isSender = (transfer.senderUserId || transfer.senderId) === user.id;
        const targetUid = transfer.targetUserId || transfer.receiverId;
        const canAccept = isPending && !isSender && (!targetUid || targetUid === 'all' || targetUid === user.id);

        transferHtml = `
          <div class="transfer-card space-y-1 text-xs">
            <div class="font-bold text-amber-400">🔄 Yêu cầu Nhượng ca (${transfer.date})</div>
            <div class="text-slate-200">Giờ: ${transfer.startTime} - ${transfer.endTime} (${formatHours(transfer.hours || 0)})</div>
            ${transfer.targetUserName ? `<div class="text-slate-300">Chỉ định cho: <strong>${escapeHtml(transfer.targetUserName)}</strong></div>` : ''}
            <div class="pt-1 flex gap-2">
              ${isPending && canAccept ? `
                <button class="btn btn-primary text-xs py-1 px-3 btn-accept-tr" data-tid="${transfer.id}" style="min-height:34px;">✅ Đồng ý nhận ca</button>
              ` : ''}
              ${isPending && isSender ? `
                <button class="btn btn-danger text-xs py-1 px-3 btn-cancel-tr" data-tid="${transfer.id}" style="min-height:34px;">❌ Hủy nhượng</button>
              ` : ''}
              ${transfer.status === 'accepted' ? `
                <span class="badge badge-emerald">✅ Đã nhận bởi ${escapeHtml(transfer.acceptedByName || transfer.receiverName || 'đồng nghiệp')}</span>
              ` : ''}
              ${transfer.status === 'cancelled' ? `
                <span class="badge badge-red">Đã hủy nhượng</span>
              ` : ''}
            </div>
          </div>
        `;
      }

      return `
        <div class="chat-bubble ${isMine ? 'mine' : ''}">
          <div class="flex items-center justify-between gap-3 text-xs mb-1" style="opacity:0.85;">
            <strong>${escapeHtml(m.senderName || m.sender_name || 'Thành viên')}${(m.senderRole || m.sender_role) === 'admin' ? ' 👑' : ''}</strong>
            <span>${timeStr}</span>
          </div>
          ${m.text || m.content ? `<div class="text-sm">${escapeHtml(m.text || m.content)}</div>` : ''}
          ${m.imageUrl ? `<img src="${m.imageUrl}" alt="Ảnh đính kèm">` : ''}
          ${transferHtml}
          ${isAdmin ? `
            <div class="flex justify-end gap-3 mt-1">
              ${activeChannel === 'general' && !(m.isPinned || m.is_pinned) ? `
                <button class="text-xs text-amber-400 btn-pin-msg" data-mid="${m.id}" style="background:none;border:none;cursor:pointer;">📌 Ghim</button>
              ` : ''}
              <button class="text-xs text-red-400 btn-del-msg" data-mid="${m.id}" style="background:none;border:none;cursor:pointer;">🗑️ Xóa</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    listEl.scrollTop = listEl.scrollHeight;

    // Gắn sự kiện nhận ca trực tiếp
    listEl.querySelectorAll('.btn-accept-tr').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await Storage.acceptShiftTransfer(btn.dataset.tid, user);
          showToast('🎉 Bạn đã nhận ca thành công! Lịch và lương đã tự động cập nhật.', 'success');
          const refreshed = await Storage.getChatMessages(activeChannel, currentRoomId, user);
          renderMessages(refreshed);
        } catch (err) {
          showToast(err.message || 'Không thể nhận ca!', 'error');
        }
      };
    });

    // Hủy nhượng ca
    listEl.querySelectorAll('.btn-cancel-tr').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await Storage.cancelShiftTransfer(btn.dataset.tid, user.id);
          showToast('Đã hủy yêu cầu nhượng ca.', 'info');
          const refreshed = await Storage.getChatMessages(activeChannel, currentRoomId, user);
          renderMessages(refreshed);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    // Ghim tin nhắn (chỉ Admin)
    listEl.querySelectorAll('.btn-pin-msg').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await Storage.togglePinMessage(btn.dataset.mid, true, user);
          showToast('Đã ghim thông báo lên đầu nhóm!', 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    // Xóa tin nhắn (chỉ Admin)
    listEl.querySelectorAll('.btn-del-msg').forEach((btn) => {
      btn.onclick = async () => {
        if (!window.confirm('Xóa tin nhắn này khỏi cuộc trò chuyện?')) return;
        try {
          await Storage.deleteChatMessage(btn.dataset.mid, user);
          showToast('Đã xóa tin nhắn.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }

  // Đăng ký lắng nghe tin nhắn realtime
  activeChatUnsub = await Storage.getChatMessages(activeChannel, currentRoomId, renderMessages, user);

  // Gửi tin nhắn chữ
  const form = container.querySelector('#chat-send-form');
  const textInput = container.querySelector('#chat-text-input');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = textInput.value.trim();
    if (!text || !currentRoomId) return;
    textInput.value = '';
    try {
      await Storage.sendChatMessage({
        channelType: activeChannel,
        roomId: currentRoomId,
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        type: 'text',
        text
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // Gửi ảnh (tự nén phía client)
  const imgInput = container.querySelector('#chat-image-input');
  imgInput.onchange = async () => {
    const file = imgInput.files && imgInput.files[0];
    if (!file || !currentRoomId) return;
    try {
      const compressedDataUrl = await compressImageToBase64(file, 640, 0.65);
      await Storage.sendChatMessage({
        channelType: activeChannel,
        roomId: currentRoomId,
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        type: 'image',
        text: '',
        imageUrl: compressedDataUrl
      });
      imgInput.value = '';
    } catch (err) {
      showToast('Không thể nén và gửi ảnh!', 'error');
    }
  };
}

function compressImageToBase64(file, maxWidth = 640, quality = 0.65) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
