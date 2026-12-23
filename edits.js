(() => {
  const engine = window.ShiftEngine;
  const locked = (data, key) => Boolean(data.settings.closedMonths?.[key.slice(0, 7)]);

  function days(data, first, last) {
    const valid = key => /^\d{4}-\d{2}-\d{2}$/.test(key) && engine.key(engine.fromKey(key)) === key;
    if (!valid(first) || !valid(last) || first > last) throw new Error('시작일과 종료일을 확인해 주세요.');
    const keys = [];
    let date = engine.fromKey(first);
    while (true) {
      const key = engine.key(date);
      if (locked(data, key)) throw new Error(key.slice(0, 7) + '은 마감한 달입니다. 기간을 조정해 주세요.');
      if (keys.length === 366) throw new Error('한 번에 366일까지 변경할 수 있습니다.');
      keys.push(key);
      if (key === last) return keys;
      date = window.ShiftWebUtils.addDays(date, 1);
    }
  }

  function range(data, first, last, shift) {
    const overrides = { ...data.overrides };
    for (const key of days(data, first, last)) {
      if (shift === null) delete overrides[key];
      else overrides[key] = { ...shift };
    }
    return { ...data, overrides };
  }

  // Absence of a shift means a note-only edit. Never re-resolve a saved preset here.
  function day(data, key, { note, pin, shift }) {
    const next = shift === undefined ? data : range(data, key, key, shift);
    const notes = { ...next.notes };
    const pinned = { ...next.pinned };
    if (note.trim()) notes[key] = note;
    else delete notes[key];
    if (pin) pinned[key] = true;
    else delete pinned[key];
    return { ...next, notes, pinned };
  }

  function foreground(color) {
    const rgb = window.ShiftWebUtils.safeColor(color).slice(1).match(/../g).map(hex => {
      const v = parseInt(hex, 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179 ? '#000' : '#fff';
  }

  window.ShiftEdits = { day, days, locked, range, foreground };
})();
