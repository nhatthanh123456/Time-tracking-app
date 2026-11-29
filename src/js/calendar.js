/**
 * Phân hệ Nhân viên (Staff PWA)
 * - Lịch tháng 4 chấm màu (Vàng: Sáng, Xanh lá: Chiều, Cam: Tối, Tím: Khuya)
 * - Chấm công 1 chạm 4 ca + tinh chỉnh giờ vào/ra linh hoạt
 * - Tự cài đơn giá lương ngày & ca khuya
 * - Sao chép lịch tuần & Tự chủ nhượng ca qua nhóm chat
 * - Thanh tổng kết tháng ghim cố định
 */

import { SHIFT_CONFIG, getAllShifts, formatCurrency, formatHours, parseVNDRate } from './config.js';
import { calculateShiftWage, copyWeeklySchedule, addDays } from './shifts.js';
import { Storage } from './storage.js';
import { AppState } from './state.js';

function formatShortMoney(amount) {
  if (!amount) return '';
  if (amount >= 1000000) return (amount / 1000000).toFixed(1).replace(/\.0$/, '') + 'tr';
  if (amount >= 1000) return Math.round(amount / 1000) + 'k';
  return amount + 'đ';
}

function getMondayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0 = CN, 1 = T2 ...
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().substring(0, 10);
}

function changeMonth(yearMonth, delta) {
  const [y, m] = yearMonth.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return dt.toISOString().substring(0, 7);
}

export async function renderStaffView(container, showToast) {
  const user = AppState.currentUser;
  if (!user) return;

  const yearMonth = AppState.currentMonth;
  const [year, month] = yearMonth.split('-').map(Number);
  const todayStr = new Date().toISOString().substring(0, 10);

  // Tải dữ liệu tháng hiện tại của nhân viên
  const [shifts, adjustments, lock] = await Promise.all([
    Storage.getShiftsByMonth(yearMonth, user.id),
    Storage.getAdjustments(yearMonth, user.id),
    Storage.getMonthLock(yearMonth)
  ]);

  const isLocked = Boolean(lock && (lock.isLocked || lock.locked));
  AppState.setMonthLocked(isLocked);

  // Gom ca theo từng ngày (YYYY-MM-DD -> danh sách ca)
  const shiftsByDate = {};
  let totalShifts = 0;
  let totalHours = 0;
  let baseSalary = 0;

  for (const s of shifts) {
    // Tự động chữa lành nếu đơn giá bị lưu nhầm dạng số thập phân do dấu chấm hàng nghìn (< 1000)
    const rawRateDay = s.rateDay ?? s.rate_day;
    const rawRateNight = s.rateNight ?? s.rate_night;
    if ((rawRateDay < 1000 && rawRateDay > 0) || (rawRateNight < 1000 && rawRateNight > 0)) {
      const fixedRateDay = parseVNDRate(rawRateDay) || parseVNDRate(user.hourly_rate_day) || 25000;
      const fixedRateNight = parseVNDRate(rawRateNight) || parseVNDRate(user.hourly_rate_night) || 0;
      const dH = Number(s.totalDayHours ?? s.day_hours ?? 0);
      const nH = Number(s.totalNightHours ?? s.night_hours ?? 0);
      const newW = Math.round(dH * fixedRateDay + nH * fixedRateNight);
      s.wage = newW;
      s.calculated_wage = newW;
      s.rateDay = fixedRateDay;
      s.rate_day = fixedRateDay;
      s.rateNight = fixedRateNight;
      s.rate_night = fixedRateNight;
    }

    if (!shiftsByDate[s.date]) shiftsByDate[s.date] = [];
    shiftsByDate[s.date].push(s);
    totalShifts += 1;
    const h = Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0)));
    totalHours += h;
    baseSalary += Number(s.wage ?? s.calculated_wage ?? 0);
  }

  // Tính thưởng và phạt
  let totalBonus = 0;
  let totalPenalty = 0;
  for (const adj of adjustments) {
    if (adj.type === 'bonus') totalBonus += Number(adj.amount || 0);
    else if (adj.type === 'penalty') totalPenalty += Number(adj.amount || 0);
  }
  const finalSalary = baseSalary + totalBonus - totalPenalty;

  // Sinh ma trận lịch tháng (Thứ 2 -> Chủ nhật)
  const firstDayOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const startOffset = (firstDayOfMonth.getUTCDay() + 6) % 7; // T2 = 0 ... CN = 6

  let cellsHtml = '';
  for (let i = 0; i < startOffset; i++) {
    cellsHtml += `<div class="calendar-cell empty"></div>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${yearMonth}-${String(day).padStart(2, '0')}`;
    const dayShifts = shiftsByDate[dateStr] || [];
    const dayHours = dayShifts.reduce((sum, s) => sum + Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0))), 0);
    const dayWage = dayShifts.reduce((sum, s) => sum + Number(s.wage || s.calculated_wage || 0), 0);

    const dotsHtml = dayShifts
      .map((s) => `<span class="shift-dot dot-${s.shiftType || s.shift_type || 'morning'}"></span>`)
      .join('');

    const classes = ['calendar-cell'];
    if (dateStr === todayStr) classes.push('today');
    if (dateStr === AppState.activeDate) classes.push('selected');
    if (dayShifts.length > 0) classes.push('has-shifts');

    cellsHtml += `
      <button type="button" class="${classes.join(' ')}" data-date="${dateStr}">
        <span class="cell-day-num">${day}</span>
        <div class="cell-dots">${dotsHtml}</div>
        <div class="cell-summary">
          ${dayHours > 0 ? `<div>${formatHours(dayHours)}</div><div class="cell-wage">${formatShortMoney(dayWage)}</div>` : ''}
        </div>
      </button>
    `;
  }

  // Thống kê chi tiết trong ngày đang chọn (mặc định là Hôm nay nếu thuộc tháng này, hoặc ngày đang chọn)
  const activeDayStr = (AppState.activeDate && AppState.activeDate.startsWith(yearMonth))
    ? AppState.activeDate
    : (todayStr.startsWith(yearMonth) ? todayStr : `${yearMonth}-01`);
  const activeDayShifts = shiftsByDate[activeDayStr] || [];
  const activeDayHours = activeDayShifts.reduce((sum, s) => sum + Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0))), 0);
  const activeDayWage = activeDayShifts.reduce((sum, s) => sum + Number(s.wage || s.calculated_wage || 0), 0);

  const dayStatsRowsHtml = activeDayShifts.length === 0
    ? `<tr><td colspan="4" class="text-center text-slate-400 py-3">Ngày ${activeDayStr} chưa có ca làm nào.</td></tr>`
    : activeDayShifts.map((s) => {
        const cfg = SHIFT_CONFIG[s.shiftType || s.shift_type] || { icon: '🕒', name: 'Ca làm' };
        const st = s.startTime || s.start_time || '';
        const et = s.endTime || s.end_time || '';
        const h = Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0)));
        const w = Number(s.wage || s.calculated_wage || 0);
        return `
          <tr>
            <td class="font-semibold text-slate-100">${cfg.icon} ${cfg.name}</td>
            <td class="text-slate-300">${st} → ${et}</td>
            <td class="font-semibold text-slate-100">${formatHours(h)}</td>
            <td class="text-right font-bold text-emerald-400">${formatCurrency(w)}</td>
          </tr>
        `;
      }).join('');

  // Thống kê tổng hợp cả tháng theo 4 loại ca
  const monthByShiftType = {
    morning: { count: 0, hours: 0, wage: 0 },
    afternoon: { count: 0, hours: 0, wage: 0 },
    evening: { count: 0, hours: 0, wage: 0 },
    night: { count: 0, hours: 0, wage: 0 }
  };
  let totalDayHoursMonth = 0;
  let totalNightHoursMonth = 0;

  for (const s of shifts) {
    const t = s.shiftType || s.shift_type || 'morning';
    const dH = Number(s.totalDayHours ?? s.day_hours ?? 0);
    const nH = Number(s.totalNightHours ?? s.night_hours ?? 0);
    const h = Number(s.total_hours || (dH + nH));
    const w = Number(s.wage || s.calculated_wage || 0);
    totalDayHoursMonth += dH;
    totalNightHoursMonth += nH;
    if (monthByShiftType[t]) {
      monthByShiftType[t].count += 1;
      monthByShiftType[t].hours += h;
      monthByShiftType[t].wage += w;
    }
  }

  const workingDaysList = Object.keys(shiftsByDate).sort();
  const workingDaysCount = workingDaysList.length;

  const monthTypeRowsHtml = getAllShifts().map((cfg) => {
    const stat = monthByShiftType[cfg.id];
    return `
      <tr>
        <td class="font-semibold text-slate-100"><span class="shift-dot dot-${cfg.id}"></span> ${cfg.icon} ${cfg.name}</td>
        <td class="text-slate-200">${stat.count} ca</td>
        <td class="font-semibold text-slate-100">${formatHours(stat.hours)}</td>
        <td class="text-right font-bold text-emerald-400">${formatCurrency(stat.wage)}</td>
      </tr>
    `;
  }).join('');

  const monthDailyRowsHtml = workingDaysList.length === 0
    ? `<tr><td colspan="4" class="text-center text-slate-400 py-3">Chưa có ngày làm việc nào trong tháng ${month}/${year}.</td></tr>`
    : workingDaysList.map((dStr) => {
        const dShifts = shiftsByDate[dStr];
        const dHours = dShifts.reduce((sum, s) => sum + Number(s.total_hours || ((s.totalDayHours || 0) + (s.totalNightHours || 0))), 0);
        const dWage = dShifts.reduce((sum, s) => sum + Number(s.wage || s.calculated_wage || 0), 0);
        const labels = dShifts.map((s) => {
          const cfg = SHIFT_CONFIG[s.shiftType || s.shift_type] || { icon: '🕒', name: 'Ca' };
          return `${cfg.icon}${cfg.name.replace('Ca ', '')} (${s.startTime || s.start_time}-${s.endTime || s.end_time})`;
        }).join(', ');
        return `
          <tr class="clickable-row js-stat-day-row" data-date="${dStr}">
            <td class="font-bold text-amber-400">${dStr.slice(8, 10)}/${dStr.slice(5, 7)}</td>
            <td class="text-slate-200">${labels}</td>
            <td class="font-semibold text-slate-100">${formatHours(dHours)}</td>
            <td class="text-right font-bold text-emerald-400">${formatCurrency(dWage)}</td>
          </tr>
        `;
      }).join('');

  // Danh sách thưởng / phạt chi tiết
  const adjHtml = adjustments.length === 0
    ? `<p class="text-xs text-slate-400">Chưa có khoản thưởng hoặc phạt nào trong tháng này.</p>`
    : adjustments.map((a) => `
        <div class="flex items-center justify-between py-2 border-b border-slate-700 text-sm">
          <div>
            <span class="badge ${a.type === 'bonus' ? 'badge-emerald' : 'badge-red'}">
              ${a.type === 'bonus' ? '+ Thưởng' : '- Phạt'}
            </span>
            <span class="text-slate-200 ml-1">${escapeHtml(a.reason)}</span>
            <div class="text-xs text-slate-400">${a.date || ''}</div>
          </div>
          <div class="font-bold ${a.type === 'bonus' ? 'text-emerald-400' : 'text-red-400'}">
            ${a.type === 'bonus' ? '+' : '-'}${formatCurrency(a.amount)}
          </div>
        </div>
      `).join('');

  container.innerHTML = `
    <div class="max-w-4xl mx-auto space-y-4">
      <!-- Thanh điều hướng tháng & nút nhanh (cân đối trên iPhone) -->
      <div class="card space-y-3">
        <div class="flex items-center justify-between gap-2">
          <button id="btn-prev-month" class="btn btn-secondary px-3" style="min-width:44px;">◀</button>
          <div class="text-base font-bold text-amber-400" style="white-space:nowrap;">Tháng ${month}/${year}</div>
          <button id="btn-next-month" class="btn btn-secondary px-3" style="min-width:44px;">▶</button>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button id="btn-copy-week" class="btn btn-secondary text-xs px-2 w-full" ${isLocked ? 'disabled' : ''}>📋 Sao chép tuần</button>
          <button id="btn-rate-settings" class="btn btn-primary text-xs px-2 w-full">⚙️ Mức lương</button>
        </div>
      </div>

      ${isLocked ? `
        <div class="card border-amber-500 flex items-center justify-between gap-2" style="background: rgba(245,158,11,0.12);">
          <div class="text-sm font-semibold text-amber-400">🔒 Bảng công tháng ${month}/${year} đã được Chủ quán chốt sổ — Chờ nhận lương.</div>
        </div>
      ` : ''}

      <!-- Chú thích 4 màu ca -->
      <div class="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-300">
        <div class="flex flex-wrap items-center gap-3">
          <span><span class="shift-dot dot-morning"></span> Sáng (07:00-12:00)</span>
          <span><span class="shift-dot dot-afternoon"></span> Chiều (12:00-18:00)</span>
          <span><span class="shift-dot dot-evening"></span> Tối (18:00-23:30)</span>
          <span><span class="shift-dot dot-night"></span> Khuya (23:30-07:00)</span>
        </div>
        <div class="text-slate-400">
          Ngày: <strong class="text-slate-100">${formatCurrency(user.hourly_rate_day ?? 25000)}/h</strong> ·
          Khuya: <strong class="text-amber-400">${formatCurrency(user.hourly_rate_night ?? 0)}/h</strong>
        </div>
      </div>

      <!-- Lịch tháng 7 cột -->
      <div class="card p-3">
        <div class="calendar-weekdays">
          <div>T2</div><div>T3</div><div>T4</div><div>T5</div><div>T6</div><div>T7</div><div>CN</div>
        </div>
        <div class="calendar-grid">
          ${cellsHtml}
        </div>
        <p class="text-xs text-slate-400 text-center mt-3">💡 Chạm vào ngày bất kỳ trên lịch để chấm công 1 chạm, chỉnh giờ hoặc nhượng ca.</p>
      </div>

      <!-- Bảng Thống kê Chi tiết Trong Ngày (Tự động cập nhật theo ngày chọn / hôm nay) -->
      <div class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-amber-400">📅 Thống kê ngày ${activeDayStr.slice(8, 10)}/${activeDayStr.slice(5, 7)}/${activeDayStr.slice(0, 4)} ${activeDayStr === todayStr ? '(Hôm nay)' : ''}</h3>
            <p class="text-xs text-slate-400">Tự động cập nhật khi chấm công, sửa giờ hoặc đổi ca</p>
          </div>
          <button type="button" id="btn-edit-active-day" class="btn btn-primary text-xs px-3 py-1" style="min-height:36px;">
            ${isLocked ? '👁️ Xem ca' : '✏️ Chỉnh ca ngày này'}
          </button>
        </div>

        <div class="stats-table-wrap">
          <table class="stats-table">
            <thead>
              <tr>
                <th>Ca làm</th>
                <th>Khung giờ</th>
                <th>Số giờ</th>
                <th class="text-right">Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              ${dayStatsRowsHtml}
            </tbody>
          </table>
        </div>

        <div class="flex items-center justify-between text-xs px-1">
          <span class="text-slate-300">Tổng ngày: <strong>${activeDayShifts.length} ca</strong> · <strong>${formatHours(activeDayHours)}</strong></span>
          <span class="font-bold text-emerald-400 text-sm">${formatCurrency(activeDayWage)}</span>
        </div>
      </div>

      <!-- Bảng Thống kê Chi tiết Cả Tháng (Theo 4 ca + Chi tiết từng ngày) -->
      <div class="card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-slate-100">📊 Thống kê chi tiết tháng ${month}/${year}</h3>
            <p class="text-xs text-slate-400">Đi làm <strong>${workingDaysCount} ngày</strong> · Ca ngày <strong>${formatHours(totalDayHoursMonth)}</strong> · Ca khuya <strong>${formatHours(totalNightHoursMonth)}</strong></p>
          </div>
          <span class="badge badge-emerald">🔄 Tự động cập nhật</span>
        </div>

        <div class="text-xs font-semibold text-slate-400">1. Tổng hợp theo 4 loại ca:</div>
        <div class="stats-table-wrap">
          <table class="stats-table">
            <thead>
              <tr>
                <th>Loại ca</th>
                <th>Số ca</th>
                <th>Tổng giờ</th>
                <th class="text-right">Tiền công</th>
              </tr>
            </thead>
            <tbody>
              ${monthTypeRowsHtml}
              <tr style="background: rgba(245,158,11,0.08);">
                <td class="font-bold text-amber-400">Tổng cộng (${workingDaysCount} ngày)</td>
                <td class="font-bold text-slate-100">${totalShifts} ca</td>
                <td class="font-bold text-slate-100">${formatHours(totalHours)}</td>
                <td class="text-right font-bold text-amber-400">${formatCurrency(baseSalary)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="text-xs font-semibold text-slate-400 pt-1">2. Bảng lịch làm chi tiết từng ngày trong tháng (chạm để sửa):</div>
        <div class="stats-table-wrap">
          <table class="stats-table">
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Chi tiết ca & giờ</th>
                <th>Tổng giờ</th>
                <th class="text-right">Tiền ngày</th>
              </tr>
            </thead>
            <tbody>
              ${monthDailyRowsHtml}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Phiếu lương & Thưởng/Phạt tháng -->
      <div class="card space-y-2">
        <h3 class="text-base font-bold text-slate-100">📄 Chi tiết phiếu lương tháng ${month}/${year}</h3>
        <div class="grid grid-cols-2 gap-2 text-sm py-2 border-b border-slate-700">
          <div class="text-slate-400">Tiền công theo giờ (${totalShifts} ca):</div>
          <div class="text-right font-semibold text-slate-100">${formatCurrency(baseSalary)}</div>
          <div class="text-slate-400">Thưởng / Tip:</div>
          <div class="text-right font-semibold text-emerald-400">+${formatCurrency(totalBonus)}</div>
          <div class="text-slate-400">Phạt / Khấu trừ:</div>
          <div class="text-right font-semibold text-red-400">-${formatCurrency(totalPenalty)}</div>
          <div class="font-bold text-amber-400">Thực lĩnh tháng này:</div>
          <div class="text-right font-bold text-lg text-amber-400">${formatCurrency(finalSalary)}</div>
        </div>
        <div class="pt-1">
          <div class="text-xs font-semibold text-slate-400 mb-1">Lịch sử Thưởng / Phạt từ Chủ quán:</div>
          ${adjHtml}
        </div>
      </div>
    </div>

    <!-- Thanh tổng kết tháng ghim cố định -->
    <div class="staff-month-bar">
      <div class="max-w-4xl mx-auto flex items-center justify-between text-xs sm:text-sm">
        <div>
          <div class="text-slate-400">Tổng ca</div>
          <div class="font-bold text-slate-100 text-sm">${totalShifts} ca</div>
        </div>
        <div class="text-center">
          <div class="text-slate-400">Tổng giờ</div>
          <div class="font-bold text-slate-100 text-sm">${formatHours(totalHours)}</div>
        </div>
        <div class="text-right">
          <div class="text-slate-400">Tổng lương tháng ${month}/${year}</div>
          <div class="font-bold text-emerald-400 text-base">${formatCurrency(finalSalary)}</div>
        </div>
      </div>
    </div>

    <!-- Vùng hiển thị modal -->
    <div id="staff-modal-root"></div>
  `;

  // Gắn sự kiện điều hướng tháng
  container.querySelector('#btn-prev-month').onclick = () => {
    AppState.setCurrentMonth(changeMonth(yearMonth, -1));
  };
  container.querySelector('#btn-next-month').onclick = () => {
    AppState.setCurrentMonth(changeMonth(yearMonth, 1));
  };

  // Gắn sự kiện mở cài đặt mức lương cá nhân
  container.querySelector('#btn-rate-settings').onclick = () => {
    openRateModal(container.querySelector('#staff-modal-root'), user, showToast, () => {
      renderStaffView(container, showToast);
    });
  };

  // Gắn sự kiện sao chép lịch tuần
  container.querySelector('#btn-copy-week').onclick = async () => {
    if (isLocked) return;
    const sourceMonday = getMondayOfWeek(AppState.activeDate || todayStr);
    const targetMonday = addDays(sourceMonday, 7);
    const ok = window.confirm(`Sao chép toàn bộ lịch làm từ tuần ${sourceMonday} sang tuần tiếp theo (${targetMonday})?`);
    if (!ok) return;
    try {
      const res = await copyWeeklySchedule(sourceMonday, targetMonday, user.id, { overwriteDuplicates: false });
      showToast(`Đã sao chép ${res.copiedCount} ca sang tuần ${targetMonday}!`, 'success');
      renderStaffView(container, showToast);
    } catch (err) {
      showToast(err.message || 'Không thể sao chép tuần!', 'error');
    }
  };

  // Gắn sự kiện mở chỉnh ca từ bảng thống kê ngày & bảng từng ngày trong tháng
  const editActiveBtn = container.querySelector('#btn-edit-active-day');
  if (editActiveBtn) {
    editActiveBtn.onclick = () => {
      openDayModal(
        container.querySelector('#staff-modal-root'),
        activeDayStr,
        shiftsByDate[activeDayStr] || [],
        user,
        isLocked,
        showToast,
        () => renderStaffView(container, showToast)
      );
    };
  }

  container.querySelectorAll('.js-stat-day-row[data-date]').forEach((rowEl) => {
    rowEl.onclick = () => {
      const dateStr = rowEl.dataset.date;
      AppState.setActiveDate(dateStr);
      openDayModal(
        container.querySelector('#staff-modal-root'),
        dateStr,
        shiftsByDate[dateStr] || [],
        user,
        isLocked,
        showToast,
        () => renderStaffView(container, showToast)
      );
    };
  });

  // Gắn sự kiện chạm vào từng ngày trên lịch
  container.querySelectorAll('.calendar-cell[data-date]').forEach((btn) => {
    btn.onclick = () => {
      const dateStr = btn.dataset.date;
      AppState.setActiveDate(dateStr);
      openDayModal(
        container.querySelector('#staff-modal-root'),
        dateStr,
        shiftsByDate[dateStr] || [],
        user,
        isLocked,
        showToast,
        () => renderStaffView(container, showToast)
      );
    };
  });
}

/**
 * Modal chọn 4 ca 1 chạm, tinh chỉnh giờ giấc và nhượng ca cho một ngày cụ thể
 */
function openDayModal(modalRoot, dateStr, existingShifts, user, isLocked, showToast, onSaved) {
  const allShiftConfigs = getAllShifts();
  const rateDay = user.hourly_rate_day ?? 25000;
  const rateNight = user.hourly_rate_night ?? 0;

  // Map các ca đã có của ngày này
  const existingByType = {};
  for (const s of existingShifts) {
    existingByType[s.shiftType || s.shift_type] = s;
  }

  // Trạng thái tạm trong modal cho 4 ca
  const draft = {};
  for (const cfg of allShiftConfigs) {
    const ex = existingByType[cfg.id];
    draft[cfg.id] = {
      enabled: Boolean(ex),
      existingId: ex ? ex.id : null,
      status: ex ? ex.status : null,
      startTime: ex ? (ex.startTime || ex.start_time || cfg.startTime) : cfg.startTime,
      endTime: ex ? (ex.endTime || ex.end_time || cfg.endTime) : cfg.endTime
    };
  }

  function renderModalContent() {
    let dayTotalHours = 0;
    let dayTotalWage = 0;

    const cardsHtml = allShiftConfigs.map((cfg) => {
      const item = draft[cfg.id];
      let calc = { totalDayHours: 0, totalNightHours: 0, calculatedWage: 0 };
      if (item.enabled) {
        try {
          calc = calculateShiftWage(item.startTime, item.endTime, rateDay, rateNight);
        } catch (e) {
          // Giữ 0 nếu giờ đang nhập dở
        }
        dayTotalHours += calc.totalDayHours + calc.totalNightHours;
        dayTotalWage += calc.calculatedWage;
      }

      const isTransferPending = item.status === 'transfer_pending';

      return `
        <div class="shift-toggle-card ${item.enabled ? 'active' : ''}">
          <div class="flex items-center justify-between gap-2">
            <label class="flex items-center gap-2 cursor-pointer flex-1">
              <input type="checkbox" class="shift-check" data-shift="${cfg.id}" ${item.enabled ? 'checked' : ''} ${isLocked ? 'disabled' : ''} style="width:20px;height:20px;accent-color:${cfg.color};">
              <div>
                <div class="font-bold text-sm text-slate-100">${cfg.icon} ${cfg.name}</div>
                <div class="text-xs text-slate-400">Mặc định ${cfg.startTime} - ${cfg.endTime}</div>
              </div>
            </label>
            <div class="text-right">
              ${item.enabled ? `
                <div class="text-xs font-bold text-emerald-400">${formatCurrency(calc.calculatedWage)}</div>
                <div class="text-xs text-slate-400">${formatHours(calc.totalDayHours + calc.totalNightHours)}</div>
              ` : `<span class="text-xs text-slate-500">Nghỉ ca</span>`}
            </div>
          </div>

          ${item.enabled ? `
            <div class="time-inputs-row pt-1">
              <div>
                <label class="text-xs text-slate-400 block mb-1">Giờ vào</label>
                <input type="time" class="input shift-start" data-shift="${cfg.id}" value="${item.startTime}" ${isLocked ? 'disabled' : ''}>
              </div>
              <div>
                <label class="text-xs text-slate-400 block mb-1">Giờ ra</label>
                <input type="time" class="input shift-end" data-shift="${cfg.id}" value="${item.endTime}" ${isLocked ? 'disabled' : ''}>
              </div>
            </div>
            ${item.existingId && !isLocked ? `
              <div class="flex justify-end pt-1">
                ${isTransferPending
                  ? `<span class="badge badge-amber">⏳ Đang chờ đồng nghiệp nhận ca</span>`
                  : `<button type="button" class="btn btn-secondary text-xs py-1 px-3 btn-transfer-shift" data-shift-id="${item.existingId}" data-shift-name="${cfg.name}">🔄 Nhượng ca này</button>`
                }
              </div>
            ` : ''}
          ` : ''}
        </div>
      `;
    }).join('');

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="day-modal-backdrop">
        <div class="modal-panel space-y-4">
          <div class="flex items-center justify-between">
            <div>
              <h3 class="text-lg font-bold text-amber-400">📅 Ngày ${dateStr}</h3>
              <p class="text-xs text-slate-400">Chạm bật ca làm & tinh chỉnh giờ vào/ra nếu cần</p>
            </div>
            <button type="button" id="btn-close-day-modal" class="btn btn-secondary px-3 py-1">✕</button>
          </div>

          <div class="space-y-2">
            ${cardsHtml}
          </div>

          <div class="card flex items-center justify-between" style="background: rgba(16,185,129,0.1); border-color: rgba(16,185,129,0.35);">
            <div class="text-sm font-semibold text-slate-200">Tổng ngày (${formatHours(dayTotalHours)}):</div>
            <div class="text-lg font-bold text-emerald-400">${formatCurrency(dayTotalWage)}</div>
          </div>

          ${!isLocked ? `
            <div class="flex gap-2">
              <button type="button" id="btn-day-off" class="btn btn-danger flex-1">Nghỉ làm (0đ)</button>
              <button type="button" id="btn-save-day" class="btn btn-primary flex-1">💾 Lưu chấm công</button>
            </div>
          ` : `<p class="text-xs text-center text-amber-400">Tháng đã chốt sổ — chỉ xem, không thể sửa.</p>`}
        </div>
      </div>
    `;

    // Đóng modal
    modalRoot.querySelector('#btn-close-day-modal').onclick = () => { modalRoot.innerHTML = ''; };
    modalRoot.querySelector('#day-modal-backdrop').onclick = (e) => {
      if (e.target.id === 'day-modal-backdrop') modalRoot.innerHTML = '';
    };

    // Bật/tắt ca
    modalRoot.querySelectorAll('.shift-check').forEach((cb) => {
      cb.onchange = () => {
        draft[cb.dataset.shift].enabled = cb.checked;
        renderModalContent();
      };
    });

    // Chỉnh giờ vào / ra
    modalRoot.querySelectorAll('.shift-start').forEach((inp) => {
      inp.onchange = () => {
        draft[inp.dataset.shift].startTime = inp.value;
        renderModalContent();
      };
    });
    modalRoot.querySelectorAll('.shift-end').forEach((inp) => {
      inp.onchange = () => {
        draft[inp.dataset.shift].endTime = inp.value;
        renderModalContent();
      };
    });

    // Nhượng ca trực tiếp (không cần Admin duyệt)
    modalRoot.querySelectorAll('.btn-transfer-shift').forEach((btn) => {
      btn.onclick = async () => {
        await openTransferModal(modalRoot, btn.dataset.shiftId, btn.dataset.shiftName, dateStr, user, showToast, onSaved);
      };
    });

    if (!isLocked) {
      // Xóa toàn bộ ca ngày đó (Nghỉ làm)
      modalRoot.querySelector('#btn-day-off').onclick = async () => {
        try {
          for (const cfg of allShiftConfigs) {
            if (draft[cfg.id].existingId) {
              await Storage.deleteShift(draft[cfg.id].existingId);
            }
          }
          modalRoot.innerHTML = '';
          showToast(`Đã đánh dấu nghỉ làm ngày ${dateStr}`, 'info');
          onSaved();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };

      // Lưu 4 ca
      modalRoot.querySelector('#btn-save-day').onclick = async () => {
        try {
          for (const cfg of allShiftConfigs) {
            const item = draft[cfg.id];
            if (item.enabled) {
              await Storage.saveShift({
                id: item.existingId || undefined,
                userId: user.id,
                userName: user.name,
                date: dateStr,
                shiftType: cfg.id,
                startTime: item.startTime,
                endTime: item.endTime,
                rateDay,
                rateNight
              });
            } else if (item.existingId) {
              await Storage.deleteShift(item.existingId);
            }
          }
          modalRoot.innerHTML = '';
          showToast(`Đã lưu chấm công ngày ${dateStr}!`, 'success');
          onSaved();
        } catch (err) {
          showToast(err.message || 'Lỗi khi lưu ca làm!', 'error');
        }
      };
    }
  }

  renderModalContent();
}

/**
 * Modal chọn đối tượng nhượng ca (Nhóm chung hoặc đích danh đồng nghiệp)
 */
async function openTransferModal(modalRoot, shiftId, shiftName, dateStr, user, showToast, onSaved) {
  const staffList = (await Storage.getActiveStaff()).filter((u) => u.id !== user.id);

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="transfer-backdrop">
      <div class="modal-panel space-y-4">
        <h3 class="text-lg font-bold text-amber-400">🔄 Nhượng ${shiftName} (${dateStr})</h3>
        <p class="text-xs text-slate-300">Nhân viên có toàn quyền nhượng ca trực tiếp. Khi đồng nghiệp bấm <strong>"Đồng ý nhận ca"</strong>, công và tiền sẽ tự động chuyển ngay lập tức.</p>

        <div>
          <label class="text-xs text-slate-400 block mb-1">Chuyển cho ai?</label>
          <select id="transfer-target" class="input">
            <option value="">📢 Gửi lên Nhóm chung quán (ai nhận trước được trước)</option>
            ${staffList.map((s) => `<option value="${s.id}">👤 Chỉ định riêng: ${escapeHtml(s.name)} (${escapeHtml(s.position || 'NV')})</option>`).join('')}
          </select>
        </div>

        <div>
          <label class="text-xs text-slate-400 block mb-1">Lời nhắn (tuỳ chọn)</label>
          <input id="transfer-note" type="text" class="input" placeholder="VD: Mình bận thi giữa kỳ, ai nhận giúp mình với!">
        </div>

        <div class="flex gap-2">
          <button type="button" id="btn-cancel-tr" class="btn btn-secondary flex-1">Hủy</button>
          <button type="button" id="btn-confirm-tr" class="btn btn-primary flex-1">📤 Gửi nhượng ca</button>
        </div>
      </div>
    </div>
  `;

  modalRoot.querySelector('#btn-cancel-tr').onclick = () => { modalRoot.innerHTML = ''; };
  modalRoot.querySelector('#btn-confirm-tr').onclick = async () => {
    const targetId = modalRoot.querySelector('#transfer-target').value || null;
    const targetUser = staffList.find((u) => u.id === targetId);
    const note = modalRoot.querySelector('#transfer-note').value.trim();

    try {
      const transfer = await Storage.createShiftTransfer({
        shiftId,
        senderUserId: user.id,
        senderName: user.name,
        targetUserId: targetId,
        targetUserName: targetUser ? targetUser.name : null,
        note
      });

      // Tự động gửi thẻ nhượng ca vào nhóm chat chung của quán
      await Storage.sendChatMessage({
        channelType: 'general',
        roomId: 'general',
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        type: 'transfer',
        text: note || `Mình cần nhượng ${shiftName} ngày ${dateStr}${targetUser ? ` cho ${targetUser.name}` : ''}. Ai rảnh nhận giúp mình nhé!`,
        transferId: transfer.id,
        transferData: {
          id: transfer.id,
          shiftName,
          date: dateStr,
          startTime: transfer.startTime,
          endTime: transfer.endTime,
          hours: transfer.hours,
          targetUserId: targetId,
          targetUserName: targetUser ? targetUser.name : null
        }
      });

      modalRoot.innerHTML = '';
      showToast('Đã gửi yêu cầu nhượng ca lên Nhóm chung!', 'success');
      onSaved();
    } catch (err) {
      showToast(err.message || 'Không thể tạo yêu cầu nhượng ca!', 'error');
    }
  };
}

/**
 * Modal cho nhân viên tự cài đặt đơn giá lương ca ngày & ca khuya
 */
function openRateModal(modalRoot, user, showToast, onSaved) {
  const currentDay = parseVNDRate(user.hourly_rate_day) || 25000;
  const currentNight = parseVNDRate(user.hourly_rate_night) || 0;

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="rate-backdrop">
      <div class="modal-panel space-y-4">
        <h3 class="text-lg font-bold text-amber-400">⚙️ Cài đặt mức lương cá nhân</h3>
        <div>
          <label class="text-xs text-slate-400 block mb-1">Đơn giá Ca ngày (Sáng, Chiều, Tối) - VNĐ/giờ</label>
          <input id="inp-rate-day" type="text" inputmode="decimal" class="input" value="${currentDay}">
          <div id="prev-rate-day" class="text-xs text-emerald-400 font-semibold mt-1">
            👁️ Tương đương: ${formatCurrency(currentDay)}/h
          </div>
        </div>
        <div>
          <label class="text-xs text-slate-400 block mb-1">Đơn giá Ca khuya (23:30 - 07:00) - VNĐ/giờ</label>
          <input id="inp-rate-night" type="text" inputmode="decimal" class="input" value="${currentNight}">
          <div id="prev-rate-night" class="text-xs text-amber-400 font-semibold mt-1">
            👁️ Tương đương: ${formatCurrency(currentNight)}/h
          </div>
        </div>
        <div class="card p-2 text-xs text-slate-300 space-y-1" style="background: var(--bg-slate-900);">
          <div>💡 <strong>Cách gõ:</strong> Có thể gõ <strong>21172</strong>, hoặc <strong>21.172</strong>, hoặc <strong>21.5</strong> (21.5k).</div>
          <div class="text-amber-400">🔄 Khi lưu, toàn bộ các ca làm trong tháng ${AppState.currentMonth} sẽ tự động được tính lại tiền ngay lập tức!</div>
        </div>
        <div class="flex gap-2">
          <button type="button" id="btn-close-rate" class="btn btn-secondary flex-1">Đóng</button>
          <button type="button" id="btn-save-rate" class="btn btn-primary flex-1">💾 Lưu mức lương</button>
        </div>
      </div>
    </div>
  `;

  const inpDay = modalRoot.querySelector('#inp-rate-day');
  const inpNight = modalRoot.querySelector('#inp-rate-night');
  const prevDay = modalRoot.querySelector('#prev-rate-day');
  const prevNight = modalRoot.querySelector('#prev-rate-night');

  inpDay.oninput = () => {
    const val = parseVNDRate(inpDay.value);
    prevDay.textContent = `👁️ Tương đương: ${formatCurrency(val)}/h`;
  };

  inpNight.oninput = () => {
    const val = parseVNDRate(inpNight.value);
    prevNight.textContent = `👁️ Tương đương: ${formatCurrency(val)}/h`;
  };

  modalRoot.querySelector('#btn-close-rate').onclick = () => { modalRoot.innerHTML = ''; };
  modalRoot.querySelector('#btn-save-rate').onclick = async () => {
    const dayVal = parseVNDRate(inpDay.value);
    const nightVal = parseVNDRate(inpNight.value);
    if (dayVal < 0 || nightVal < 0) {
      showToast('Đơn giá lương phải là số không âm!', 'error');
      return;
    }
    try {
      const updated = await Storage.updateUser(user.id, {
        hourly_rate_day: dayVal,
        hourly_rate_night: nightVal
      });
      AppState.setCurrentUser(updated);

      // Tự động tính toán lại toàn bộ ca làm trong tháng đang xem theo mức lương mới (nếu tháng chưa bị khóa)
      const currentMonth = AppState.currentMonth;
      const lock = await Storage.getMonthLock(currentMonth);
      if (!lock || (!lock.isLocked && !lock.locked)) {
        const monthShifts = await Storage.getShiftsByMonth(currentMonth, user.id);
        for (const s of monthShifts) {
          await Storage.saveShift({
            ...s,
            rateDay: dayVal,
            rateNight: nightVal,
            wage: undefined,
            calculated_wage: undefined,
            dayMinutes: undefined,
            nightMinutes: undefined
          });
        }
      }

      modalRoot.innerHTML = '';
      showToast('Đã cập nhật mức lương và tự động tính lại toàn bộ tiền công!', 'success');
      onSaved();
    } catch (err) {
      showToast(err.message || 'Không thể lưu mức lương!', 'error');
    }
  };
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
