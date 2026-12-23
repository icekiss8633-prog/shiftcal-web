(() => {
  const MINUTES_PER_DAY = 1440;
  const REGULAR_WORK_MINUTES = 8 * 60;
  const LEAVE_NAMES = new Set(['연가', '공가', '병가', '특별휴가']);
  const isDuty = shift => !shift.isOff && shift.name === '당직';
  // 인사혁신처 공무원보수 등의 업무지침 제7장 [별표 2] (2026년, 488쪽)
  const POLICE_RATES_2026 = {
    순경: { overtime: 11175, night: 3725, holiday: 89830 },
    경장: { overtime: 12584, night: 4195, holiday: 101153 },
    경사: { overtime: 12934, night: 4311, holiday: 103969 },
    경위: { overtime: 13779, night: 4593, holiday: 110763 },
    경감: { overtime: 15082, night: 5027, holiday: 121237 },
    경정: { overtime: 16960, night: 5653, holiday: 136331 },
  };
  const policeRanks = Object.keys(POLICE_RATES_2026);

  function estimatePay(year, rank, overtimeMinutes, nightMinutes, holidayDays) {
    // Only the following year is shown as a projection, clearly labelled in the UI.
    if (![2026, 2027].includes(year) || !policeRanks.includes(rank)) return null;
    const rates = POLICE_RATES_2026[rank];
    const overtime = overtimeMinutes / 60 * rates.overtime;
    const night = Math.floor(nightMinutes * rates.night / 60);
    const holiday = holidayDays * rates.holiday;
    return { rateYear: 2026, rates, overtime, night, holiday, total: overtime + night + holiday };
  }

  function durationMinutes(shift) {
    if (shift.isOff) return 0;
    const start = shift.startHour * 60 + shift.startMinute;
    const end = shift.endHour * 60 + shift.endMinute;
    return end > start ? end - start : end + MINUTES_PER_DAY - start;
  }

  function shiftInterval(date, shift) {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), shift.startHour, shift.startMinute);
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate(), shift.endHour, shift.endMinute);
    if (end <= start) end.setDate(end.getDate() + 1);
    return { start, end };
  }

  function overlapMinutes(start, end, rangeStart, rangeEnd) {
    return Math.max(0, Math.min(end, rangeEnd) - Math.max(start, rangeStart)) / 60000;
  }

  function nightMinutesForShift(date, shift) {
    if (shift.isOff) return 0;
    const interval = shiftInterval(date, shift);
    let minutes = 0;
    for (let offset = -1; offset <= 1; offset += 1) {
      const nightStart = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, 22, 0);
      const nightEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset + 1, 6, 0);
      minutes += overlapMinutes(interval.start, interval.end, nightStart, nightEnd);
    }
    return minutes;
  }

  function isNight(shift) {
    if (shift.isOff) return false;
    const start = shift.startHour * 60 + shift.startMinute;
    const end = shift.endHour * 60 + shift.endMinute;
    return shift.endHour >= 24 || end <= start || start >= 18 * 60 || end <= 8 * 60;
  }

  function isOfficialHoliday(date, holidayEngine = window.HolidayEngine) {
    return holidayEngine?.eventFor(date)?.type === 'holiday';
  }

  function isHolidayPayDate(date, holidayEngine = window.HolidayEngine) {
    return date.getDay() === 0 || date.getDay() === 6 || isOfficialHoliday(date, holidayEngine);
  }

  function coversHolidayWindow(date, shift) {
    if (shift.isOff) return false;
    const interval = shiftInterval(date, shift);
    const holidayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9, 0);
    const holidayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 18, 0);
    return interval.start <= holidayStart && interval.end >= holidayEnd;
  }

  function isLeave(shift) {
    return shift.isOff && LEAVE_NAMES.has(shift.name);
  }

  function regularWorkForMonth(monthDate, settings, overrides, holidayEngine) {
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const totalDays = new Date(year, month + 1, 0).getDate();
    let minutes = 0;
    let officialLeaveMinutes = 0;
    for (let day = 1; day <= totalDays; day += 1) {
      const date = new Date(year, month, day);
      const isRegularDay = date.getDay() >= 1 && date.getDay() <= 5 && !isOfficialHoliday(date, holidayEngine);
      if (isRegularDay) minutes += REGULAR_WORK_MINUTES;
      const dateKey = window.ShiftEngine.key(date);
      if (overrides[dateKey] === undefined) continue;
      const shift = window.ShiftEngine.shiftFor(date, settings, overrides);
      const baseShift = window.ShiftEngine.shiftFor(date, settings, {});
      if (!isLeave(shift) || baseShift.isOff) continue;
      const deduction = shift.name === '공가' && dateKey >= '2026-12-01' ? 17 * 60 : REGULAR_WORK_MINUTES;
      minutes -= deduction;
      if (shift.name === '공가') officialLeaveMinutes += deduction;
    }
    return { regularMinutes: Math.max(0, minutes), officialLeaveMinutes };
  }

  function regularMinutesForMonth(monthDate, settings, overrides = {}, holidayEngine = window.HolidayEngine) {
    return regularWorkForMonth(monthDate, settings, overrides, holidayEngine).regularMinutes;
  }

  function payableDurationMinutes(shift, breakMinutes) {
    const duration = durationMinutes(shift);
    return Math.max(0, duration - Math.min(duration, breakMinutes));
  }

  function calculateOvertimeMinutes(workMinutes, regularMinutes, holidayWorkDays) {
    const rawMinutes = Math.max(0, workMinutes - regularMinutes - holidayWorkDays * REGULAR_WORK_MINUTES);
    return Math.floor(rawMinutes / 60) * 60;
  }

  const roundedHours = minutes => Math.round(minutes / 60 * 10) / 10;

  function monthSummary(monthDate, settings, overrides = {}, notes = {}, holidayEngine = window.HolidayEngine) {
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
    const shiftCounts = Object.create(null);
    const breakMinutes = Math.max(0, Math.min(1440, Number(settings.allowanceBreakMinutes) || 0));
    let offDays = 0;
    let nightDays = 0;
    let workMinutes = 0;
    let allowanceWorkMinutes = 0;
    let nightWorkMinutes = 0;
    let holidayWorkDays = 0;
    const handovers = [];
    let previousDuty = isDuty(window.ShiftEngine.shiftFor(new Date(year, month, 0), settings, overrides));
    for (let day = 1; day <= totalDays; day += 1) {
      const date = new Date(year, month, day);
      const shift = window.ShiftEngine.shiftFor(date, settings, overrides);
      const duty = isDuty(shift);
      if (duty !== previousDuty) handovers.push({ day, type: duty ? '시작' : '종료' });
      previousDuty = duty;
      shiftCounts[shift.name] = (shiftCounts[shift.name] || 0) + 1;
      if (shift.isOff) offDays += 1;
      if (isNight(shift)) nightDays += 1;
      workMinutes += durationMinutes(shift);
      allowanceWorkMinutes += payableDurationMinutes(shift, breakMinutes);
      nightWorkMinutes += nightMinutesForShift(date, shift);
      if (isHolidayPayDate(date, holidayEngine) && coversHolidayWindow(date, shift)) holidayWorkDays += 1;
    }
    // Discard the monthly handover remainder before combining it with shift minutes.
    const handoverMinutes = handovers.length * 30;
    const paidHandoverMinutes = Math.floor(handoverMinutes / 60) * 60;
    workMinutes += handoverMinutes;
    allowanceWorkMinutes += paidHandoverMinutes;
    const { regularMinutes, officialLeaveMinutes } = regularWorkForMonth(monthDate, settings, overrides, holidayEngine);
    const overtimeMinutes = calculateOvertimeMinutes(allowanceWorkMinutes, regularMinutes, holidayWorkDays);
    return {
      totalDays,
      handovers,
      handoverMinutes,
      paidHandoverMinutes,
      officialLeaveMinutes,
      pay: estimatePay(year, settings.policeRank, overtimeMinutes, nightWorkMinutes, holidayWorkDays),
      shiftCounts,
      offDays,
      nightDays,
      workMinutes,
      workHours: roundedHours(workMinutes),
      allowanceBreakMinutes: breakMinutes,
      allowanceWorkMinutes,
      allowanceWorkHours: roundedHours(allowanceWorkMinutes),
      regularMinutes,
      regularHours: roundedHours(regularMinutes),
      overtimeMinutes,
      overtimeHours: overtimeMinutes / 60,
      nightWorkMinutes,
      nightWorkHours: roundedHours(nightWorkMinutes),
      holidayWorkDays,
      holidayDataComplete: Boolean(holidayEngine?.hasCompleteHolidayData?.(year)),
      noteCount: Object.entries(notes).filter(([dateKey, value]) => dateKey.startsWith(monthPrefix) && String(value).trim()).length,
    };
  }

  window.ShiftStats = {
    policeRanks,
    monthSummary,
    durationMinutes,
    isNight,
    nightMinutesForShift,
    isHolidayPayDate,
    coversHolidayWindow,
    regularMinutesForMonth,
    calculateOvertimeMinutes,
  };
})();
