(() => {
  const $ = id => document.getElementById(id);
  let data = ShiftStorage.load();
  const isCurrent = () => ShiftStorage.isCurrent(data);
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  let calendarSync;
  let renderLedger;
  let formState;
  let undoBatch;
  let lastDate = ShiftEngine.key(new Date());
  let noticeTimer;
  function notify(text) {
    $('notice').textContent = text;
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3800);
  }

  function applyTheme() {
    const { theme } = data.settings;
    const dark = theme === 'dark' || (theme === 'auto' && systemDark.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#101924' : '#edf3fb';
  }
  systemDark.addEventListener('change', applyTheme);

  function commit(next, roster = false, kind = 'previous') {
    try {
      data = ShiftStorage.saveIfUnchanged(data, next, kind);
    } catch (error) {
      alert(error.message);
      return false;
    }
    calendarMode = data.settings.calendarMode;
    applyTheme();
    render();
    if (roster) calendarSync?.changed();
    return true;
  }
  let googleNotes = {};
  const noteFor = key => [data.notes[key], googleNotes[key]].filter(Boolean).join('\n');
  function combinedNotes() {
    const notes = { ...data.notes };
    Object.keys(googleNotes).forEach(key => { notes[key] = noteFor(key); });
    return notes;
  }
  function showGoogleNote(key) {
    $('googleNote').hidden = !googleNotes[key];
    $('googleNoteText').textContent = googleNotes[key] || '';
  }
  let viewDate = new Date();
  let overrideDate = null;
  let currentView = 'calendarView';
  let calendarMode = data.settings.calendarMode || 'month';
  const presets = {
    duty: { name: '당직', color: '#D35400', startHour: 9, startMinute: 0, endHour: 9, endMinute: 0, isOff: false },
    off: { name: '비번', color: '#95A5A6', startHour: 0, startMinute: 0, endHour: 0, endMinute: 0, isOff: true },
    annual: { name: '연가', color: '#16A085', startHour: 0, startMinute: 0, endHour: 0, endMinute: 0, isOff: true },
    official: { name: '공가', color: '#5E81AC', startHour: 0, startMinute: 0, endHour: 0, endMinute: 0, isOff: true },
  };
  const { escapeHTML, safeColor, moveMonth, addDays, startOfWeek, periodTitle, findPresetKey, snapshotOverrides } = ShiftWebUtils;
  const timeParts = value => { const [hour, minute] = String(value || '09:00').split(':').map(Number); return { hour: hour || 0, minute: minute || 0 }; };
  const timeValue = (hour, minute) => `${String((Number(hour) || 0) % 24).padStart(2, '0')}:${String(Number(minute) || 0).padStart(2, '0')}`;
  const previewText = value => String(value || '').trim().replace(/\s+/g, ' ');
  function isCustomChoice(value) { return value === 'custom' || value.startsWith('saved:'); }
  function handleOverrideChoice() {
    const value = $('overrideSelect').value;
    if (value.startsWith('saved:')) populateCustomFields(savedShiftById(value.slice(6)) || {});
    toggleCustomFields();
  }
  function toggleCustomFields() {
    $('customShiftFields').classList.toggle('hidden-view', !isCustomChoice($('overrideSelect').value));
  }
  function populateCustomFields(shift = {}) {
    $('customShiftName').value = shift.name || '';
    $('customStart').value = timeValue(shift.startHour ?? 9, shift.startMinute ?? 0);
    $('customEnd').value = timeValue(shift.endHour ?? 18, shift.endMinute ?? 0);
    $('customColor').value = shift.color || '#607D8B';
    $('customIsOff').checked = Boolean(shift.isOff);
  }
  function customObjectFromForm() {
    const start = timeParts($('customStart').value);
    const end = timeParts($('customEnd').value);
    return { name: $('customShiftName').value.trim() || '기타', color: safeColor($('customColor').value), startHour: start.hour, startMinute: start.minute, endHour: end.hour, endMinute: end.minute, isOff: $('customIsOff').checked, custom: true };
  }
  function upsertCustomShift(catalog, shift, id = null) {
    const normalizedId = id || `custom-${Date.now()}`;
    const saved = { ...shift, id: normalizedId, custom: true };
    const index = catalog.findIndex(item => item.id === normalizedId || item.name === saved.name);
    if (index >= 0) catalog[index] = saved;
    else catalog.push(saved);
    return saved;
  }
  function savedShiftById(id) { return data.customShifts.find(item => item.id === id); }

  function configuredPreset(key) {
    const preset = presets[key];
    if (!preset || key !== 'duty') return preset;
    const range = data.settings.shiftTimeOverrides?.[data.settings.pattern]?.[preset.name];
    return range ? { ...preset, ...range } : preset;
  }

  const todayKey = () => ShiftEngine.key(new Date());
  const fmt = date => `${date.getFullYear()}년 ${date.getMonth() + 1}월`;

  function renderToday() {
    const date = new Date();
    const key = ShiftEngine.key(date);
    const shift = ShiftEngine.shiftFor(date, data.settings, data.overrides);
    const note = previewText(noteFor(key));
    $('todayCard').innerHTML = `<span class="today-main"><span class="today-label">오늘 · ${escapeHTML(date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }))}</span><strong class="today-shift">${escapeHTML(shift.name)}</strong></span><span class="today-meta">${escapeHTML(ShiftEngine.timeRange(shift))}${data.overrides[key] !== undefined ? ' · 변경' : ''}</span>${note ? `<span class="today-note">${escapeHTML(note)}</span>` : ''}`;
  }

  function createMonthCell(date) {
    const key = ShiftEngine.key(date);
    const shift = ShiftEngine.shiftFor(date, data.settings, data.overrides);
    const holiday = HolidayEngine.eventFor(date);
    const note = previewText(noteFor(key));
    const cell = document.createElement('button');
    cell.className = 'day-cell';
    if (date.getMonth() !== viewDate.getMonth()) cell.classList.add('muted');
    if (date.getDay() === 0) cell.classList.add('sunday');
    if (date.getDay() === 6) cell.classList.add('saturday');
    if (key === todayKey()) cell.classList.add('today');
    if (holiday) cell.classList.add(holiday.type === 'holiday' ? 'holiday-cell' : 'anniversary-cell');
    cell.dataset.date = key;
    cell.setAttribute('aria-description', key + ' · ' + ShiftEngine.timeRange(shift));
    if (key === todayKey()) cell.setAttribute('aria-current', 'date');
    cell.innerHTML = `<span class="day-number">${date.getDate()}</span>${holiday ? `<span class="holiday-label ${holiday.type}">${escapeHTML(holiday.name)}</span>` : ''}<span class="shift-pill ${shift.isOff ? 'off' : ''}" style="background:${safeColor(shift.color)}">${escapeHTML(shift.name)}</span>${note ? `<span class="calendar-note">${escapeHTML(note)}</span>` : ''}${data.overrides[key] !== undefined ? '<i class="override-dot"></i>' : ''}`;
    cell.querySelector('.shift-pill').style.color = ShiftEdits.foreground(shift.color);
    cell.addEventListener('click', () => openOverride(date));
    return cell;
  }

  function createAgendaRow(date) {
    const key = ShiftEngine.key(date);
    const shift = ShiftEngine.shiftFor(date, data.settings, data.overrides);
    const holiday = HolidayEngine.eventFor(date);
    const note = previewText(noteFor(key));
    const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
    const row = document.createElement('button');
    row.className = 'agenda-row';
    if (date.getDay() === 0) row.classList.add('sunday');
    if (date.getDay() === 6) row.classList.add('saturday');
    if (holiday?.type === 'holiday') row.classList.add('holiday');
    if (key === todayKey()) row.classList.add('today');
    row.dataset.date = key;
    row.setAttribute('aria-description', key);
    if (key === todayKey()) row.setAttribute('aria-current', 'date');
    row.innerHTML = `<span class="agenda-date"><b>${date.getDate()}</b><small>${date.getMonth() + 1}월 · ${weekdays[date.getDay()]}</small></span><span class="agenda-content"><span class="agenda-shift-line"><i class="agenda-color" style="background:${safeColor(shift.color)}"></i><strong>${escapeHTML(shift.name)}</strong><small>${escapeHTML(ShiftEngine.timeRange(shift))}${data.overrides[key] !== undefined ? ' · 변경' : ''}</small></span>${holiday ? `<span class="agenda-holiday ${holiday.type}">${escapeHTML(holiday.name)}</span>` : ''}${note ? `<span class="agenda-note">${escapeHTML(note)}</span>` : ''}</span>`;
    row.addEventListener('click', () => openOverride(date));
    return row;
  }

  function renderCalendar() {
    $('monthTitle').textContent = periodTitle(viewDate, calendarMode);
    $('weekdayRow').classList.toggle('hidden-view', calendarMode !== 'month');
    document.querySelectorAll('.calendar-mode-button').forEach(button => {
      const active = button.dataset.calendarMode === calendarMode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    const grid = $('calendarGrid');
    grid.innerHTML = '';
    grid.className = calendarMode === 'month' ? 'calendar-grid' : `schedule-list ${calendarMode}-list`;
    if (calendarMode === 'week') {
      const start = startOfWeek(viewDate);
      for (let index = 0; index < 7; index += 1) grid.append(createAgendaRow(addDays(start, index)));
      return;
    }
    if (calendarMode === 'list') {
      const days = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate();
      for (let day = 1; day <= days; day += 1) grid.append(createAgendaRow(new Date(viewDate.getFullYear(), viewDate.getMonth(), day)));
      return;
    }
    const first = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1);
    const start = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1 - first.getDay());
    for (let i = 0; i < 42; i += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      grid.append(createMonthCell(date));
    }
  }

  function renderNotes() {
    const query = $('noteSearch').value.trim().toLowerCase();
    const pinnedOnly = $('onlyPinned').getAttribute('aria-pressed') === 'true';
    const entries = Object.entries(combinedNotes()).filter(([key, note]) => {
      if (!String(note).trim() || (pinnedOnly && !data.pinned[key])) return false;
      if (!query) return true;
      const date = ShiftEngine.fromKey(key);
      const shift = ShiftEngine.shiftFor(date, data.settings, data.overrides);
      return [key, fmt(date) + ' ' + date.getDate() + '일', shift.name, note].join(' ').toLowerCase().includes(query);
    }).sort(([a], [b]) => Number(!!data.pinned[b]) - Number(!!data.pinned[a]) || b.localeCompare(a));
    $('notesCount').textContent = `${entries.length}개`;
    $('notesList').innerHTML = '';
    if (!entries.length) {
      if (query || pinnedOnly) {
        $('notesList').innerHTML = '<div class="empty-card">조건에 맞는 메모가 없습니다.</div>';
        return;
      }
      $('notesList').innerHTML = '<div class="empty-card"><strong>작성한 메모가 없습니다</strong><span>달력에서 날짜를 선택해 메모를 남겨 보세요.</span></div>';
      return;
    }
    entries.forEach(([dateKey, note]) => {
      const date = ShiftEngine.fromKey(dateKey);
      const shift = ShiftEngine.shiftFor(date, data.settings, data.overrides);
      const item = document.createElement('button');
      item.className = 'note-card';
      item.innerHTML = `<span class="note-date">${date.getMonth() + 1}월 ${date.getDate()}일 · ${escapeHTML(shift.name)}</span><strong></strong><span class="note-arrow">›</span>`;
      item.querySelector('strong').textContent = note;
      item.querySelector('.note-date').prepend((data.pinned[dateKey] ? '★ ' : '') + date.getFullYear() + '년 ');
      if (googleNotes[dateKey]) item.querySelector('.note-date').append(' · Google');
      item.addEventListener('click', () => openOverride(date));
      $('notesList').append(item);
    });
  }

  let exchangeMonth;
  let copiedMonth;
  function renderExchange() {
    $('exchangeMonth').textContent = fmt(exchangeMonth);
    $('copyStatus').textContent = '';
    if (!$('rosterPanel').hidden) {
      $('rosterText').value = ShiftWebUtils.monthRoster(exchangeMonth, data.settings, data.overrides);
      $('rosterText').scrollTop = 0;
    } else {
      const key = ShiftEngine.key(exchangeMonth);
      $('pasteText').placeholder = `${key} | 10시 운동\n${key} | 장보기`;
      renderPreview();
    }
  }

  function openExchange(paste) {
    exchangeMonth = moveMonth(paste && copiedMonth ? copiedMonth : viewDate, 0);
    $('exchangeResult').textContent = '';
    $('exchangeTitle').textContent = paste ? '메모 붙여넣기' : '월별 근무표 복사';
    $('rosterPanel').hidden = paste;
    $('pastePanel').hidden = !paste;
    renderExchange();
    $('exchangeDialog').showModal();
    $('exchangeDialog').querySelector('.exchange-panel').scrollTop = 0;
  }

  function renderPreview() {
    const { changes, duplicates, error } = ShiftWebUtils.previewNotes($('pasteText').value, exchangeMonth, data.notes);
    const entries = Object.entries(changes).sort(([a], [b]) => a.localeCompare(b));
    const skipped = duplicates ? `중복 메모 ${duplicates}건을 건너뛰었습니다.` : '';
    $('pasteStatus').classList.toggle('error', Boolean(error));
    $('pasteStatus').textContent = error || (entries.length ? `저장 후 미리보기 · ${entries.length}일분${skipped ? ' · ' + skipped : ''}` : skipped);
    $('pastePreview').replaceChildren();
    for (const [key, note] of entries) {
      const row = document.createElement('p');
      row.textContent = `${key} · ${data.notes[key] ? '기존 메모에 추가' : '새 메모'}\n${note}`;
      $('pastePreview').append(row);
    }
    $('addNotes').disabled = !entries.length;
    return changes;
  }

  $('openRoster').onclick = () => openExchange(false);
  $('openPaste').onclick = () => openExchange(true);
  $('closeExchange').onclick = () => $('exchangeDialog').close();
  $('exchangeDialog').onclose = () => {
    $('rosterText').value = '';
    $('pasteText').value = '';
    $('pastePreview').replaceChildren();
  };
  function moveExchange(offset) {
    exchangeMonth = moveMonth(exchangeMonth, offset);
    renderExchange();
  }
  $('previousExchange').onclick = () => moveExchange(-1);
  $('nextExchange').onclick = () => moveExchange(1);
  $('copyRoster').onclick = async () => {
    const field = $('rosterText');
    const month = exchangeMonth;
    copiedMonth = month;
    try {
      await navigator.clipboard.writeText(field.value);
      if (exchangeMonth === month) $('copyStatus').textContent = `${fmt(month)} 근무표를 복사했습니다.`;
    } catch {
      if (exchangeMonth !== month || !$('exchangeDialog').open) return;
      field.focus();
      field.select();
      $('copyStatus').textContent = '자동 복사가 되지 않았습니다. 위에서 선택한 근무표를 직접 복사해 주세요.';
    }
  };
  $('pasteText').oninput = renderPreview;
  $('addNotes').onclick = () => {
    const changes = renderPreview();
    const count = Object.keys(changes).length;
    if (!count) return;
    const next = { ...data, notes: { ...data.notes, ...changes } };
    if (!commit(next)) return;
    $('exchangeDialog').close();
    $('exchangeResult').textContent = `${fmt(exchangeMonth)} 메모 ${count}일분을 추가했습니다.`;
    copiedMonth = null;
  };

  const won = value => `${value.toLocaleString('ko-KR')}원`;
  function durationLabel(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return [hours || !rest ? `${hours}시간` : '', rest ? `${rest}분` : ''].filter(Boolean).join(' ');
  }

  function renderPay({ pay, overtimeMinutes, nightWorkMinutes, holidayWorkDays }) {
    const year = viewDate.getFullYear();
    const closed = data.settings.closedMonths[ShiftEngine.key(viewDate).slice(0, 7)];
    $('policeRank').disabled = Boolean(closed);
    $('policeRank').value = closed?.policeRank ?? data.settings.policeRank;
    $('payTotal').textContent = pay ? won(pay.total) : '';
    $('payBreakdown').replaceChildren();
    if (!pay) {
      $('payNotice').textContent = $('policeRank').value
        ? `${year}년 수당 단가가 등록되지 않았습니다.`
        : closed ? '계급을 선택하지 않고 마감한 달입니다.' : '계급을 선택하면 이달의 예상 수당을 확인할 수 있습니다.';
      return;
    }
    $('payNotice').textContent = year === pay.rateYear
      ? `${year}년 경찰공무원 단가 기준`
      : `${year}년 단가 미등록 · ${pay.rateYear}년 단가로 계산한 참고액입니다.`;
    $('payBreakdown').innerHTML = [
      ['시간외', durationLabel(overtimeMinutes), pay.rates.overtime, pay.overtime],
      ['야간', durationLabel(nightWorkMinutes), pay.rates.night, pay.night],
      ['휴일', `${holidayWorkDays}일`, pay.rates.holiday, pay.holiday],
    ].map(([label, quantity, rate, amount]) =>
      `<div class="breakdown-row"><span>${label}<small>${quantity} × ${won(rate)}</small></span><strong>${won(amount)}</strong></div>`
    ).join('');
  }

  function renderStats() {
    const summary = ShiftLedger.summary(viewDate, data, combinedNotes());
    const closed = data.settings.closedMonths[ShiftEngine.key(viewDate).slice(0, 7)];
    renderPay(summary);
    $('statsTitle').textContent = `${fmt(viewDate)} 통계`;
    $('statsPattern').textContent = ShiftEngine.PATTERNS[closed?.pattern || data.settings.pattern].name;
    $('statsCards').innerHTML = [
      ['근무일', summary.totalDays - summary.offDays, '일'],
      ['휴무일', summary.offDays, '일'],
      ['기록 근무', summary.workHours, '시간'],
      ['메모', summary.noteCount, '개'],
    ].map(([label, value, unit]) => `<div class="stat-card"><span>${label}</span><strong>${value}<small>${unit}</small></strong></div>`).join('');
    $('allowanceCards').innerHTML = [
      ['수당용 실근무', summary.allowanceWorkHours, '시간'],
      ['기본근무', summary.regularHours, '시간'],
      ['시간외', summary.overtimeHours, '시간'],
      ['야간근무', summary.nightWorkHours, '시간'],
      ['휴일근무', summary.holidayWorkDays, '일'],
      ['교대 인정', summary.paidHandoverMinutes / 60, '시간'],
    ].map(([label, value, unit]) => `<div class="stat-card"><span>${label}</span><strong>${value}<small>${unit}</small></strong></div>`).join('');
    $('handoverDetails').hidden = !summary.handovers.length;
    $('handoverSummary').textContent = `교대 ${summary.handovers.length}회 · 기록 ${durationLabel(summary.handoverMinutes)} · 인정 ${durationLabel(summary.paidHandoverMinutes)}`;
    const dates = summary.handovers.map(({ day, type }) => `${day}일 ${type}`).join(', ');
    $('handoverDates').textContent = `${dates}. 당직 시작과 종료에 각각 30분을 더하고, 월 합계에서 1시간 미만은 수당 계산에서 제외합니다.`;
    $('officialLeaveNote').hidden = !summary.officialLeaveMinutes;
    $('officialLeaveNote').textContent = `공가로 기본근무시간에서 ${durationLabel(summary.officialLeaveMinutes)}을 차감했습니다.`;
    const holidayWarning = summary.holidayDataComplete ? '' : ` ${viewDate.getFullYear()}년 변동 공휴일은 별도로 확인해 주세요.`;
    $('allowanceNote').textContent = `근무당 휴게시간 ${summary.allowanceBreakMinutes}분을 제외하고 시간외근무는 월 합계에서 1시간 미만을 버립니다. 실제 지급액은 야간 휴게, 대체휴무, 승인 내역과 기관 예산에 따라 달라질 수 있습니다.${holidayWarning}`;
    const entries = Object.entries(summary.shiftCounts);
    if (currentView === 'statsView') renderLedger?.();
    $('shiftBreakdown').innerHTML = entries.map(([name, count]) => `<div class="breakdown-row"><span>${escapeHTML(name)}</span><strong>${count}일</strong></div>`).join('');
  }

  function render() {
    renderToday();
    renderCalendar();
    renderNotes();
    renderStats();
  }

  function showView(viewId) {
    currentView = viewId;
    if (viewId === 'statsView') renderStats();
    document.querySelectorAll('.app-view').forEach(view => view.classList.toggle('hidden-view', view.id !== viewId));
    document.querySelectorAll('.bottom-nav-item[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === viewId));
  }

  function populateSettings() {
    const patternSelect = $('patternSelect');
    patternSelect.innerHTML = '';
    Object.entries(ShiftEngine.PATTERNS).forEach(([key, pattern]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = pattern.name;
      patternSelect.append(option);
    });
    patternSelect.value = data.settings.pattern;
    $('anchorDate').value = data.settings.anchorDate;
    $('themeMode').value = data.settings.theme;
    $('allowanceBreakMinutes').value = String(data.settings.allowanceBreakMinutes || 0);
    populateAnchorOptions();
    populateShiftTimeSettings();
  }

  function populateAnchorOptions() {
    const pattern = ShiftEngine.PATTERNS[$('patternSelect').value];
    const select = $('anchorIndex');
    select.innerHTML = '';
    pattern.types.forEach((tuple, index) => {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = `${index + 1}일차 · ${tuple[0]}`;
      select.append(option);
    });
    select.value = String(data.settings.anchorIndex % pattern.types.length);
  }

  function populateShiftTimeSettings() {
    const patternKey = $('patternSelect').value;
    const pattern = ShiftEngine.PATTERNS[patternKey] || ShiftEngine.PATTERNS.threeShift;
    const configured = data.settings.shiftTimeOverrides?.[patternKey] || {};
    const container = $('shiftTimeSettings');
    const seen = new Set();
    container.innerHTML = '';
    pattern.types.forEach(tuple => {
      const [name, , startHour, startMinute, endHour, endMinute, isOff] = tuple;
      if (isOff || seen.has(name)) return;
      seen.add(name);
      const range = configured[name] || { startHour, startMinute, endHour, endMinute };
      const row = document.createElement('div');
      row.className = 'shift-time-row';
      row.dataset.shiftTimeName = name;
      const nameLabel = document.createElement('span');
      nameLabel.className = 'shift-time-name';
      nameLabel.textContent = name;
      const fields = document.createElement('div');
      fields.className = 'shift-time-fields';
      const startLabel = document.createElement('label');
      startLabel.textContent = '시작';
      const startInput = document.createElement('input');
      startInput.type = 'time';
      startInput.required = true;
      startInput.dataset.shiftTimeRole = 'start';
      startInput.setAttribute('aria-label', `${name} 시작`);
      startInput.value = timeValue(range.startHour, range.startMinute);
      startLabel.append(startInput);
      const endLabel = document.createElement('label');
      endLabel.textContent = '종료';
      const endInput = document.createElement('input');
      endInput.type = 'time';
      endInput.required = true;
      endInput.dataset.shiftTimeRole = 'end';
      endInput.setAttribute('aria-label', `${name} 종료`);
      endInput.value = timeValue(range.endHour, range.endMinute);
      endLabel.append(endInput);
      fields.append(startLabel, endLabel);
      row.append(nameLabel, fields);
      container.append(row);
    });
  }

  function collectShiftTimeSettings() {
    return Object.fromEntries([...$('shiftTimeSettings').querySelectorAll('.shift-time-row')].map(row => {
      const start = timeParts(row.querySelector('[data-shift-time-role="start"]').value);
      const end = timeParts(row.querySelector('[data-shift-time-role="end"]').value);
      return [row.dataset.shiftTimeName, {
        startHour: start.hour,
        startMinute: start.minute,
        endHour: end.hour,
        endMinute: end.minute,
      }];
    }));
  }

  function openSettings() {
    populateSettings();
    showBackupStatus();
    $('settingsDialog').showModal();
    $('settingsForm').scrollTop = 0;
  }

  function openOverride(date) {
    overrideDate = date;
    const key = ShiftEngine.key(date);
    const locked = ShiftEdits.locked(data, key);
    $('overrideTitle').textContent = fmt(date) + ' ' + date.getDate() + '일';
    const select = $('overrideSelect');
    select.innerHTML = '';
    select.append(new Option('기본 패턴', 'default'));
    Object.entries({ duty: '당직', off: '비번', annual: '연가', official: '공가' }).forEach(([value, label]) => select.append(new Option(label, value)));
    data.customShifts.forEach(shift => select.append(new Option(`★ ${shift.name}`, `saved:${shift.id}`)));
    select.append(new Option('직접 입력', 'custom'));
    const current = data.overrides[key];
    const configuredPresets = Object.fromEntries(Object.keys(presets).map(key => [key, configuredPreset(key)]));
    const presetValue = !current?.custom && findPresetKey(current, configuredPresets);
    if (typeof current === 'number') {
      const legacy = ShiftEngine.shiftFor(date, data.settings, data.overrides);
      select.value = 'custom';
      populateCustomFields(legacy);
    } else if (presetValue) {
      select.value = presetValue;
    } else if (current?.custom) {
      const saved = current.id ? savedShiftById(current.id) : null;
      select.value = saved ? `saved:${saved.id}` : 'custom';
      populateCustomFields(current);
    } else if (current) {
      select.value = 'custom';
      populateCustomFields(current);
    } else {
      select.value = 'default';
      populateCustomFields();
    }
    $('noteInput').value = data.notes[key] || '';
    $('pinNote').checked = !!data.pinned[key];
    const actual = ShiftEngine.shiftFor(date, data.settings, data.overrides);
    $('currentShift').textContent = '현재 ' + actual.name + ' · ' + ShiftEngine.timeRange(actual)
      + (locked ? ' · 마감한 달은 메모만 수정할 수 있습니다.' : '');
    select.disabled = locked;
    $('clearOverride').hidden = locked || current === undefined;
    $('customShiftFields').querySelectorAll('input').forEach(input => { input.disabled = locked; });
    formState = shiftFormState();
    showGoogleNote(key);
    toggleCustomFields();
    $('overrideDialog').showModal();
    $('overrideForm').scrollTop = 0;
  }

  function shiftFormState() {
    const value = $('overrideSelect').value;
    return JSON.stringify([value, isCustomChoice(value) ? customObjectFromForm() : null]);
  }

  function movePeriod(offset) {
    viewDate = calendarMode === 'week' ? addDays(viewDate, offset * 7) : moveMonth(viewDate, offset);
    render();
  }

  $('previousMonth').onclick = () => movePeriod(-1);
  $('nextMonth').onclick = () => movePeriod(1);
  $('todayButton').onclick = () => { viewDate = new Date(); render(); };
  $('todayCard').onclick = () => openOverride(new Date());
  $('bottomSettings').onclick = openSettings;
  $('noteSearch').oninput = renderNotes;
  $('onlyPinned').onclick = () => {
    $('onlyPinned').setAttribute('aria-pressed', String($('onlyPinned').getAttribute('aria-pressed') !== 'true'));
    renderNotes();
  };
  ShiftStats.policeRanks.forEach(rank => $('policeRank').append(new Option(rank, rank)));
  $('policeRank').onchange = () => {
    if ($('policeRank').disabled) return;
    const settings = { ...data.settings, policeRank: $('policeRank').value };
    if (!commit({ ...data, settings })) renderStats();
  };
  $('patternSelect').onchange = () => { populateAnchorOptions(); populateShiftTimeSettings(); };
  $('overrideSelect').onchange = handleOverrideChoice;
  document.querySelectorAll('.calendar-mode-button').forEach(button => button.addEventListener('click', () => {
    if (calendarMode === button.dataset.calendarMode) return;
    commit({ ...data, settings: { ...data.settings, calendarMode: button.dataset.calendarMode } }, false, 'preference');
  }));
  document.querySelectorAll('.bottom-nav-item[data-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));

  $('settingsForm').addEventListener('submit', event => {
    if (event.submitter?.id !== 'saveSettings') return;
    const pattern = $('patternSelect').value;
    const settings = {
      ...data.settings,
      theme: $('themeMode').value,
      pattern,
      anchorDate: $('anchorDate').value,
      anchorIndex: Number($('anchorIndex').value),
      allowanceBreakMinutes: Number($('allowanceBreakMinutes').value) || 0,
      shiftTimeOverrides: {
        ...(data.settings.shiftTimeOverrides || {}),
        [pattern]: collectShiftTimeSettings(),
      },
    };
    const previous = data.settings;
    const timeChanged = pattern !== previous.pattern || Object.entries(settings.shiftTimeOverrides[pattern]).some(([name, time]) => {
      const tuple = ShiftEngine.PATTERNS[pattern].types.find(item => item[0] === name);
      const saved = previous.shiftTimeOverrides[pattern]?.[name];
      const old = saved ? [saved.startHour, saved.startMinute, saved.endHour, saved.endMinute] : tuple.slice(2, 6);
      return old[0] !== time.startHour || old[1] !== time.startMinute || old[2] % 24 !== time.endHour || old[3] !== time.endMinute;
    });
    const rosterChanged = timeChanged || previous.anchorDate !== settings.anchorDate || previous.anchorIndex !== settings.anchorIndex;
    if (!timeChanged) settings.shiftTimeOverrides = previous.shiftTimeOverrides;
    const overrides = rosterChanged ? snapshotOverrides(data.overrides, previous, ShiftEngine) : data.overrides;
    if (!commit({ ...data, settings, overrides }, rosterChanged)) event.preventDefault();
  });

  $('overrideForm').addEventListener('submit', event => {
    if (event.submitter?.id !== 'saveOverride' || !overrideDate) return;
    const key = ShiftEngine.key(overrideDate);
    const selected = $('overrideSelect').value;
    const customShifts = [...data.customShifts];
    let shift;
    if (!ShiftEdits.locked(data, key) && formState !== shiftFormState()) {
      if (selected === 'default') shift = null;
      else if (presets[selected]) shift = { ...configuredPreset(selected), custom: false };
      else {
        const existing = selected.startsWith('saved:') ? savedShiftById(selected.slice(6)) : null;
        shift = upsertCustomShift(customShifts, customObjectFromForm(), existing?.id || null);
      }
    }
    const note = $('noteInput').value;
    const pin = $('pinNote').checked && !!(note.trim() || googleNotes[key]);
    const next = ShiftEdits.day({ ...data, customShifts }, key, { note, pin, shift });
    if (!commit(next, shift !== undefined)) event.preventDefault();
  });

  $('clearOverride').onclick = () => {
    if (!overrideDate) return;
    const key = ShiftEngine.key(overrideDate);
    if (ShiftEdits.locked(data, key)) return;
    if ($('noteInput').value !== (data.notes[key] || '') || $('pinNote').checked !== !!data.pinned[key]) {
      $('overrideSelect').value = 'default';
      toggleCustomFields();
      $('saveOverride').click();
      return;
    }
    if (!commit(ShiftEdits.range(data, key, key, null), true)) return;
    $('overrideDialog').close();
  };

  function showBackupStatus() {
    const at = ShiftStorage.lastExport();
    const last = at ? '마지막 내보내기 · ' + new Date(at).toLocaleDateString('ko-KR') : '아직 내보낸 기록이 없습니다.';
    const due = Date.now() - at > 30 * 86400000;
    const status = last + (due ? ' 파일로 백업해 두세요.' : '');
    $('backupAlert').textContent = status;
    $('backupStatus').textContent = status;
  }
  function describe(value) {
    const count = obj => Object.keys(obj).length;
    return ShiftEngine.PATTERNS[value.settings.pattern].name + ' · 기준일 ' + value.settings.anchorDate +
      '\n개별 근무 ' + count(value.overrides) + '일 · 메모 ' + count(value.notes) + '일 · 마감 ' +
      count(value.settings.closedMonths) + '개월 · 지급 기록 ' + count(value.settings.actuals) + '개월';
  }
  let restoreTarget;
  function previewRestore(next, label) {
    if (!isCurrent()) return alert('기록을 확인할 수 없습니다. 새로고침 후 다시 시도해 주세요.');
    restoreTarget = next;
    const replaced = Object.keys(data.notes).filter(key => data.notes[key] !== next.notes[key]).length;
    const shifts = Object.keys(data.overrides).filter(key =>
      JSON.stringify(data.overrides[key]) !== JSON.stringify(next.overrides[key])).length;
    $('restoreDetails').textContent = '현재 기록\n' + describe(data) + '\n\n' + label + '\n' + describe(next) +
      '\n\n바뀌거나 사라지는 기존 메모 ' + replaced + '일 · 개별 근무 ' + shifts + '일';
    $('restoreDialog').showModal();
  }
  $('openHistory').onclick = () => {
    showBackupStatus();
    $('historyList').replaceChildren();
    for (const [key, label] of [['previous', '직전 저장 전'], ['batch', '일괄 변경 직전'], ['restore', '복원 직전']]) {
      const entry = ShiftStorage.snapshot(key);
      if (!entry) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary-button';
      button.textContent = label + ' · ' + new Date(entry.at).toLocaleString('ko-KR');
      button.onclick = () => previewRestore(entry.data, button.textContent);
      $('historyList').append(button);
    }
    if (!$('historyList').childElementCount) $('historyList').textContent = '이전 기록이 없습니다.';
    $('historyDialog').showModal();
  };
  $('closeHistory').onclick = () => $('historyDialog').close();
  $('exportButton').onclick = () => {
    if (!isCurrent()) return alert('현재 기록이 최신 상태가 아닙니다. 새로고침 후 내보내 주세요.');
    ShiftStorage.exportData(data);
    showBackupStatus();
  };
  $('pickFile').onclick = () => $('importInput').click();
  $('importInput').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) ShiftStorage.importData(file, next => {
      if ($('historyDialog').open) previewRestore(next, file.name);
    });
  };
  $('cancelRestore').onclick = () => $('restoreDialog').close();
  $('restoreDialog').onclose = () => { restoreTarget = null; };
  $('applyRestore').onclick = () => {
    if (!restoreTarget || !commit(restoreTarget, false, 'restore')) return;
    undoBatch = null;
    calendarSync.stop('백업을 복원했습니다. 새 근무표를 확인한 뒤 다시 연결해 주세요.');
    for (const id of ['restoreDialog', 'historyDialog', 'settingsDialog']) $(id).close();
    notify('복원했습니다. Google 연동은 다시 연결해 주세요.');
  };

  function batchChoice() {
    const value = $('batchShift').value;
    if (value === 'default') return null;
    if (value.startsWith('saved:')) return savedShiftById(value.slice(6));
    return { ...configuredPreset(value), custom: false };
  }
  function batchPreview() {
    try {
      const keys = ShiftEdits.days(data, $('batchFrom').value, $('batchTo').value);
      const existing = keys.filter(key => data.overrides[key] !== undefined);
      const shift = batchChoice();
      const text = shift ? shift.name + (shift.isOff ? '' : ' · ' + ShiftEngine.timeRange(shift)) : '기본 패턴으로 복귀';
      $('batchPreview').textContent = keys.length + '일 · ' + text + '\n기존 개별 근무 ' + existing.length + '일을 덮어씁니다.';
      $('applyBatch').disabled = false;
      return keys;
    } catch (error) {
      $('batchPreview').textContent = error.message;
      $('applyBatch').disabled = true;
      return null;
    }
  }
  $('openBatch').onclick = () => {
    $('batchFrom').value = $('batchTo').value = ShiftEngine.key(viewDate);
    const select = $('batchShift');
    select.replaceChildren();
    Object.entries(presets).forEach(([key, shift]) => select.append(new Option(shift.name, key)));
    data.customShifts.forEach(shift => select.append(new Option('★ ' + shift.name, 'saved:' + shift.id)));
    select.append(new Option('기본 패턴으로 복귀', 'default'));
    $('undoBatch').hidden = !undoBatch;
    batchPreview();
    $('batchDialog').showModal();
  };
  $('batchForm').oninput = batchPreview;
  $('closeBatch').onclick = () => $('batchDialog').close();
  $('batchForm').onsubmit = event => {
    event.preventDefault();
    const keys = batchPreview();
    if (!keys || !confirm(keys[0] + ' ~ ' + keys.at(-1) + '\n' + $('batchPreview').textContent + '\n변경하시겠어요?')) return;
    const before = data.overrides;
    const next = ShiftEdits.range(data, keys[0], keys.at(-1), batchChoice());
    if (!commit(next, true, 'batch')) return;
    undoBatch = { before, after: data.overrides, keys };
    $('undoBatch').hidden = false;
    $('batchPreview').textContent = keys.length + '일을 변경했습니다. 아래에서 취소할 수 있습니다.';
  };
  $('undoBatch').onclick = () => {
    if (!undoBatch) return;
    const { keys, before, after } = undoBatch;
    if (keys.some(key => ShiftEdits.locked(data, key) || JSON.stringify(after[key]) !== JSON.stringify(data.overrides[key]))) {
      return alert('변경한 날짜에 새 근무나 마감 기록이 있어 취소할 수 없습니다.');
    }
    if (!confirm(keys[0] + ' ~ ' + keys.at(-1) + ' 일괄 변경을 취소하시겠어요?')) return;
    const overrides = { ...data.overrides };
    for (const key of keys) {
      if (before[key] === undefined) delete overrides[key];
      else overrides[key] = before[key];
    }
    if (!commit({ ...data, overrides }, true)) return;
    undoBatch = null;
    $('undoBatch').hidden = true;
    $('batchPreview').textContent = '일괄 변경을 취소했습니다.';
  };

  function refreshDate() {
    const key = todayKey();
    if (key === lastDate) return;
    if (ShiftEngine.key(viewDate) === lastDate && currentView === 'calendarView') viewDate = new Date();
    lastDate = key;
    render();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDate(); });
  window.addEventListener('pageshow', refreshDate);
  window.addEventListener('focus', refreshDate);
  function atMidnight() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    setTimeout(() => { refreshDate(); atMidnight(); }, next - now + 100);
  }
  atMidnight();
  window.addEventListener('storage', event => {
    if ((event.key === ShiftStorage.key || event.key === null) && !isCurrent()) {
      notify('다른 탭에서 변경했습니다. 새로고침 후 사용해 주세요.');
    }
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  applyTheme();
  renderLedger = ShiftLedger.setup({
    getData: () => data, getDate: () => viewDate, commit,
    move: offset => { viewDate = moveMonth(viewDate, offset); render(); },
  });
  calendarSync = ShiftCalendarUI.setup(() => data, notes => {
    googleNotes = notes;
    if (overrideDate && $('overrideDialog').open) showGoogleNote(ShiftEngine.key(overrideDate));
    render();
  }, isCurrent);
  render();
  showView(currentView);
})();
