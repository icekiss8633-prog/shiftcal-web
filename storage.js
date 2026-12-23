(() => {
  const STORAGE_KEY = 'shiftcal-web-v1';
  const slotKey = kind => 'shiftcal-history-' + kind;
  const exportedKey = 'shiftcal-last-export';
  const PATTERN_KEYS = new Set([
    'fiveDutyFiveOff', 'threeShift', 'fourTeam', 'fourTeamThreeShift', 'alternateDay',
    'twoTwo', 'pitman', 'twentyFourFortyEight', 'fiveTwo',
  ]);
  const CALENDAR_MODES = new Set(['month', 'week', 'list']);
  const pad = number => String(number).padStart(2, '0');
  const dateKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const safeColor = value => window.ShiftWebUtils?.safeColor(value) || (/^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : '#607D8B');

  function isDateKey(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  const defaults = () => ({
    settings: { pattern: 'threeShift', anchorDate: dateKey(new Date()), anchorIndex: 0, allowanceBreakMinutes: 0, shiftTimeOverrides: {}, calendarMode: 'month' },
    overrides: {},
    notes: {},
    customShifts: [],
    pinned: {},
  });

  function normalizeShift(value) {
    if (!isObject(value) || typeof value.name !== 'string' || !value.name.trim()) return null;
    const integers = ['startHour', 'startMinute', 'endHour', 'endMinute'].map(field => Number(value[field]));
    const [startHour, startMinute, endHour, endMinute] = integers;
    if (!Number.isInteger(startHour) || startHour < 0 || startHour > 23) return null;
    if (!Number.isInteger(startMinute) || startMinute < 0 || startMinute > 59) return null;
    if (!Number.isInteger(endHour) || endHour < 0 || endHour > 24) return null;
    if (!Number.isInteger(endMinute) || endMinute < 0 || endMinute > 59 || (endHour === 24 && endMinute !== 0)) return null;
    const shift = {
      name: value.name.trim().slice(0, 20),
      color: safeColor(value.color),
      startHour,
      startMinute,
      endHour,
      endMinute,
      isOff: Boolean(value.isOff),
      custom: Boolean(value.custom),
    };
    if (typeof value.id === 'string' && value.id.trim()) shift.id = value.id.trim().slice(0, 100);
    return shift;
  }

  function normalizeTimeRange(value) {
    if (!isObject(value)) return null;
    const fields = ['startHour', 'startMinute', 'endHour', 'endMinute'].map(field => Number(value[field]));
    const [startHour, startMinute, endHour, endMinute] = fields;
    if (!Number.isInteger(startHour) || startHour < 0 || startHour > 23) return null;
    if (!Number.isInteger(startMinute) || startMinute < 0 || startMinute > 59) return null;
    if (!Number.isInteger(endHour) || endHour < 0 || endHour > 23) return null;
    if (!Number.isInteger(endMinute) || endMinute < 0 || endMinute > 59) return null;
    return { startHour, startMinute, endHour, endMinute };
  }

  function normalizeShiftTimeOverrides(value) {
    if (!isObject(value)) return {};
    const result = {};
    Object.entries(value).forEach(([patternKey, ranges]) => {
      if (!PATTERN_KEYS.has(patternKey) || !isObject(ranges)) return;
      const normalizedRanges = {};
      Object.entries(ranges).slice(0, 20).forEach(([name, range]) => {
        const normalized = normalizeTimeRange(range);
        if (normalized && name.trim() && name.trim() !== '__proto__') normalizedRanges[name.trim().slice(0, 20)] = normalized;
      });
      if (Object.keys(normalizedRanges).length) result[patternKey] = normalizedRanges;
    });
    return result;
  }

  function normalize(data) {
    const base = defaults();
    const source = isObject(data) ? data : {};
    const rawSettings = isObject(source.settings) ? source.settings : {};
    const anchorIndex = Number(rawSettings.anchorIndex);
    const allowanceBreakMinutes = Number(rawSettings.allowanceBreakMinutes);
    const settings = {
      ...(window.ShiftLedger?.normalize(rawSettings, normalizeShift) || {}),
      theme: ['dark', 'light'].includes(rawSettings.theme) ? rawSettings.theme : 'auto',
      pattern: PATTERN_KEYS.has(rawSettings.pattern) ? rawSettings.pattern : base.settings.pattern,
      anchorDate: isDateKey(rawSettings.anchorDate) ? rawSettings.anchorDate : base.settings.anchorDate,
      anchorIndex: Number.isInteger(anchorIndex) && anchorIndex >= 0 ? anchorIndex : base.settings.anchorIndex,
      allowanceBreakMinutes: Number.isFinite(allowanceBreakMinutes) && allowanceBreakMinutes >= 0
        ? Math.min(1440, Math.round(allowanceBreakMinutes))
        : base.settings.allowanceBreakMinutes,
      shiftTimeOverrides: normalizeShiftTimeOverrides(rawSettings.shiftTimeOverrides),
      calendarMode: CALENDAR_MODES.has(rawSettings.calendarMode) ? rawSettings.calendarMode : base.settings.calendarMode,
      policeRank: window.ShiftStats?.policeRanks.includes(rawSettings.policeRank) ? rawSettings.policeRank : '',
    };
    const notes = {};
    if (isObject(source.notes)) {
      Object.entries(source.notes).forEach(([key, note]) => {
        if (isDateKey(key) && typeof note === 'string') notes[key] = note.slice(0, 500);
      });
    }
    const overrides = {};
    if (isObject(source.overrides)) {
      Object.entries(source.overrides).forEach(([key, value]) => {
        if (!isDateKey(key)) return;
        if (Number.isInteger(value) && value >= 0) overrides[key] = value;
        else {
          const shift = normalizeShift(value);
          if (shift) overrides[key] = shift;
        }
      });
    }
    const customShifts = Array.isArray(source.customShifts)
      ? source.customShifts.map(normalizeShift).filter(Boolean).map((shift, index) => ({
        ...shift,
        id: shift.id || `imported-${index}`,
        custom: true,
      }))
      : [];
    const pinned = {};
    if (isObject(source.pinned)) {
      for (const [key, pin] of Object.entries(source.pinned)) {
        if (isDateKey(key) && pin === true) pinned[key] = true;
      }
    }
    return { settings, overrides, notes, customShifts, pinned };
  }

  function validate(data) {
    const settings = data?.settings;
    if (!isObject(settings) || !PATTERN_KEYS.has(settings.pattern) || !isDateKey(settings.anchorDate)
      || !Number.isInteger(settings.anchorIndex) || settings.anchorIndex < 0 || !isObject(data.overrides)
      || (data.notes !== undefined && !isObject(data.notes))
      || (data.customShifts !== undefined && !Array.isArray(data.customShifts))
      || (data.pinned !== undefined && !isObject(data.pinned))) throw new Error('invalid structure');
    const next = normalize(data);
    if (Object.keys(next.overrides).length !== Object.keys(data.overrides).length
      || Object.keys(next.notes).length !== Object.keys(data.notes || {}).length
      || Object.keys(next.pinned).length !== Object.keys(data.pinned || {}).length
      || next.customShifts.length !== (data.customShifts || []).length
      || Object.entries(next.notes).some(([key, note]) => note !== data.notes[key])) throw new Error('invalid records');
    return next;
  }

  function parseBackup(parsed) {
    // The first v1 export predated both notes and the custom shift catalog.
    if (parsed?.app !== 'ShiftCal Web' || ![1, 2].includes(parsed.version)
      || !Number.isFinite(Date.parse(parsed.exportedAt))
      || (parsed.notes === undefined && parsed.customShifts !== undefined)
      || (parsed.version === 2 && (!parsed.notes || !parsed.customShifts || !parsed.pinned
        || !parsed.settings?.closedMonths || !parsed.settings.actuals || !parsed.settings.leaveBudgets))) {
      throw new Error('invalid backup');
    }
    const checked = validate(parsed);
    const { pattern, anchorIndex, shiftTimeOverrides, policeRank } = parsed.settings;
    if (anchorIndex >= window.ShiftEngine.PATTERNS[pattern].types.length
      || (policeRank && checked.settings.policeRank !== policeRank)
      || (shiftTimeOverrides !== undefined && !isObject(shiftTimeOverrides))) throw new Error('invalid settings');
    for (const [key, group] of Object.entries(shiftTimeOverrides || {})) {
      if (!PATTERN_KEYS.has(key) || !isObject(group)
        || Object.keys(group).some(name => !Object.hasOwn(checked.settings.shiftTimeOverrides[key] || {}, name))) {
        throw new Error('invalid shift times');
      }
    }
    return checked;
  }

  function load() {
    try {
      return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
    } catch {
      return normalize({});
    }
  }

  function save(data) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalize(data)));
  }

  function isCurrent(previous) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const current = raw === null ? normalize({}) : validate(JSON.parse(raw));
      return JSON.stringify(current) === JSON.stringify(normalize(previous));
    } catch {
      return false;
    }
  }

  function snapshot(kind) {
    try {
      const entry = JSON.parse(localStorage.getItem(slotKey(kind)));
      if (entry && Number.isFinite(entry.at)) return { at: entry.at, data: validate(entry.data) };
    } catch { /* Never offer an unreadable snapshot for restoration. */ }
    return null;
  }

  function saveIfUnchanged(previous, next, kind = 'previous') {
    if (!isCurrent(previous)) {
      throw new Error('다른 화면에서 일정이 바뀌었거나 저장된 데이터를 읽지 못했습니다. 새로고침 후 확인해 주세요.');
    }
    const checked = validate(next);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (kind !== 'preference') {
        const record = JSON.stringify({ at: Date.now(), data: raw === null ? previous : JSON.parse(raw) });
        localStorage.setItem(slotKey(kind), record);
      }
      if (raw !== localStorage.getItem(STORAGE_KEY)) throw new Error('stale');
      save(checked);
      return checked;
    } catch {
      throw new Error('저장하지 못했습니다. 다른 탭의 변경 사항과 브라우저 저장 공간을 확인해 주세요.');
    }
  }

  function lastExport() {
    try { return Number(localStorage.getItem(exportedKey)) || 0; } catch { return 0; }
  }

  function exportData(data) {
    const blob = new Blob([JSON.stringify({ ...normalize(data), exportedAt: new Date().toISOString(), app: 'ShiftCal Web', version: 2 }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `ShiftCal-backup-${dateKey(new Date())}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    try { localStorage.setItem(exportedKey, String(Date.now())); } catch { /* The download is independent. */ }
  }

  function importData(file, done) {
    if (file.size > 16 * 1024 * 1024) {
      alert('백업 파일이 너무 큽니다. 16MB 이하의 ShiftCal 백업을 선택해 주세요.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try {
        data = parseBackup(JSON.parse(reader.result));
      } catch {
        alert('백업 파일을 불러오지 못했습니다. ShiftCal에서 내보낸 JSON 파일인지 확인해 주세요.');
        return;
      }
      done(data);
    };
    reader.onerror = () => alert('파일을 읽지 못했습니다. 다시 선택해 주세요.');
    reader.readAsText(file);
  }

  window.ShiftStorage = { load, save, saveIfUnchanged, isCurrent, snapshot, lastExport, exportData, importData, key: STORAGE_KEY };
})();
