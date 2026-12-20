const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync('shift-engine.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('app-utils.js', 'utf8'), context);

const E = context.window.ShiftEngine;
const U = context.window.ShiftWebUtils;
const july = new Date(2026, 6, 31);
const august = U.moveMonth(july, 1);
const september = U.moveMonth(august, 1);
assert.strictEqual(E.key(august), '2026-08-01');
assert.strictEqual(E.key(september), '2026-09-01');
assert.strictEqual(E.key(U.moveMonth(new Date(2026, 2, 31), -1)), '2026-02-01');
assert.strictEqual(E.key(U.addDays(new Date(2026, 7, 1), -1)), '2026-07-31');
assert.strictEqual(E.key(U.startOfWeek(new Date(2026, 7, 5))), '2026-08-02');
assert.strictEqual(U.periodTitle(new Date(2026, 7, 5), 'month'), '2026년 8월');
assert.strictEqual(U.periodTitle(new Date(2026, 7, 5), 'week'), '2026년 8월 2–8일');
assert.strictEqual(U.periodTitle(new Date(2026, 7, 31), 'week'), '2026년 8월 30일–9월 5일');

assert.strictEqual(U.escapeHTML('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
assert.strictEqual(U.safeColor('#4A90D9'), '#4A90D9');
assert.strictEqual(U.safeColor('red" onmouseover="alert(1)'), '#607D8B');

const presets = {
  annual: { name: '연가', color: '#16A085', startHour: 0, startMinute: 0, endHour: 0, endMinute: 0, isOff: true },
};
assert.strictEqual(U.findPresetKey({ ...presets.annual, custom: true }, presets), 'annual');

const settings = { pattern: 'threeShift', anchorDate: '2026-07-29', anchorIndex: 0 };
const objectOverride = { name: '교육', color: '#607D8B', startHour: 9, startMinute: 0, endHour: 18, endMinute: 0, isOff: false, custom: true };
const snapshots = U.snapshotOverrides({ '2026-07-29': 1, '2026-07-30': objectOverride }, settings, E);
assert.strictEqual(snapshots['2026-07-29'].name, '야간');
assert.deepStrictEqual(snapshots['2026-07-30'], objectOverride);

const roster = U.monthRoster(july, {
  ...settings, policeRank: '경위', shiftTimeOverrides: { threeShift: {
    주간: { startHour: 9, startMinute: 0, endHour: 2, endMinute: 0 },
  } },
}, { '2026-07-30': presets.annual, '2026-07-31': { ...objectOverride, endHour: 9, endMinute: 30 } });
assert.ok(roster.includes('2026-07-29 (수) 주간 09:00 ~ 다음 날 02:00'));
assert.ok(roster.includes('2026-07-30 (목) 연가\n'));
assert.ok(roster.includes('2026-07-31 (금) 교육 09:00 ~ 09:30'));
assert.strictEqual(roster.split('\n').filter(line => line.startsWith('2026-07-')).length, 31);
assert.ok(!roster.includes('경위') && !roster.includes('2026-08-'));
assert.ok(U.monthRoster(new Date(2028, 1, 1), settings, {}).includes('2028-02-29'));

const oldNotes = { '2026-07-03': '기존 메모\n옛 일정', '2026-07-04': '남겨둘 메모' };
const input = '2026-07-03 | 옛 일정\r\n2026-07-03 | 운동\n2026-07-03 | 운동\n2026-07-03 | 독서\n2026-07-05 | <준비>\n';
const preview = U.previewNotes(input, july, oldNotes);
assert.strictEqual(preview.error, '');
assert.strictEqual(preview.duplicates, 2);
assert.strictEqual(preview.changes['2026-07-03'], '기존 메모\n옛 일정\n운동\n독서');
assert.strictEqual(preview.changes['2026-07-05'], '<준비>');
assert.strictEqual(preview.changes['2026-07-04'], undefined);
assert.strictEqual(oldNotes['2026-07-03'], '기존 메모\n옛 일정');
assert.strictEqual(Object.keys(U.previewNotes(input, july, preview.changes).changes).length, 0);
for (const invalid of ['2026-07-00 | 일정', '2026-07-32 | 일정', '2026-08-02 | 일정', '2026-07-01 | ', '메모', roster,
  '2026-07-03 | ' + '가'.repeat(500)]) {
  const rejected = U.previewNotes('2026-07-05 | 정상\n' + invalid, july, oldNotes);
  assert.ok(rejected.error);
  assert.strictEqual(Object.keys(rejected.changes).length, 0);
}
assert.ok(U.previewNotes('2027-02-29 | 일정', new Date(2027, 1, 1), {}).error);
assert.strictEqual(U.previewNotes('2028-02-29 | 일정', new Date(2028, 1, 1), {}).error, '');
console.log('app utility contracts: PASS');
