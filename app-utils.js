(() => {
  const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => htmlEntities[character]);

  function safeColor(value, fallback = '#607D8B') {
    const color = String(value || '');
    return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
  }

  function moveMonth(date, offset) {
    return new Date(date.getFullYear(), date.getMonth() + offset, 1);
  }

  function addDays(date, offset) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  }

  function startOfWeek(date) {
    return addDays(date, -date.getDay());
  }

  function periodTitle(date, mode = 'month') {
    if (mode !== 'week') return `${date.getFullYear()}년 ${date.getMonth() + 1}월`;
    const start = startOfWeek(date);
    const end = addDays(start, 6);
    if (start.getFullYear() !== end.getFullYear()) {
      return `${start.getFullYear()}.${start.getMonth() + 1}.${start.getDate()}–${end.getFullYear()}.${end.getMonth() + 1}.${end.getDate()}`;
    }
    if (start.getMonth() !== end.getMonth()) {
      return `${start.getFullYear()}년 ${start.getMonth() + 1}월 ${start.getDate()}일–${end.getMonth() + 1}월 ${end.getDate()}일`;
    }
    return `${start.getFullYear()}년 ${start.getMonth() + 1}월 ${start.getDate()}–${end.getDate()}일`;
  }

  function findPresetKey(shift, presets) {
    if (!shift || typeof shift !== 'object') return null;
    const fields = ['name', 'color', 'startHour', 'startMinute', 'endHour', 'endMinute', 'isOff'];
    return Object.entries(presets).find(([, preset]) => fields.every(field => shift[field] === preset[field]))?.[0] || null;
  }

  function snapshotOverrides(overrides, settings, engine) {
    return Object.fromEntries(Object.entries(overrides || {}).map(([dateKey, override]) => {
      if (!Number.isInteger(override)) return [dateKey, override];
      const shift = engine.shiftFor(engine.fromKey(dateKey), settings, { [dateKey]: override });
      return [dateKey, {
        name: shift.name,
        color: safeColor(shift.color),
        startHour: shift.startHour,
        startMinute: shift.startMinute,
        endHour: shift.endHour,
        endMinute: shift.endMinute,
        isOff: Boolean(shift.isOff),
        custom: false,
      }];
    }));
  }

  function monthRoster(month, settings, overrides) {
    const engine = window.ShiftEngine;
    const lines = [`${periodTitle(month)} 근무표`];
    const days = addDays(moveMonth(month, 1), -1).getDate();
    for (let day = 1; day <= days; day++) {
      const date = new Date(month.getFullYear(), month.getMonth(), day);
      const shift = engine.shiftFor(date, settings, overrides);
      const time = shift.isOff ? '' : ' ' + engine.timeRange(shift);
      lines.push(`${engine.key(date)} (${'일월화수목금토'[date.getDay()]}) ${shift.name.replace(/\s+/g, ' ')}${time}`);
    }
    lines.push('', '메모를 제안할 때는 설명 없이 YYYY-MM-DD | 메모 내용 형식으로 한 줄에 하나씩 작성해 주세요.');
    return lines.join('\n');
  }

  function previewNotes(input, month, notes) {
    const changes = {};
    let duplicates = 0;
    const invalid = error => ({ error, changes: {}, duplicates: 0 });
    const prefix = window.ShiftEngine.key(month).slice(0, 7);
    for (const [index, line] of input.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      const match = line.trim().match(/^(\d{4}-\d{2}-\d{2})\s*\|\s*(.+)$/);
      if (!match) return invalid(`${index + 1}번째 줄을 ‘날짜 | 메모’ 형식으로 입력해 주세요.`);
      const [, key, note] = match;
      if (!key.startsWith(prefix) || window.ShiftEngine.key(window.ShiftEngine.fromKey(key)) !== key) {
        return invalid(`${index + 1}번째 줄의 날짜를 확인해 주세요. ${periodTitle(month)}만 추가할 수 있습니다.`);
      }
      const current = changes[key] || notes[key] || '';
      if (current.split('\n').some(text => text.trim() === note)) {
        duplicates++;
        continue;
      }
      const merged = current ? `${current}\n${note}` : note;
      if (merged.length > 500) return invalid(`${key} 메모가 기존 내용과 합쳐 500자를 넘습니다. 새 메모를 줄여 주세요.`);
      changes[key] = merged;
    }
    return { changes, duplicates, error: '' };
  }

  window.ShiftWebUtils = { escapeHTML, safeColor, moveMonth, addDays, startOfWeek, periodTitle, findPresetKey, snapshotOverrides, monthRoster, previewNotes };
})();
