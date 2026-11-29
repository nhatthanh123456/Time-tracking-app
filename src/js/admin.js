/**
 * Phân hệ Quản trị viên (Admin Dashboard)
 * - Tự động thích ứng đa thiết bị: Bảng rộng 25 nhân viên trên Máy tính, dạng thẻ rút gọn trên Điện thoại
 * - Tổng quan quân số hôm nay theo 4 ca & Tổng quỹ lương tức thời cả quán
 * - Xem/Sửa giờ làm nhân viên, thêm Thưởng/Phạt kèm lý do, Chốt bảng công tháng (Khóa sổ)
 * - Thêm nhân viên mới (kèm mã mời & QR) hoặc xóa nhân viên nghỉ việc
 * (Đã bỏ hoàn toàn chức năng xuất Excel theo yêu cầu)
 */

import { SHIFT_CONFIG, getAllShifts, formatCurrency, formatHours, parseVNDRate } from './config.js';
import { Storage } from './storage.js';
import { AppState } from './state.js';

function changeMonth(yearMonth, delta) {
  const [y, m] = yearMonth.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return dt.toISOString().substring(0, 7);
}

export async function renderAdminView(container, showToast) {
  const adminUser = AppState.currentUser;
  if (!adminUser || adminUser.role !== 'admin') return;

  const yearMonth = AppState.currentMonth;
  const [year, month] = yearMonth.split('-').map(Number);
  const todayStr = new Date().toISOString().substring(0, 10);

  const [staffList, pendingUsers, monthShifts, adjustments, lock] = await Promise.all([
    Storage.getActiveStaff(),
    Storage.getPendingUsers(),
    Storage.getShiftsByMonth(yearMonth),
    Storage.getAdjustments(yearMonth),
    Storage.getMonthLock(yearMonth)
  ]);

  const isLocked = Boolean(lock && (lock.isLocked || lock.locked));
  AppState.setMonthLocked(isLocked);

  // Thống kê quân số hôm nay theo 4 ca & chi tiết theo 4 ca cả tháng
  const todayCounts = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  const todayShiftsList = [];
  const todayPeople = new Set();
  const monthShiftStats = {
    morning: { count: 0, hours: 0, wage: 0 },
    afternoon: { count: 0, hours: 0, wage: 0 },
    evening: { count: 0, hours: 0, wage: 0 },
    night: { count: 0, hours: 0, wage: 0 }
  };

  for (const s of monthShifts) {
    const type = s.shiftType || s.shift_type || 'morning';
    const h = Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0)));
    const w = Number(s.wage || s.calculated_wage || 0);
    if (monthShiftStats[type]) {
      monthShiftStats[type].count += 1;
      monthShiftStats[type].hours += h;
      monthShiftStats[type].wage += w;
    }
    if (s.date === todayStr) {
      if (todayCounts[type] !== undefined) todayCounts[type] += 1;
      todayPeople.add(s.userId || s.user_id);
      todayShiftsList.push(s);
    }
  }

  // Tổng hợp dữ liệu từng nhân viên
  let grandTotalHours = 0;
  let grandTotalPayroll = 0;

  const rows = staffList.map((staff) => {
    const myShifts = monthShifts.filter((s) => (s.userId || s.user_id) === staff.id);
    const myAdjs = adjustments.filter((a) => (a.userId || a.user_id) === staff.id);

    const hoursByShift = { morning: 0, afternoon: 0, evening: 0, night: 0 };
    let totalHours = 0;
    let baseWage = 0;

    for (const s of myShifts) {
      const type = s.shiftType || s.shift_type || 'morning';
      const h = Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0)));
      if (hoursByShift[type] !== undefined) hoursByShift[type] += h;
      totalHours += h;
      baseWage += Number(s.wage || s.calculated_wage || 0);
    }

    let bonus = 0;
    let penalty = 0;
    for (const a of myAdjs) {
      if (a.type === 'bonus') bonus += Number(a.amount || 0);
      else if (a.type === 'penalty') penalty += Number(a.amount || 0);
    }

    const netSalary = baseWage + bonus - penalty;
    grandTotalHours += totalHours;
    grandTotalPayroll += netSalary;

    return {
      staff,
      shifts: myShifts,
      adjustments: myAdjs,
      hoursByShift,
      totalHours,
      baseWage,
      bonus,
      penalty,
      netSalary
    };
  });

  const pendingHtml = pendingUsers.length === 0 ? '' : `
      <!-- Thông báo xét duyệt nhân viên mới đăng ký -->
      <div class="card space-y-3" style="border-color: var(--color-amber-500); background: rgba(245, 158, 11, 0.1);">
        <div class="flex items-center justify-between gap-2">
          <div class="font-bold text-sm text-amber-400">🔔 Có ${pendingUsers.length} nhân viên mới đăng ký chờ xét duyệt</div>
        </div>
        <div class="space-y-2">
          ${pendingUsers.map((u) => {
            const timeTxt = u.created_at ? new Date(u.created_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';
            return `
              <div class="card p-3 space-y-2" style="background: var(--bg-slate-900);">
                <div class="flex items-center justify-between gap-2">
                  <div>
                    <div class="font-bold text-sm text-slate-100">👤 ${escapeHtml(u.name)}</div>
                    <div class="text-xs text-slate-400">
                      Ngày: ${formatCurrency(u.hourly_rate_day ?? 25000)}/h · Khuya: ${formatCurrency(u.hourly_rate_night ?? 0)}/h ${timeTxt ? `· ${timeTxt}` : ''}
                    </div>
                  </div>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <button class="btn btn-primary text-xs py-1 btn-approve-user" data-uid="${u.id}" data-name="${escapeHtml(u.name)}" style="min-height:38px;">✅ Duyệt vào quán</button>
                  <button class="btn btn-danger text-xs py-1 btn-reject-user" data-uid="${u.id}" data-name="${escapeHtml(u.name)}" style="min-height:38px;">❌ Từ chối</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
  `;

  // Render giao diện chính
  container.innerHTML = `
    <div class="space-y-4">
      ${pendingHtml}

      <!-- Thanh điều khiển tháng & Chốt sổ (cân đối gọn gàng trên cả iPhone & PC) -->
      <div class="card space-y-3">
        <div class="flex items-center justify-between gap-2">
          <button id="admin-prev-month" class="btn btn-secondary px-3" style="min-width:44px;">◀</button>
          <div class="flex flex-col items-center text-center min-w-0">
            <div class="text-base font-bold text-amber-400" style="white-space:nowrap;">Tháng ${month}/${year}</div>
            <div class="mt-1">
              ${isLocked ? `<span class="badge badge-amber">🔒 Đã chốt sổ</span>` : `<span class="badge badge-emerald">🟢 Đang mở</span>`}
            </div>
          </div>
          <button id="admin-next-month" class="btn btn-secondary px-3" style="min-width:44px;">▶</button>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button id="btn-pending-approvals" class="btn ${pendingUsers.length > 0 ? 'btn-primary' : 'btn-secondary'} text-xs px-2 w-full">
            🔔 Duyệt ĐK (${pendingUsers.length})
          </button>
          <button id="btn-add-staff" class="btn btn-secondary text-xs px-2 w-full">➕ Thêm NV / QR</button>
        </div>
        <button id="btn-toggle-lock" class="btn ${isLocked ? 'btn-secondary' : 'btn-primary'} text-xs px-2 w-full">
          ${isLocked ? '🔓 Mở khóa bảng công tháng' : '🔒 Chốt bảng công tháng'}
        </button>
      </div>

      <!-- Thẻ tổng quan Realtime (Quân số hôm nay + Quỹ lương toàn quán) -->
      <div class="kpi-grid">
        <div class="card">
          <div class="text-xs text-slate-400">Quân số hôm nay (${todayStr})</div>
          <div class="text-2xl font-bold text-slate-100 mt-1">${todayPeople.size}/${staffList.length}</div>
          <div class="text-xs text-slate-400 mt-1">
            ☀️${todayCounts.morning} · 🌤️${todayCounts.afternoon} · 🌆${todayCounts.evening} · 🌙${todayCounts.night}
          </div>
        </div>
        <div class="card">
          <div class="text-xs text-slate-400">Tổng nhân sự hoạt động</div>
          <div class="text-2xl font-bold text-amber-400 mt-1">${staffList.length} người</div>
          <div class="text-xs text-slate-400 mt-1">Đang hiển thị trên bảng lương</div>
        </div>
        <div class="card">
          <div class="text-xs text-slate-400">Tổng giờ làm cả quán</div>
          <div class="text-2xl font-bold text-slate-100 mt-1">${formatHours(grandTotalHours)}</div>
          <div class="text-xs text-slate-400 mt-1">${monthShifts.length} ca trong tháng ${month}/${year}</div>
        </div>
        <div class="card" style="border-color: rgba(16,185,129,0.5);">
          <div class="text-xs text-slate-400">Tổng quỹ lương phải trả</div>
          <div class="text-2xl font-bold text-emerald-400 mt-1">${formatCurrency(grandTotalPayroll)}</div>
          <div class="text-xs text-slate-400 mt-1">Tự động cập nhật tức thời</div>
        </div>
      </div>

      <!-- Bảng Thống kê Chi tiết Toàn Quán (Hôm nay & Theo 4 ca cả tháng) -->
      <div class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-base font-bold text-slate-100">📊 Thống kê chi tiết toàn quán</h3>
          <span class="badge badge-emerald">🔄 Tự động cập nhật</span>
        </div>

        <div class="text-xs font-semibold text-amber-400">1. Chi tiết nhân sự trực hôm nay (${todayStr.slice(8, 10)}/${todayStr.slice(5, 7)}/${todayStr.slice(0, 4)}):</div>
        <div class="stats-table-wrap">
          <table class="stats-table">
            <thead>
              <tr>
                <th>Nhân viên</th>
                <th>Ca trực</th>
                <th>Khung giờ</th>
                <th class="text-right">Tiền công</th>
              </tr>
            </thead>
            <tbody>
              ${todayShiftsList.length === 0
                ? `<tr><td colspan="4" class="text-center text-slate-400 py-3">Hôm nay chưa có nhân viên nào chấm công.</td></tr>`
                : todayShiftsList.map((s) => {
                    const cfg = SHIFT_CONFIG[s.shiftType || s.shift_type] || { icon: '🕒', name: 'Ca' };
                    const staffObj = staffList.find((u) => u.id === (s.userId || s.user_id));
                    const name = (staffObj && staffObj.name) || s.userName || s.user_name || 'Nhân viên';
                    return `
                      <tr>
                        <td class="font-bold text-slate-100">${escapeHtml(name)}</td>
                        <td class="text-slate-200">${cfg.icon} ${cfg.name}</td>
                        <td class="text-slate-300">${s.startTime || s.start_time} → ${s.endTime || s.end_time}</td>
                        <td class="text-right font-bold text-emerald-400">${formatCurrency(s.wage || s.calculated_wage || 0)}</td>
                      </tr>
                    `;
                  }).join('')}
            </tbody>
          </table>
        </div>

        <div class="text-xs font-semibold text-amber-400 pt-1">2. Tổng hợp 4 ca toàn quán tháng ${month}/${year}:</div>
        <div class="stats-table-wrap">
          <table class="stats-table">
            <thead>
              <tr>
                <th>Loại ca</th>
                <th>Số ca</th>
                <th>Tổng giờ</th>
                <th class="text-right">Chi phí lương</th>
              </tr>
            </thead>
            <tbody>
              ${getAllShifts().map((cfg) => {
                const st = monthShiftStats[cfg.id];
                return `
                  <tr>
                    <td class="font-semibold text-slate-100"><span class="shift-dot dot-${cfg.id}"></span> ${cfg.icon} ${cfg.name}</td>
                    <td class="text-slate-200">${st.count} ca</td>
                    <td class="font-semibold text-slate-100">${formatHours(st.hours)}</td>
                    <td class="text-right font-bold text-emerald-400">${formatCurrency(st.wage)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Thanh tìm kiếm nhân viên -->
      <div class="flex items-center gap-2">
        <input id="admin-search-staff" type="text" class="input" placeholder="🔍 Tìm tên hoặc chức vụ trong ${staffList.length} nhân viên...">
      </div>

      <!-- Bảng rộng toàn màn hình (Hiển thị trên Máy tính >= 768px) -->
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Nhân viên</th>
              <th>Chức vụ</th>
              <th>☀️ Sáng</th>
              <th>🌤️ Chiều</th>
              <th>🌆 Tối</th>
              <th>🌙 Khuya</th>
              <th>Tổng giờ</th>
              <th>Thưởng / Phạt</th>
              <th>Thực lĩnh</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody id="admin-table-body"></tbody>
        </table>
      </div>

      <!-- Danh sách thẻ rút gọn (Hiển thị trên Điện thoại < 768px) -->
      <div id="admin-cards-body" class="admin-cards-wrap"></div>
    </div>

    <!-- Vùng hiển thị modal Admin -->
    <div id="admin-modal-root"></div>
  `;

  function renderStaffRows(keyword = '') {
    const q = keyword.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (!q) return true;
      return (
        (r.staff.name || '').toLowerCase().includes(q) ||
        (r.staff.position || '').toLowerCase().includes(q)
      );
    });

    // 1. Render bảng cho Máy tính
    const tbody = container.querySelector('#admin-table-body');
    tbody.innerHTML = filtered.map((r, idx) => `
      <tr>
        <td class="text-slate-400">${idx + 1}</td>
        <td class="font-bold text-slate-100">${escapeHtml(r.staff.name)}</td>
        <td class="text-slate-400">${escapeHtml(r.staff.position || 'Nhân viên')}</td>
        <td>${formatHours(r.hoursByShift.morning)}</td>
        <td>${formatHours(r.hoursByShift.afternoon)}</td>
        <td>${formatHours(r.hoursByShift.evening)}</td>
        <td class="text-purple-400 font-semibold" style="color:#c4b5fd;">${formatHours(r.hoursByShift.night)}</td>
        <td class="font-semibold">${formatHours(r.totalHours)}</td>
        <td>
          ${r.bonus > 0 ? `<span class="text-emerald-400">+${formatCurrency(r.bonus)}</span>` : ''}
          ${r.penalty > 0 ? `<span class="text-red-400"> -${formatCurrency(r.penalty)}</span>` : ''}
          ${r.bonus === 0 && r.penalty === 0 ? `<span class="text-slate-500">—</span>` : ''}
        </td>
        <td class="font-bold text-emerald-400">${formatCurrency(r.netSalary)}</td>
        <td>
          <div class="flex items-center gap-1">
            <button class="btn btn-secondary text-xs py-1 px-2 btn-inspect-staff" data-uid="${r.staff.id}">📅 Ca</button>
            <button class="btn btn-secondary text-xs py-1 px-2 btn-adj-staff" data-uid="${r.staff.id}" ${isLocked ? 'disabled' : ''}>💰 Thưởng/Phạt</button>
            <button class="btn btn-danger text-xs py-1 px-2 btn-del-staff" data-uid="${r.staff.id}" data-name="${escapeHtml(r.staff.name)}">🗑️</button>
          </div>
        </td>
      </tr>
    `).join('');

    // 2. Render thẻ rút gọn cho Điện thoại
    const cardsEl = container.querySelector('#admin-cards-body');
    cardsEl.innerHTML = filtered.map((r) => `
      <div class="card space-y-2">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="font-bold text-slate-100">${escapeHtml(r.staff.name)}</div>
            <div class="text-xs text-slate-400">${escapeHtml(r.staff.position || 'Nhân viên')} · ${formatHours(r.totalHours)} (${r.shifts.length} ca)</div>
          </div>
          <div class="text-right">
            <div class="font-bold text-emerald-400">${formatCurrency(r.netSalary)}</div>
            <div class="text-xs text-slate-400">
              ${r.bonus > 0 ? `+${formatCurrency(r.bonus)} ` : ''}${r.penalty > 0 ? `-${formatCurrency(r.penalty)}` : ''}
            </div>
          </div>
        </div>
        <div class="flex flex-wrap gap-2 text-xs text-slate-300">
          <span>☀️ ${formatHours(r.hoursByShift.morning)}</span>
          <span>🌤️ ${formatHours(r.hoursByShift.afternoon)}</span>
          <span>🌆 ${formatHours(r.hoursByShift.evening)}</span>
          <span>🌙 ${formatHours(r.hoursByShift.night)}</span>
        </div>
        <div class="flex gap-2 pt-1">
          <button class="btn btn-secondary text-xs flex-1 py-1 btn-inspect-staff" data-uid="${r.staff.id}">📅 Xem/Sửa ca</button>
          <button class="btn btn-secondary text-xs flex-1 py-1 btn-adj-staff" data-uid="${r.staff.id}" ${isLocked ? 'disabled' : ''}>💰 Thưởng/Phạt</button>
          <button class="btn btn-danger text-xs px-3 py-1 btn-del-staff" data-uid="${r.staff.id}" data-name="${escapeHtml(r.staff.name)}">🗑️</button>
        </div>
      </div>
    `).join('');

    // Gắn sự kiện cho các nút thao tác (cả bảng PC và thẻ Mobile)
    const modalRoot = container.querySelector('#admin-modal-root');

    container.querySelectorAll('.btn-inspect-staff').forEach((btn) => {
      btn.onclick = () => {
        const row = rows.find((x) => x.staff.id === btn.dataset.uid);
        if (row) {
          openStaffDetailModal(modalRoot, row, yearMonth, isLocked, showToast, () => renderAdminView(container, showToast));
        }
      };
    });

    container.querySelectorAll('.btn-adj-staff').forEach((btn) => {
      btn.onclick = () => {
        const row = rows.find((x) => x.staff.id === btn.dataset.uid);
        if (row) {
          openAdjustmentModal(modalRoot, row.staff, yearMonth, adminUser, showToast, () => renderAdminView(container, showToast));
        }
      };
    });

    container.querySelectorAll('.btn-del-staff').forEach((btn) => {
      btn.onclick = async () => {
        const ok = window.confirm(`Xóa nhân viên "${btn.dataset.name}" khỏi danh sách quán?`);
        if (!ok) return;
        try {
          await Storage.deleteUser(btn.dataset.uid);
          showToast(`Đã xóa nhân viên ${btn.dataset.name}!`, 'info');
          renderAdminView(container, showToast);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }

  renderStaffRows('');

  // Sự kiện tìm kiếm
  container.querySelector('#admin-search-staff').oninput = (e) => {
    renderStaffRows(e.target.value);
  };

  // Chuyển tháng
  container.querySelector('#admin-prev-month').onclick = () => {
    AppState.setCurrentMonth(changeMonth(yearMonth, -1));
  };
  container.querySelector('#admin-next-month').onclick = () => {
    AppState.setCurrentMonth(changeMonth(yearMonth, 1));
  };

  // Chốt công tháng / Mở khóa tháng
  container.querySelector('#btn-toggle-lock').onclick = async () => {
    const nextLocked = !isLocked;
    const msg = nextLocked
      ? `Chốt bảng công tháng ${month}/${year}?\nSau khi chốt, nhân viên sẽ KHÔNG thể tự sửa hay thêm ca vào tháng này nữa.`
      : `Mở khóa bảng công tháng ${month}/${year} để cho phép chỉnh sửa lại?`;
    if (!window.confirm(msg)) return;
    try {
      await Storage.setMonthLock(yearMonth, {
        isLocked: nextLocked,
        lockedBy: adminUser.id,
        total_shifts: monthShifts.length,
        total_hours: grandTotalHours,
        total_payroll: grandTotalPayroll
      });
      showToast(nextLocked ? `Đã chốt sổ tháng ${month}/${year}!` : `Đã mở khóa tháng ${month}/${year}!`, 'success');
      renderAdminView(container, showToast);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // Xét duyệt / Từ chối nhân viên mới đăng ký
  container.querySelectorAll('.btn-approve-user').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await Storage.updateUser(btn.dataset.uid, {
          status: 'active',
          isActive: true,
          is_active: true
        });
        showToast(`✅ Đã duyệt nhân viên "${btn.dataset.name}" vào quán!`, 'success');
        renderAdminView(container, showToast);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  container.querySelectorAll('.btn-reject-user').forEach((btn) => {
    btn.onclick = async () => {
      if (!window.confirm(`Từ chối và xóa yêu cầu đăng ký của "${btn.dataset.name}"?`)) return;
      try {
        await Storage.deleteUser(btn.dataset.uid);
        showToast(`Đã từ chối yêu cầu của "${btn.dataset.name}".`, 'info');
        renderAdminView(container, showToast);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  // Mở bảng danh sách chờ xét duyệt đăng ký
  const pendingBtn = container.querySelector('#btn-pending-approvals');
  if (pendingBtn) {
    pendingBtn.onclick = () => {
      openPendingApprovalsModal(container.querySelector('#admin-modal-root'), pendingUsers, showToast, () => renderAdminView(container, showToast));
    };
  }

  // Thêm nhân viên mới + Mã mời / QR
  container.querySelector('#btn-add-staff').onclick = () => {
    openAddStaffModal(container.querySelector('#admin-modal-root'), showToast, () => renderAdminView(container, showToast));
  };
}

/**
 * Modal xem và chỉnh sửa lịch sử ca làm của 1 nhân viên
 */
function openStaffDetailModal(modalRoot, row, yearMonth, isLocked, showToast, onSaved) {
  const { staff, shifts, adjustments } = row;
  const sortedShifts = [...shifts].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="detail-backdrop">
      <div class="modal-panel space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-lg font-bold text-amber-400">👤 ${escapeHtml(staff.name)}</h3>
            <p class="text-xs text-slate-400">${escapeHtml(staff.position || 'Nhân viên')} · Lương ngày ${formatCurrency(staff.hourly_rate_day)}/h · Khuya ${formatCurrency(staff.hourly_rate_night)}/h</p>
          </div>
          <button id="btn-close-detail" class="btn btn-secondary px-3 py-1">✕</button>
        </div>

        <div class="space-y-2">
          <div class="text-xs font-semibold text-slate-400">Danh sách ca làm trong tháng ${yearMonth} (${sortedShifts.length} ca):</div>
          ${sortedShifts.length === 0 ? `<p class="text-xs text-slate-500">Chưa có ca làm nào.</p>` : sortedShifts.map((s) => {
            const cfg = SHIFT_CONFIG[s.shiftType || s.shift_type] || { name: 'Ca làm', icon: '🕒' };
            return `
              <div class="card p-3 space-y-2" style="background: var(--bg-slate-900);">
                <div class="flex items-center justify-between text-sm">
                  <div class="font-bold text-slate-100">${s.date} · ${cfg.icon} ${cfg.name}</div>
                  <div class="font-bold text-emerald-400">${formatCurrency(s.wage || s.calculated_wage)}</div>
                </div>
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <input type="time" class="input edit-s-start" data-sid="${s.id}" value="${s.startTime || s.start_time}" style="width:115px;min-height:36px;padding:0.25rem 0.5rem;" ${isLocked ? 'disabled' : ''}>
                  <span>→</span>
                  <input type="time" class="input edit-s-end" data-sid="${s.id}" value="${s.endTime || s.end_time}" style="width:115px;min-height:36px;padding:0.25rem 0.5rem;" ${isLocked ? 'disabled' : ''}>
                  ${!isLocked ? `
                    <button class="btn btn-primary text-xs py-1 px-2 btn-save-edit-shift" data-sid="${s.id}" style="min-height:36px;">Lưu</button>
                    <button class="btn btn-danger text-xs py-1 px-2 btn-del-edit-shift" data-sid="${s.id}" style="min-height:36px;">Xóa</button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>

        ${adjustments.length > 0 ? `
          <div class="space-y-1 pt-2 border-t border-slate-700">
            <div class="text-xs font-semibold text-slate-400">Thưởng / Phạt tháng này:</div>
            ${adjustments.map((a) => `
              <div class="flex justify-between text-xs py-1">
                <span>${a.type === 'bonus' ? '🟢' : '🔴'} ${escapeHtml(a.reason)}</span>
                <strong class="${a.type === 'bonus' ? 'text-emerald-400' : 'text-red-400'}">${a.type === 'bonus' ? '+' : '-'}${formatCurrency(a.amount)}</strong>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    </div>
  `;

  modalRoot.querySelector('#btn-close-detail').onclick = () => { modalRoot.innerHTML = ''; };
  modalRoot.querySelector('#detail-backdrop').onclick = (e) => {
    if (e.target.id === 'detail-backdrop') modalRoot.innerHTML = '';
  };

  modalRoot.querySelectorAll('.btn-save-edit-shift').forEach((btn) => {
    btn.onclick = async () => {
      const sid = btn.dataset.sid;
      const original = sortedShifts.find((x) => x.id === sid);
      const newStart = modalRoot.querySelector(`.edit-s-start[data-sid="${sid}"]`).value;
      const newEnd = modalRoot.querySelector(`.edit-s-end[data-sid="${sid}"]`).value;
      try {
        await Storage.saveShift({
          ...original,
          startTime: newStart,
          endTime: newEnd,
          wage: undefined,
          calculated_wage: undefined,
          dayMinutes: undefined
        });
        showToast('Đã cập nhật giờ làm cho nhân viên!', 'success');
        modalRoot.innerHTML = '';
        onSaved();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  modalRoot.querySelectorAll('.btn-del-edit-shift').forEach((btn) => {
    btn.onclick = async () => {
      if (!window.confirm('Xóa ca làm này của nhân viên?')) return;
      try {
        await Storage.deleteShift(btn.dataset.sid);
        showToast('Đã xóa ca làm!', 'info');
        modalRoot.innerHTML = '';
        onSaved();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

/**
 * Modal thêm Thưởng / Tip hoặc Phạt kèm lý do bắt buộc
 */
function openAdjustmentModal(modalRoot, staff, yearMonth, adminUser, showToast, onSaved) {
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="adj-backdrop">
      <div class="modal-panel space-y-4">
        <h3 class="text-lg font-bold text-amber-400">💰 Thưởng / Phạt — ${escapeHtml(staff.name)}</h3>
        <div>
          <label class="text-xs text-slate-400 block mb-1">Loại điều chỉnh</label>
          <select id="adj-type" class="input">
            <option value="bonus">🟢 Cộng tiền Thưởng / Tip</option>
            <option value="penalty">🔴 Trừ tiền Phạt / Khấu trừ</option>
          </select>
        </div>
        <div>
          <label class="text-xs text-slate-400 block mb-1">Số tiền (VNĐ)</label>
          <input id="adj-amount" type="number" step="5000" min="1000" class="input" placeholder="VD: 50000">
        </div>
        <div>
          <label class="text-xs text-slate-400 block mb-1">Lý do rõ ràng (bắt buộc)</label>
          <input id="adj-reason" type="text" class="input" placeholder="VD: Thưởng chuyên cần / Đi trễ 30 phút">
        </div>
        <div class="flex gap-2">
          <button id="btn-cancel-adj" class="btn btn-secondary flex-1">Hủy</button>
          <button id="btn-save-adj" class="btn btn-primary flex-1">💾 Xác nhận</button>
        </div>
      </div>
    </div>
  `;

  modalRoot.querySelector('#btn-cancel-adj').onclick = () => { modalRoot.innerHTML = ''; };
  modalRoot.querySelector('#btn-save-adj').onclick = async () => {
    const type = modalRoot.querySelector('#adj-type').value;
    const amount = Number(modalRoot.querySelector('#adj-amount').value);
    const reason = modalRoot.querySelector('#adj-reason').value.trim();

    if (!amount || amount <= 0) {
      showToast('Vui lòng nhập số tiền lớn hơn 0!', 'error');
      return;
    }
    if (!reason) {
      showToast('Vui lòng nhập lý do thưởng/phạt rõ ràng!', 'error');
      return;
    }

    try {
      await Storage.addAdjustment({
        userId: staff.id,
        userName: staff.name,
        yearMonth,
        date: `${yearMonth}-01`,
        type,
        amount,
        reason,
        createdBy: adminUser.id
      });
      modalRoot.innerHTML = '';
      showToast(`Đã lưu khoản ${type === 'bonus' ? 'thưởng' : 'phạt'} cho ${staff.name}!`, 'success');
      onSaved();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
}

/**
 * Modal Thêm nhân viên mới + Sinh mã mời & QR nội bộ
 */
function openAddStaffModal(modalRoot, showToast, onSaved) {
  const inviteCode = 'CF-' + Math.random().toString(36).substring(2, 7).toUpperCase();
  const appUrl = typeof window !== 'undefined' ? window.location.origin : 'https://chamcong-quancf.web.app';

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="add-staff-backdrop">
      <div class="modal-panel space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-bold text-amber-400">➕ Thêm Nhân viên mới</h3>
          <button id="btn-close-add" class="btn btn-secondary px-3 py-1">✕</button>
        </div>

        <div class="card text-center space-y-2" style="background: var(--bg-slate-900);">
          <div class="text-xs text-slate-400">Mã mời tham gia quán (Gửi cho nhân viên mới)</div>
          <div class="text-xl font-bold text-amber-400" style="letter-spacing:0.15em;">${inviteCode}</div>
          <div class="flex justify-center">${generateSimpleQrSvg(appUrl + '?invite=' + inviteCode)}</div>
          <div class="text-xs text-slate-400">Link cài app: ${escapeHtml(appUrl)}</div>
        </div>

        <div class="space-y-2">
          <div>
            <label class="text-xs text-slate-400 block mb-1">Họ và tên nhân viên *</label>
            <input id="new-staff-name" type="text" class="input" placeholder="VD: Phạm Minh Anh">
          </div>
          <div class="time-inputs-row">
            <div>
              <label class="text-xs text-slate-400 block mb-1">Chức vụ</label>
              <input id="new-staff-pos" type="text" class="input" value="Phục vụ / Part-time">
            </div>
            <div>
              <label class="text-xs text-slate-400 block mb-1">Mã PIN 4 số</label>
              <input id="new-staff-pin" type="text" maxlength="4" class="input" value="1234">
            </div>
          </div>
          <div class="time-inputs-row">
            <div>
              <label class="text-xs text-slate-400 block mb-1">Lương ngày (đ/h)</label>
              <input id="new-staff-day" type="number" step="any" inputmode="decimal" min="0" class="input" value="25000">
            </div>
            <div>
              <label class="text-xs text-slate-400 block mb-1">Lương khuya (đ/h)</label>
              <input id="new-staff-night" type="number" step="any" inputmode="decimal" min="0" class="input" value="0">
            </div>
          </div>
        </div>

        <button id="btn-create-staff" class="btn btn-primary w-full">✅ Tạo tài khoản nhân viên</button>
      </div>
    </div>
  `;

  modalRoot.querySelector('#btn-close-add').onclick = () => { modalRoot.innerHTML = ''; };
  modalRoot.querySelector('#btn-create-staff').onclick = async () => {
    const name = modalRoot.querySelector('#new-staff-name').value.trim();
    const position = modalRoot.querySelector('#new-staff-pos').value.trim() || 'Nhân viên';
    const pin = modalRoot.querySelector('#new-staff-pin').value.trim();
    const rateDay = parseVNDRate(modalRoot.querySelector('#new-staff-day').value) || 25000;
    const rateNight = parseVNDRate(modalRoot.querySelector('#new-staff-night').value);

    if (!name) {
      showToast('Vui lòng nhập họ tên nhân viên!', 'error');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      showToast('Mã PIN phải gồm đúng 4 chữ số!', 'error');
      return;
    }

    try {
      await Storage.createUser({
        name,
        position,
        role: 'staff',
        pin,
        hourly_rate_day: rateDay,
        hourly_rate_night: rateNight
      });
      modalRoot.innerHTML = '';
      showToast(`Đã thêm nhân viên "${name}" thành công!`, 'success');
      onSaved();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
}

/**
 * Modal quản lý xét duyệt toàn bộ nhân viên mới đăng ký
 */
function openPendingApprovalsModal(modalRoot, pendingUsers, showToast, onSaved) {
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="pending-modal-backdrop">
      <div class="modal-panel space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-lg font-bold text-amber-400">🔔 Xét duyệt đăng ký (${pendingUsers.length})</h3>
          <button id="btn-close-pending" class="btn btn-secondary px-3 py-1">✕</button>
        </div>

        ${pendingUsers.length === 0 ? `
          <div class="card text-center text-sm text-slate-400 py-6" style="background: var(--bg-slate-900);">
            Hiện chưa có nhân viên mới nào đang chờ xét duyệt.
          </div>
        ` : `
          <div class="space-y-2">
            ${pendingUsers.map((u) => {
              const timeTxt = u.created_at ? new Date(u.created_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';
              return `
                <div class="card p-3 space-y-2" style="background: var(--bg-slate-900);">
                  <div class="font-bold text-sm text-slate-100">👤 ${escapeHtml(u.name)}</div>
                  <div class="text-xs text-slate-400">
                    Ngày: ${formatCurrency(u.hourly_rate_day ?? 25000)}/h · Khuya: ${formatCurrency(u.hourly_rate_night ?? 0)}/h ${timeTxt ? `· ${timeTxt}` : ''}
                  </div>
                  <div class="grid grid-cols-2 gap-2">
                    <button class="btn btn-primary text-xs py-1 modal-approve-btn" data-uid="${u.id}" data-name="${escapeHtml(u.name)}" style="min-height:38px;">✅ Duyệt</button>
                    <button class="btn btn-danger text-xs py-1 modal-reject-btn" data-uid="${u.id}" data-name="${escapeHtml(u.name)}" style="min-height:38px;">❌ Từ chối</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          ${pendingUsers.length > 1 ? `
            <button id="btn-approve-all" class="btn btn-primary w-full">✅ Duyệt tất cả (${pendingUsers.length} người)</button>
          ` : ''}
        `}
      </div>
    </div>
  `;

  modalRoot.querySelector('#btn-close-pending').onclick = () => { modalRoot.innerHTML = ''; };
  modalRoot.querySelector('#pending-modal-backdrop').onclick = (e) => {
    if (e.target.id === 'pending-modal-backdrop') modalRoot.innerHTML = '';
  };

  modalRoot.querySelectorAll('.modal-approve-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await Storage.updateUser(btn.dataset.uid, { status: 'active', isActive: true, is_active: true });
        showToast(`✅ Đã duyệt "${btn.dataset.name}" vào quán!`, 'success');
        modalRoot.innerHTML = '';
        onSaved();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  modalRoot.querySelectorAll('.modal-reject-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (!window.confirm(`Từ chối yêu cầu đăng ký của "${btn.dataset.name}"?`)) return;
      try {
        await Storage.deleteUser(btn.dataset.uid);
        showToast(`Đã từ chối "${btn.dataset.name}".`, 'info');
        modalRoot.innerHTML = '';
        onSaved();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });

  const approveAllBtn = modalRoot.querySelector('#btn-approve-all');
  if (approveAllBtn) {
    approveAllBtn.onclick = async () => {
      try {
        for (const u of pendingUsers) {
          await Storage.updateUser(u.id, { status: 'active', isActive: true, is_active: true });
        }
        showToast(`✅ Đã duyệt toàn bộ ${pendingUsers.length} nhân viên mới!`, 'success');
        modalRoot.innerHTML = '';
        onSaved();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }
}

/**
 * Tạo hình QR SVG đơn giản không cần thư viện ngoài (đại diện mã mời)
 */
function generateSimpleQrSvg(seedText) {
  const size = 9;
  let hash = 0;
  for (let i = 0; i < seedText.length; i++) {
    hash = ((hash << 5) - hash + seedText.charCodeAt(i)) | 0;
  }
  let rects = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const isCorner = (r < 3 && c < 3) || (r < 3 && c >= size - 3) || (r >= size - 3 && c < 3);
      const bit = ((hash >>> ((r * size + c) % 24)) & 1) === 1;
      if (isCorner || bit) {
        rects += `<rect x="${c * 10 + 10}" y="${r * 10 + 10}" width="9" height="9" fill="#0f172a"/>`;
      }
    }
  }
  return `<svg width="110" height="110" viewBox="0 0 110 110" style="background:#ffffff;border-radius:8px;">${rects}</svg>`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
