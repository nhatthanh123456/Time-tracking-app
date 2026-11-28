/**
 * Coffee Shop Attendance & Wage Management System
 * Core Configuration: 4 Shifts, Timeline Windows, and Default Wage Rates
 */

export const SHIFT_CONFIG = {
  morning: {
    id: 'morning',
    name: 'Ca Sáng',
    startTime: '07:00',
    endTime: '12:00',
    durationHours: 5.0,
    color: '#F59E0B',
    colorName: 'Vàng',
    rateType: 'day',
    defaultRate: 25000,
    icon: '☀️'
  },
  afternoon: {
    id: 'afternoon',
    name: 'Ca Chiều',
    startTime: '12:00',
    endTime: '18:00',
    durationHours: 6.0,
    color: '#10B981',
    colorName: 'Xanh lá',
    rateType: 'day',
    defaultRate: 25000,
    icon: '🌤️'
  },
  evening: {
    id: 'evening',
    name: 'Ca Tối',
    startTime: '18:00',
    endTime: '23:30',
    durationHours: 5.5,
    color: '#F97316',
    colorName: 'Cam',
    rateType: 'day',
    defaultRate: 25000,
    icon: '🌆'
  },
  night: {
    id: 'night',
    name: 'Ca Khuya',
    startTime: '23:30',
    endTime: '07:00',
    durationHours: 7.5,
    color: '#8B5CF6',
    colorName: 'Tím',
    rateType: 'night',
    defaultRate: 35000,
    icon: '🌙'
  }
};

export const DEFAULT_RATES = {
  DAY: 25000,
  NIGHT: 35000
};

export const TIME_WINDOWS = {
  DAY_START: '07:00',   // 420 minutes
  DAY_END: '23:30',     // 1410 minutes
  NIGHT_START: '23:30', // 1410 minutes
  NIGHT_END: '07:00'    // 420 minutes next day
};

export function getShiftConfig(shiftId) {
  return SHIFT_CONFIG[shiftId] || null;
}

export function getAllShifts() {
  return Object.values(SHIFT_CONFIG);
}

export function formatCurrency(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '0 đ';
  return Number(amount).toLocaleString('vi-VN') + ' đ';
}

export function formatHours(hours) {
  if (hours === undefined || hours === null || isNaN(hours)) return '0h';
  const h = Number(hours);
  return (Number.isInteger(h) ? h : h.toFixed(1)) + 'h';
}
