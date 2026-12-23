const fs = require('fs');
const assert = require('node:assert/strict');
const vm = require('vm');
const context = vm.createContext({ window: {} });
for (const name of ['shift-engine', 'stats-engine', 'holiday-engine', 'ledger']) {
  vm.runInContext(fs.readFileSync(name + '.js', 'utf8'), context);
}
const { ShiftLedger: ledger, ShiftStats: stats, ShiftEngine: engine } = context.window;
const month = new Date(2026, 11, 22);
const leave = { name: '연가', startHour: 0, startMinute: 0, endHour: 0, endMinute: 0,
  isOff: true, color: '#16A085', custom: false };
const data = {
  settings: {
    pattern: 'fiveDutyFiveOff', anchorDate: '2026-12-02', anchorIndex: 0, policeRank: '경위',
    shiftTimeOverrides: { fiveDutyFiveOff: { 당직: { startHour: 9, startMinute: 0, endHour: 2, endMinute: 0 } } },
    ...ledger.normalize({}, () => null),
  },
  notes: { '2026-12-03': '테스트' },
  overrides: {
    '2026-12-02': leave, '2026-12-04': { ...leave, name: '공가' },
    '2026-12-24': leave, '2026-12-25': { ...leave, isOff: false },
  },
};
const expected = stats.monthSummary(month, data.settings, data.overrides, data.notes);
assert.deepEqual(ledger.summary(month, data, data.notes), expected);
const closed = ledger.toggleMonth(month, data);
assert.equal(data.settings.closedMonths['2026-12'], undefined, 'No mutation before save');
assert.deepEqual(closed.overrides, data.overrides);
const locked = closed.settings.closedMonths['2026-12'];
assert.equal(Object.keys(locked.shifts).length, 31);
assert.equal(locked.shifts['2026-12-03'].endHour, 2);
assert.equal(locked.policeRank, '경위');
assert.equal(locked.summary.noteCount, 0);
assert.ok(!JSON.stringify(locked).includes('테스트'));

const roundTrip = s => ledger.normalize(JSON.parse(JSON.stringify(s)), shift =>
  shift?.name && Number.isInteger(shift.endHour) ? shift : null);
const updated = { ...closed, settings: { ...closed.settings, ...roundTrip(closed.settings),
  pattern: 'threeShift', policeRank: '순경', allowanceBreakMinutes: 120 } };
const liveNotes = { ...data.notes, '2026-12-05': '새 메모', '2026-12-06': '  ', '2027-01-04': '다음 달' };
assert.deepEqual(JSON.parse(JSON.stringify(ledger.summary(month, updated, liveNotes))), { ...JSON.parse(JSON.stringify(expected)), noteCount: 2 });
const reopened = ledger.toggleMonth(month, updated);
assert.equal(reopened.settings.closedMonths['2026-12'], undefined);
assert.notEqual(ledger.summary(month, reopened).pay.total, expected.pay.total);
assert.equal(updated.settings.closedMonths['2026-12'].summary.pay.total, expected.pay.total);

const actual = { overtime: 0, night: 12.5, holiday: 2, total: 310000 };
const records = roundTrip({ actuals: {
  '2026-01': actual,
  '2026-04': { ...actual, total: null },
  '2026-12': { ...actual, total: 0 },
  '2027-01': actual,
}, leaveBudgets: { 2026: 0 } });
const yearly = { ...closed, settings: { ...closed.settings, actuals: records.actuals, leaveBudgets: records.leaveBudgets } };
const year = ledger.annual(2026, yearly, month);
assert.equal(year.leaveUsed, 1);
assert.equal(year.leavePlanned, 1);
assert.equal(year.leaveBudget, 0);
assert.equal(year.closed, 1);
assert.equal(year.amount, 310000);
assert.equal(year.amountMonths, 2);
assert.equal(year.comparableMonths, 2);
assert.equal(year.difference, 310000 - expected.pay.total - ledger.summary(new Date(2026, 0, 1), yearly).pay.total);
assert.equal(ledger.annual(2026, { ...yearly, settings: { ...yearly.settings, policeRank: '' } }, month).comparableMonths, 1);
assert.equal(year.estimateMonths, 12);
assert.equal(ledger.annual(2026, yearly, new Date(2026, 6, 1)).amountMonths, 1);
assert.equal(ledger.annual(2027, yearly, month).amountMonths, 0);
assert.equal(ledger.annual(2028, yearly, month).estimateMonths, 0);
assert.equal(ledger.annual(2028, yearly, month).leaveBudget, null);
assert.equal(ledger.annual(2026, yearly, new Date(2027, 0, 1)).leaveUsed, 2);
assert.equal(ledger.annual(2026, yearly, new Date(2027, 0, 1)).leavePlanned, 0);
const invalid = [
  { actuals: { '2026-13': actual } },
  { actuals: { '2026-12': { ...actual, total: -1 } } },
  { leaveBudgets: { 2027: '0' } },
  { closedMonths: { '2026-12': { ...locked, pattern: 'constructor' } } },
  { closedMonths: { '2026-12': { ...locked, shifts: {} } } },
  { closedMonths: { '2026-12': { ...locked, summary: { ...locked.summary, workMinutes: 'x' } } } },
  { closedMonths: { '2026-12': { ...locked, summary: { ...locked.summary, handovers: [{ day: 1, type: '<bad>' }] } } } },
];
for (const sample of invalid) assert.throws(() => roundTrip(sample));
const leap = ledger.toggleMonth(new Date(2028, 1, 1), data);
assert.equal(Object.keys(roundTrip(leap.settings).closedMonths['2028-02'].shifts).length, 29);
assert.equal(ledger.summary(new Date(2028, 1, 1), leap).pay, null);
assert.ok(engine.PATTERNS[locked.pattern]);

// Exercise render-on-save and incoming note refreshes without a browser or Google Account.
const elements = {};
const element = id => elements[id] ||= { value: '', textContent: '', innerHTML: '' };
context.document = { getElementById: element };
let confirmed = false;
context.window.confirm = () => confirmed;
let current = data;
let selected = new Date(2026, 11, 1);
let moves = 0;
const render = ledger.setup({
  getDate: () => selected,
  getData: () => current,
  commit(next) { current = next; render(); return true; },
  move(offset) { moves += offset; selected = new Date(2026, 11 + moves, 1); render(); },
});
render();
element('actualTotal').value = '555000';
element('actualNight').value = '0';
element('leaveBudget').value = '20.5';
render();
assert.equal(element('actualTotal').value, '555000');
assert.equal(element('leaveBudget').value, '20.5');
const submit = { preventDefault() {} };
element('actualForm').onsubmit(submit);
assert.equal(current.settings.actuals['2026-12'].total, 555000);
assert.equal(current.settings.actuals['2026-12'].night, 0);
assert.equal(current.settings.actuals['2026-12'].holiday, null);
assert.match(element('actualDifference').textContent, /원/);
element('leaveForm').onsubmit(submit);
assert.equal(current.settings.leaveBudgets['2026'], 20.5);
element('ledgerPrev').onclick();
assert.equal(moves, -1);
assert.equal(element('actualTotal').value, '');
element('ledgerNext').onclick();
assert.equal(element('actualTotal').value, '555000');
selected = new Date(2020, 10, 1);
render();
element('ledgerClose').onclick();
assert.equal(current.settings.closedMonths['2020-11'], undefined);
confirmed = true;
element('ledgerClose').onclick();
assert.ok(current.settings.closedMonths['2020-11']);
element('ledgerClose').onclick();
assert.equal(current.settings.closedMonths['2020-11'], undefined);
assert.equal(current.settings.actuals['2026-12'].total, 555000);
const persisted = new Map();
context.localStorage = {
  getItem: key => persisted.get(key) ?? null,
  setItem: (key, text) => persisted.set(key, text),
};
vm.runInContext(fs.readFileSync('storage.js', 'utf8'), context);
const store = context.window.ShiftStorage;
store.save(yearly);
const restored = store.load();
assert.equal(ledger.summary(month, restored).pay.total, expected.pay.total);
assert.equal(restored.settings.actuals['2026-12'].total, 0);
assert.equal(restored.notes['2026-12-03'], '테스트');
assert.equal(restored.settings.leaveBudgets['2026'], 0);
assert.ok(store.isCurrent(restored));
const withRankChange = { ...restored, settings: { ...restored.settings, policeRank: '경정', pattern: 'threeShift' } };
store.saveIfUnchanged(restored, withRankChange);
const afterRankChange = store.load();
assert.equal(ledger.summary(month, afterRankChange).pay.total, expected.pay.total);
assert.equal(engine.shiftFor(new Date(2026, 11, 3), afterRankChange.settings).endHour, 2);
assert.equal(engine.shiftFor(new Date(2026, 11, 4), afterRankChange.settings).name, '공가');
assert.ok(store.isCurrent(afterRankChange));
assert.equal(ledger.summary(month, store.snapshot('previous').data).pay.total, expected.pay.total);

// Handover at the next month boundary is based on the final frozen shift.
const lastDuty = {
  ...data, overrides: { '2026-12-31': locked.shifts['2026-12-03'], '2027-01-01': leave },
};
const december = ledger.toggleMonth(month, lastDuty);
const january = ledger.summary(new Date(2027, 0, 1), {
  ...december,
  settings: { ...december.settings, pattern: 'threeShift' },
  overrides: { '2027-01-01': leave },
});
assert.equal(january.handovers[0].day, 1);
assert.equal(january.handovers[0].type, '종료');
console.log('Monthly close, actual pay, leave and annual totals: PASS');
