const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');
const ctx = vm.createContext({ window: {} });
for (const name of ['shift-engine','app-utils','edits']) vm.runInContext(fs.readFileSync(name + '.js', 'utf8'), ctx);
const { ShiftEdits: edits, ShiftEngine: engine } = ctx.window;
const day = '2026-12-07';
const duty = { name: '당직', startHour: 9, startMinute: 0, endHour: 9, endMinute: 0, isOff: false };
const short = { ...duty, endHour: 2 };
const base = { settings: { pattern: 'fiveDutyFiveOff', anchorDate: '2026-12-02', anchorIndex: 0,
  shiftTimeOverrides: { fiveDutyFiveOff: { 당직: short } }, closedMonths: { '2027-01': {} } },
  overrides: { [day]: duty }, notes: { [day]: '원본' }, customShifts: [], pinned: {} };
const note = edits.day(base, day, { note: '추가', pin: true });
assert.equal(note.overrides[day].endHour, 9);
assert.equal(note.pinned[day], true);
assert.equal(base.notes[day], '원본');
const bulk = edits.range(base, day, '2026-12-10', short);
assert.equal(bulk.overrides[day].endHour, 2);
assert.equal(Object.keys(bulk.overrides).length, 4);
assert.equal(bulk.notes[day], '원본');
assert.equal(base.overrides[day].endHour, 9);
assert.throws(() => edits.range(base, day, '2027-01-01', short), /마감/);
assert.throws(() => edits.range(base, '2026-02-30', day, short));
assert.throws(() => edits.range(base, day, '2026-12-04', null));
assert.equal(edits.day(base, '2027-01-01', { note: '마감 후' }).notes['2027-01-01'], '마감 후');
assert.equal(edits.range(bulk, day, day, null).overrides[day], undefined);
assert.equal(engine.timeRange(note.overrides[day]), '09:00 ~ 다음 날 09:00');
console.log('day and bulk changes: PASS');
