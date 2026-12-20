const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync('shift-engine.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('holiday-engine.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('stats-engine.js', 'utf8'), context);
const E = context.window.ShiftEngine;
const stats = context.window.ShiftStats;

const settings = { pattern: 'threeShift', anchorDate: '2026-07-29', anchorIndex: 0, allowanceBreakMinutes: 30 };
const result = stats.monthSummary(new Date(2026, 6, 1), settings, { '2026-07-30': 0 }, { '2026-07-29': '인수인계', '2026-08-01': '다음 달 메모' });
assert.strictEqual(result.totalDays, 31);
assert.strictEqual(result.noteCount, 1);
assert.strictEqual(result.shiftCounts['주간'], 11);
assert.strictEqual(result.shiftCounts['야간'], 9);
assert.strictEqual(result.offDays, 11);
assert.strictEqual(result.nightDays, 9);
assert.ok(result.workHours > 0);
assert.strictEqual(result.regularHours, 176);
assert.strictEqual(result.allowanceWorkMinutes, result.workMinutes - (result.totalDays - result.offDays) * 30);
assert.ok(result.nightWorkHours > 0);
assert.ok(result.holidayWorkDays >= 0);
assert.ok(result.overtimeHours >= 0);

const overnight = { name: '야간', startHour: 20, startMinute: 0, endHour: 8, endMinute: 0, isOff: false };
const fullHoliday = { name: '휴일근무', startHour: 9, startMinute: 0, endHour: 18, endMinute: 0, isOff: false };
const partialHoliday = { ...fullHoliday, endHour: 17 };
assert.strictEqual(stats.nightMinutesForShift(new Date(2026, 6, 4), overnight), 8 * 60);
assert.strictEqual(stats.isHolidayPayDate(new Date(2026, 6, 4)), true);
assert.strictEqual(stats.coversHolidayWindow(new Date(2026, 6, 4), fullHoliday), true);
assert.strictEqual(stats.coversHolidayWindow(new Date(2026, 6, 4), partialHoliday), false);
assert.strictEqual(stats.calculateOvertimeMinutes(200 * 60, 160 * 60, 1), 32 * 60);
const leaveSettings = { pattern: 'threeShift', anchorDate: '2026-07-04', anchorIndex: 0, allowanceBreakMinutes: 0 };
const annualLeave = { name: '연가', startHour: 0, startMinute: 0, endHour: 0, endMinute: 0, isOff: true };
assert.strictEqual(
  stats.regularMinutesForMonth(new Date(2026, 6, 1), leaveSettings, { '2026-07-04': annualLeave }),
  168 * 60,
  'the app treats a full-day leave override as eight paid hours even on a weekend',
);

const dutySettings = {
  pattern: 'twentyFourFortyEight',
  anchorDate: '2026-07-04',
  anchorIndex: 0,
  allowanceBreakMinutes: 0,
  shiftTimeOverrides: {
    twentyFourFortyEight: {
      '당직': { startHour: 9, startMinute: 0, endHour: 2, endMinute: 0 },
    },
  },
};
const configuredDuty = E.shiftFor(new Date(2026, 6, 4), dutySettings);
assert.strictEqual(E.timeRange(configuredDuty), '09:00 ~ 다음 날 02:00');
assert.strictEqual(stats.durationMinutes(configuredDuty), 17 * 60);
assert.strictEqual(stats.nightMinutesForShift(new Date(2026, 6, 4), configuredDuty), 4 * 60);

const february2027 = stats.monthSummary(new Date(2027, 1, 1), settings);
assert.strictEqual(february2027.regularHours, 144);
assert.strictEqual(february2027.holidayDataComplete, true);
const february2028 = stats.monthSummary(new Date(2028, 1, 1), settings);
assert.strictEqual(february2028.holidayDataComplete, false);

const december = new Date(2026, 11, 1);
const roster = {
  pattern: 'fiveDutyFiveOff', anchorDate: '2026-12-02', anchorIndex: 0, policeRank: '경위',
  shiftTimeOverrides: { fiveDutyFiveOff: dutySettings.shiftTimeOverrides.twentyFourFortyEight },
};
const officialLeave = { ...annualLeave, name: '공가' };
const november = new Date(2026, 10, 1);
assert.strictEqual(stats.regularMinutesForMonth(november, roster, { '2026-11-22': officialLeave }), (168 - 8) * 60);
assert.strictEqual(stats.regularMinutesForMonth(december, roster, { '2026-12-25': officialLeave }), (176 - 17) * 60);
assert.strictEqual(stats.regularMinutesForMonth(december, roster, { '2026-12-02': annualLeave }), (176 - 8) * 60);
assert.strictEqual(stats.regularMinutesForMonth(december, roster, { '2026-12-07': officialLeave }), 176 * 60);
assert.strictEqual(result.handoverMinutes, 0);
assert.strictEqual(result.pay, null);
const base = stats.monthSummary(december, roster);
assert.deepStrictEqual(Array.from(base.handovers, event => event.day), [2, 7, 12, 17, 22, 27]);
assert.strictEqual(base.handoverMinutes, 180);
assert.strictEqual(base.workHours, 258);
assert.strictEqual(base.offDays, 16);
assert.strictEqual(base.overtimeHours, 34);
assert.strictEqual(base.nightWorkHours, 60);
assert.strictEqual(base.holidayWorkDays, 6);
assert.strictEqual(base.pay.total, 34 * 13779 + 60 * 4593 + 6 * 110763);
const shortened = stats.monthSummary(december, roster, { '2026-12-02': officialLeave, '2026-12-03': officialLeave });
assert.deepStrictEqual(Array.from(shortened.handovers, event => event.day), [4, 7, 12, 17, 22, 27]);
assert.strictEqual(shortened.regularHours, 142);
assert.strictEqual(shortened.workHours, 224);
assert.strictEqual(shortened.overtimeHours, base.overtimeHours);
for (const leave of [annualLeave, officialLeave]) {
  const split = stats.monthSummary(december, roster, { '2026-12-04': leave });
  assert.deepStrictEqual(Array.from(split.handovers, event => event.day), [2, 4, 5, 7, 12, 17, 22, 27]);
  assert.strictEqual(split.handoverMinutes, 240);
}

// A continuing run earns no new start on the 1st. Two separate half-hours must not combine.
const partial = stats.monthSummary(december, roster, {
  '2026-11-30': configuredDuty, '2026-12-01': { ...configuredDuty, endMinute: 30 },
});
assert.strictEqual(partial.handoverMinutes, 150);
assert.strictEqual(partial.paidHandoverMinutes, 120);
assert.strictEqual(partial.workHours, 275);
assert.strictEqual(partial.allowanceWorkHours, 274.5);
assert.strictEqual(partial.overtimeHours, 50);
assert.strictEqual(partial.pay.overtime, 50 * 13779);
assert.strictEqual(partial.pay.night, Math.floor(64.5 * 4593));
const january = stats.monthSummary(new Date(2027, 0, 1), roster, { '2026-12-31': configuredDuty, '2027-01-01': annualLeave });
assert.strictEqual(january.handovers[0].day, 1);
assert.strictEqual(january.handovers[0].type, '종료');
assert.strictEqual(january.pay.rateYear, 2026);
assert.strictEqual(stats.monthSummary(new Date(2025, 11, 1), roster).pay, null);
assert.strictEqual(stats.monthSummary(december, { ...roster, policeRank: 'constructor' }).pay, null);
for (const [policeRank, ot, night, holiday] of [
  ['순경', 11175, 3725, 89830], ['경장', 12584, 4195, 101153], ['경사', 12934, 4311, 103969],
  ['경위', 13779, 4593, 110763], ['경감', 15082, 5027, 121237], ['경정', 16960, 5653, 136331],
]) {
  const { pay } = stats.monthSummary(december, { ...roster, policeRank });
  assert.strictEqual(pay.total, 34 * ot + 60 * night + 6 * holiday);
}
console.log('monthly stats contract: PASS');
