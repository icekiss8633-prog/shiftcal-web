(() => {
  const engine = window.ShiftEngine;
  const stats = window.ShiftStats;
  const monthKey = date => engine.key(date).slice(0, 7);
  const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
  const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
  const hours = minutes => Math.round(minutes / 6) / 10;
  const actualFields = [
    { key: 'overtime', id: 'actualOvertime', label: '시간외', max: 744, step: 0.01, unit: '시간' },
    { key: 'night', id: 'actualNight', label: '야간', max: 744, step: 0.01, unit: '시간' },
    { key: 'holiday', id: 'actualHoliday', label: '휴일', max: 31, step: 1, unit: '일' },
    { key: 'total', id: 'actualTotal', label: '세전 합계', max: 999999999, step: 1, unit: '원' },
  ];

  function check(valid) {
    if (!valid) throw new Error('마감 내역이나 지급 기록의 형식을 확인해 주세요.');
  }

  function number(value, max, step = 1) {
    check(Number.isFinite(value) && value >= 0 && value <= max &&
      Math.abs(value / step - Math.round(value / step)) < 1e-7);
    return value;
  }

  function mapRecords(source, keyPattern, normalizeEntry) {
    if (source === undefined) return {};
    check(isRecord(source));
    return Object.fromEntries(Object.entries(source).map(([key, value]) => {
      check(keyPattern.test(key));
      return [key, normalizeEntry(value, key)];
    }));
  }

  function cleanActual(value) {
    check(isRecord(value));
    return Object.fromEntries(actualFields.map(({ key, max, step }) => [
      key, value[key] === null ? null : number(value[key], max, step),
    ]));
  }

  function cleanPay(pay) {
    if (pay === null) return null;
    check(isRecord(pay) && isRecord(pay.rates));
    const result = { rateYear: number(pay.rateYear, 9999), rates: {} };
    for (const key of ['overtime', 'night', 'holiday']) {
      result.rates[key] = number(pay.rates[key], 99999999);
      result[key] = number(pay[key], 999999999);
    }
    result.total = result.overtime + result.night + result.holiday;
    check(pay.total === result.total);
    return result;
  }

  // Keep closed figures independent of later changes to policy, rates, rank or the preceding month's last day.
  function cleanSnapshot(value, key, normalizeShift) {
    check(isRecord(value) && isRecord(value.shifts) && isRecord(value.summary));
    const { pattern, policeRank, summary: raw } = value;
    check(typeof pattern === 'string' && Object.hasOwn(engine.PATTERNS, pattern));
    check(policeRank === '' || stats.policeRanks.includes(policeRank));
    const date = engine.fromKey(key + '-01');
    const totalDays = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    check(raw.totalDays === totalDays && Object.keys(value.shifts).length === totalDays);
    const shifts = {};
    const counts = Object.create(null);
    let offDays = 0;
    for (let day = 1; day <= totalDays; day++) {
      date.setDate(day);
      const dayKey = engine.key(date);
      const shift = normalizeShift(value.shifts[dayKey]);
      check(shift);
      shifts[dayKey] = shift;
      counts[shift.name] = (counts[shift.name] || 0) + 1;
      if (shift.isOff) offDays++;
    }
    check(Array.isArray(raw.handovers) && raw.handovers.length <= totalDays);
    const handovers = raw.handovers.map(({ day, type }, i) => {
      check(type === '시작' || type === '종료');
      check(day > (i === 0 ? 0 : raw.handovers[i - 1].day));
      return { day: number(day, totalDays), type };
    });
    const result = {
      totalDays, handovers, offDays, shiftCounts: counts, noteCount: 0,
      nightDays: number(raw.nightDays, totalDays),
      holidayWorkDays: number(raw.holidayWorkDays, totalDays),
      holidayDataComplete: raw.holidayDataComplete === true,
      allowanceBreakMinutes: number(raw.allowanceBreakMinutes, 1440),
      pay: cleanPay(raw.pay),
    };
    for (const field of ['work', 'allowanceWork', 'regular', 'overtime', 'nightWork']) {
      const minutes = number(raw[field + 'Minutes'], 50000);
      result[field + 'Minutes'] = minutes;
      result[field + 'Hours'] = hours(minutes);
    }
    for (const field of ['handoverMinutes', 'paidHandoverMinutes', 'officialLeaveMinutes']) {
      result[field] = number(raw[field], 50000);
    }
    return { pattern, policeRank, shifts, summary: result };
  }

  function normalize(source, normalizeShift) {
    return {
      closedMonths: mapRecords(source.closedMonths, monthPattern, (value, key) => cleanSnapshot(value, key, normalizeShift)),
      actuals: mapRecords(source.actuals, monthPattern, cleanActual),
      leaveBudgets: mapRecords(source.leaveBudgets, /^[1-9]\d{3}$/, value => number(value, 366, 0.5)),
    };
  }

  function summary(date, data, notes = data.notes || {}) {
    const key = monthKey(date);
    const snapshot = data.settings.closedMonths?.[key];
    if (!snapshot) return stats.monthSummary(date, data.settings, data.overrides, notes);
    const noteCount = Object.entries(notes).filter(([day, note]) => day.startsWith(key + '-') && String(note).trim()).length;
    return { ...snapshot.summary, noteCount };
  }

  function withSettings(data, changes) {
    return { ...data, settings: { ...data.settings, ...changes } };
  }

  function toggleMonth(date, data) {
    const key = monthKey(date);
    const { pattern, policeRank = '' } = data.settings;
    const closedMonths = { ...data.settings.closedMonths };
    if (closedMonths[key]) {
      delete closedMonths[key];
    } else {
      const shifts = {};
      const report = summary(date, data, {});
      for (let day = 1; day <= report.totalDays; day++) {
        const current = new Date(date.getFullYear(), date.getMonth(), day);
        shifts[engine.key(current)] = { ...engine.shiftFor(current, data.settings, data.overrides) };
      }
      closedMonths[key] = { pattern, policeRank, shifts, summary: report };
    }
    return withSettings(data, { closedMonths });
  }

  function annual(year, data, today = new Date()) {
    const result = {
      workMinutes: 0, overtimeMinutes: 0, closed: 0, estimate: 0, estimateMonths: 0,
      amount: 0, amountMonths: 0, comparableMonths: 0, difference: 0, leaveUsed: 0, leavePlanned: 0,
      leaveBudget: data.settings.leaveBudgets?.[year] ?? null,
    };
    const cutoff = engine.key(today);
    for (let m = 0; m < 12; m++) {
      const date = new Date(year, m, 1);
      const key = monthKey(date);
      const closed = data.settings.closedMonths?.[key];
      if (closed) result.closed++;
      const report = summary(date, data, {});
      result.workMinutes += report.workMinutes;
      result.overtimeMinutes += report.overtimeMinutes;
      if (report.pay) {
        result.estimate += report.pay.total;
        result.estimateMonths++;
      }
      const actual = data.settings.actuals?.[key];
      if (actual?.total != null && key <= cutoff.slice(0, 7)) {
        result.amount += actual.total;
        result.amountMonths++;
        if (report.pay) {
          result.comparableMonths++;
          result.difference += actual.total - report.pay.total;
        }
      }
      for (let day = 1; day <= report.totalDays; day++) {
        date.setDate(day);
        const dayKey = engine.key(date);
        const shift = closed ? closed.shifts[dayKey] : engine.shiftFor(date, data.settings, data.overrides);
        if (shift.isOff && shift.name === '연가') {
          if (dayKey <= cutoff) result.leaveUsed++;
          else result.leavePlanned++;
        }
      }
    }
    return result;
  }

  const formatted = (value, unit) => value == null ? '—' : value.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + unit;
  const won = amount => formatted(amount, '원');

  function difference(actual, estimate, unit) {
    if (actual == null || estimate == null) return '—';
    const diff = Math.round((actual - estimate) * 100) / 100;
    return (diff > 0 ? '+' : '') + formatted(diff, unit);
  }

  function setup({ getData, getDate, commit, move }) {
    const $ = id => document.getElementById(id);
    // Only fixed field descriptors go into HTML. Keep these inputs mounted through background syncs.
    $('ledgerNav').innerHTML = `
      <button type="button" id="ledgerPrev" class="secondary-button">‹ 이전 달</button>
      <button type="button" id="ledgerClose" class="secondary-button"></button>
      <button type="button" id="ledgerNext" class="secondary-button">다음 달 ›</button>`;
    $('ledgerPanel').innerHTML = `
      <details class="breakdown-card" id="actualSection">
        <summary>실제 지급 내역 비교 <span id="actualDifference"></span></summary>
        <p>급여명세서에 나온 값만 입력하세요. 차이는 실제 지급 내역에서 예상치를 뺀 값입니다.</p>
        <form id="actualForm">
          <div class="ledger-line" aria-hidden="true"><span>항목</span><span>예상</span><span>실제 지급</span><span>차이</span></div>
          ${actualFields.map(({ id, label, max, step, unit }) => `
            <div class="ledger-line">
              <label for="${id}">${label}<small>(${unit})</small></label>
              <span id="${id}Estimate"></span>
              <input id="${id}" type="number" min="0" max="${max}" step="${step}" inputmode="${step < 1 ? 'decimal' : 'numeric'}" aria-label="${label} 실제 지급 (${unit})">
              <strong id="${id}Delta"></strong>
            </div>`).join('')}
          <div class="ledger-actions"><span role="status" id="actualStatus"></span>
            <button type="submit" id="saveActual" class="primary-button">지급 내역 저장</button>
          </div>
        </form>
      </details>`;
    $('ledgerAnnual').innerHTML = `
      <section class="breakdown-card">
        <h3 id="leaveHeading"></h3>
        <strong id="leaveBalance"></strong>
        <p id="leaveDetail"></p>
        <form id="leaveForm" class="ledger-actions">
          <label for="leaveBudget">총 연가 (일)</label>
          <input id="leaveBudget" type="number" min="0" max="366" step="0.5" inputmode="decimal">
          <button type="submit" id="saveLeave" class="primary-button">저장</button>
        </form>
        <span role="status" id="leaveStatus"></span>
      </section>
      <section class="breakdown-card">
        <h3 id="annualHeading"></h3>
        <div class="breakdown-row"><span>근무시간</span><strong id="annualWork"></strong></div>
        <div class="breakdown-row"><span>시간외근무</span><strong id="annualOvertime"></strong></div>
        <div class="breakdown-row"><span>예상 수당</span><strong id="annualExpected"></strong></div>
        <div class="breakdown-row"><span>누적 지급액</span><strong id="annualActual"></strong></div>
        <div class="breakdown-row"><span>예상 대비 차이</span><strong id="annualDifference"></strong></div>
        <p id="annualNote"></p>
      </section>`;

    $('ledgerPrev').onclick = () => move(-1);
    $('ledgerNext').onclick = () => move(1);
    $('ledgerClose').onclick = () => {
      const date = getDate();
      const data = getData();
      const key = monthKey(date);
      const closed = Boolean(data.settings.closedMonths?.[key]);
      const label = date.getFullYear() + '년 ' + (date.getMonth() + 1) + '월';
      if (!closed && key > monthKey(new Date())) return;
      const question = closed
        ? `${label} 마감을 해제할까요? 현재 근무 설정과 계급으로 다시 계산하므로 근무표와 예상 수당이 달라질 수 있습니다. 날짜별 변경, 메모, 실제 지급 내역은 유지됩니다.`
        : `${label}을 마감할까요? 이달의 근무표와 계급, 예상 수당을 현재 값으로 고정합니다. 마감 후에도 메모와 실제 지급 내역은 수정할 수 있습니다.`;
      if (window.confirm(question)) commit(toggleMonth(date, data), closed);
    };

    $('actualForm').oninput = () => { $('actualStatus').textContent = '저장 전'; };
    $('actualForm').onsubmit = event => {
      event.preventDefault();
      const data = getData();
      const key = monthKey(getDate());
      const actuals = { ...data.settings.actuals };
      const record = {};
      for (const { key: field, id } of actualFields) {
        record[field] = $(id).value === '' ? null : Number($(id).value);
      }
      if (Object.values(record).every(value => value === null)) {
        if (!actuals[key]) return;
        if (!window.confirm('이달의 실제 지급 내역을 지울까요?')) return;
        delete actuals[key];
      } else {
        actuals[key] = cleanActual(record);
      }
      if (commit(withSettings(data, { actuals }), false)) {
        $('actualStatus').textContent = actuals[key] ? '저장했습니다.' : '삭제했습니다.';
      }
    };
    $('leaveForm').oninput = () => { $('leaveStatus').textContent = ''; };
    $('leaveForm').onsubmit = event => {
      event.preventDefault();
      const data = getData();
      const leaveBudgets = { ...data.settings.leaveBudgets };
      const year = getDate().getFullYear();
      if ($('leaveBudget').value === '') {
        if (!(year in leaveBudgets) || !window.confirm(year + '년 총 연가 설정을 지울까요? 연가 기록은 유지됩니다.')) return;
        delete leaveBudgets[year];
      } else {
        leaveBudgets[year] = number(Number($('leaveBudget').value), 366, 0.5);
      }
      if (commit(withSettings(data, { leaveBudgets }), false)) $('leaveStatus').textContent = '저장했습니다.';
    };

    let shownActual;
    let shownBudget;
    function renderActual(key, report, actual) {
      const record = key + JSON.stringify(actual);
      const estimates = {
        overtime: report.overtimeMinutes / 60,
        night: report.nightWorkMinutes / 60,
        holiday: report.holidayWorkDays,
        total: report.pay?.total,
      };
      for (const { key: field, id } of actualFields) {
        if (record !== shownActual) $(id).value = String(actual?.[field] ?? '');
        $(id + 'Estimate').textContent = formatted(estimates[field], '');
        $(id + 'Delta').textContent = difference(actual?.[field], estimates[field], '');
      }
      if (record !== shownActual) $('actualStatus').textContent = '';
      shownActual = record;
      $('actualDifference').textContent = !actual ? '입력하기' :
        actual.total != null && report.pay ? difference(actual.total, report.pay.total, '원') : '입력 완료';
    }

    function renderAnnual(year, totals) {
      const { leaveBudget, leaveUsed, leavePlanned, estimateMonths, amountMonths, comparableMonths } = totals;
      const budgetKey = year + ':' + leaveBudget;
      if (shownBudget !== budgetKey) {
        $('leaveBudget').value = String(leaveBudget ?? '');
        $('leaveStatus').textContent = '';
        shownBudget = budgetKey;
      }
      $('leaveHeading').textContent = year + '년 연가';
      $('leaveBalance').textContent = `사용 ${leaveUsed}일 · 예정 ${leavePlanned}일`;
      $('leaveDetail').textContent = leaveBudget == null
        ? '총 연가를 입력하면 잔여일을 확인할 수 있습니다.'
        : `총 ${leaveBudget}일 중 ${leaveBudget - leaveUsed}일 남았습니다. 예정된 연가를 빼면 ${leaveBudget - leaveUsed - leavePlanned}일입니다.`;
      $('annualHeading').textContent = year + '년 근무와 수당 · 세전';
      $('annualWork').textContent = formatted(hours(totals.workMinutes), '시간');
      $('annualOvertime').textContent = formatted(hours(totals.overtimeMinutes), '시간');
      $('annualExpected').textContent = estimateMonths ? won(totals.estimate) + ` (${estimateMonths}개월)` : '계산 내역 없음';
      $('annualActual').textContent = amountMonths ? won(totals.amount) + ` (${amountMonths}개월)` : '입력 내역 없음';
      $('annualDifference').textContent = comparableMonths
        ? difference(totals.difference, 0, '원') + ` (${comparableMonths}개월)` : '비교 내역 없음';
      $('annualNote').textContent = `마감 ${totals.closed}개월 · 근무시간과 예상 수당은 1~12월 근무표 기준입니다. 이번 달까지 입력한 지급액을 합산하고, 예상액과 지급액이 모두 있는 달만 비교합니다.` +
        (year === 2027 && estimateMonths ? ' 예상 수당은 2026년 단가로 계산한 참고액입니다.' : '');
    }

    return function render() {
      const date = getDate();
      const key = monthKey(date);
      const data = getData();
      const closed = data.settings.closedMonths?.[key];
      $('ledgerClose').disabled = !closed && key > monthKey(new Date());
      $('ledgerClose').textContent = closed ? '마감 완료 · 해제' : $('ledgerClose').disabled ? '마감 전' : '이달 마감';
      renderActual(key, summary(date, data, {}), data.settings.actuals?.[key]);
      renderAnnual(date.getFullYear(), annual(date.getFullYear(), data));
    };
  }
  window.ShiftLedger = { normalize, summary, toggleMonth, annual, setup };
})();
