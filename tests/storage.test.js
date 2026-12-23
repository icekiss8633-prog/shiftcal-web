const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

function loadStorage(initial = null, DateImpl = Date) {
  const store = new Map(initial ? [['shiftcal-web-v1', JSON.stringify(initial)]] : []);
  const alerts = [];
  class FileReader {
    readAsText(file) {
      this.result = file.contents;
      this.onload();
    }
  }
  const context = {
    window: {},
    Date: DateImpl,
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
    },
    Blob: class Blob {},
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {} }) },
    FileReader,
    alert: message => alerts.push(message),
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('shift-engine.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('stats-engine.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('storage.js', 'utf8'), context);
  return { api: context.window.ShiftStorage, store, alerts };
}

const fresh = loadStorage().api.load();
assert.deepStrictEqual(Object.keys(fresh.notes), [], 'fresh data should contain an empty notes map');
assert.strictEqual(fresh.settings.allowanceBreakMinutes, 0);
assert.deepStrictEqual(Object.keys(fresh.settings.shiftTimeOverrides), []);
assert.strictEqual(fresh.settings.calendarMode, 'month');
assert.strictEqual(fresh.settings.policeRank, '');
assert.strictEqual(loadStorage({ settings: { policeRank: 'constructor' } }).api.load().settings.policeRank, '');

class KoreaMorningDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : ['2026-07-30T15:30:00.000Z']));
    this.isFixedNow = args.length === 0;
  }
  getFullYear() { return this.isFixedNow ? 2026 : super.getFullYear(); }
  getMonth() { return this.isFixedNow ? 6 : super.getMonth(); }
  getDate() { return this.isFixedNow ? 31 : super.getDate(); }
}
assert.strictEqual(loadStorage(null, KoreaMorningDate).api.load().settings.anchorDate, '2026-07-31');

const { api, store } = loadStorage({
  settings: { pattern: 'threeShift', anchorDate: '2026-07-29', anchorIndex: 0 },
  overrides: {
    '2026-07-29': 1,
    '2026-07-30': { name: '<img src=x onerror=alert(1)>', color: 'red" onclick="alert(1)', startHour: 9, startMinute: 0, endHour: 18, endMinute: 0, isOff: false, custom: true },
  },
  notes: { '2026-07-29': '인수인계 확인' },
});
const loaded = api.load();
assert.strictEqual(loaded.notes['2026-07-29'], '인수인계 확인');
assert.ok(loaded.overrides['2026-07-30'].name.length <= 20);
assert.strictEqual(loaded.overrides['2026-07-30'].color, '#607D8B');
assert.strictEqual(loaded.settings.allowanceBreakMinutes, 0, 'legacy backups should get the safe default');
assert.ok(store.has('shiftcal-web-v1'));
loaded.settings.policeRank = '경사';
api.save(loaded);
assert.strictEqual(api.load().settings.policeRank, '경사');
assert.strictEqual(api.load().notes['2026-07-29'], '인수인계 확인');
const updated = { ...loaded, notes: { ...loaded.notes, '2026-07-30': '다른 화면의 메모' } };
api.saveIfUnchanged(loaded, updated);
assert.throws(() => api.saveIfUnchanged(loaded, loaded), /새로고침/);
assert.strictEqual(api.load().notes['2026-07-30'], '다른 화면의 메모');
assert.strictEqual(api.load().settings.policeRank, '경사');
assert.strictEqual(api.load().overrides['2026-07-29'], 1);

const allowanceSettings = loadStorage({
  settings: {
    pattern: 'threeShift',
    anchorDate: '2026-07-29',
    anchorIndex: 0,
    allowanceBreakMinutes: 90,
    calendarMode: 'week',
    shiftTimeOverrides: {
      threeShift: {
        '야간': { startHour: 16, startMinute: 0, endHour: 2, endMinute: 0 },
        '잘못된 근무': { startHour: 99, startMinute: 0, endHour: 2, endMinute: 0 },
      },
      unknownPattern: { '근무': { startHour: 9, startMinute: 0, endHour: 18, endMinute: 0 } },
    },
  },
});
assert.strictEqual(allowanceSettings.api.load().settings.allowanceBreakMinutes, 90);
assert.strictEqual(allowanceSettings.api.load().settings.calendarMode, 'week');
assert.strictEqual(allowanceSettings.api.load().settings.shiftTimeOverrides.threeShift['야간'].endHour, 2);
assert.strictEqual(allowanceSettings.api.load().settings.shiftTimeOverrides.threeShift['잘못된 근무'], undefined);
assert.strictEqual(allowanceSettings.api.load().settings.shiftTimeOverrides.unknownPattern, undefined);

const invalid = loadStorage({
  settings: { pattern: 'not-a-pattern', anchorDate: '2026-07-29', anchorIndex: 0, calendarMode: 'timeline' },
});
assert.strictEqual(invalid.api.load().settings.pattern, 'threeShift');
assert.strictEqual(invalid.api.load().settings.calendarMode, 'month');
let imported = false;
invalid.api.importData({ contents: JSON.stringify({ settings: { pattern: 'not-a-pattern' } }) }, () => { imported = true; });
assert.strictEqual(imported, false);
assert.strictEqual(invalid.alerts.length, 1);
const initial = { ...updated, app: 'ShiftCal Web', version: 1, exportedAt: '2026-12-20T10:00:00Z' };
const sample = loadStorage(initial);
const open = sample.api.load();
assert.equal(sample.store.size, 1, 'no migration writes at startup');
assert.equal(open.notes['2026-07-29'], '인수인계 확인');
const preview = value => {
  let result;
  sample.api.importData({ contents: JSON.stringify(value) }, next => { result = next; });
  return result;
};
assert.equal(preview({ settings: { pattern: 'threeShift' } }), undefined);
assert.equal(preview({ ...initial, version: 20 }), undefined);
assert.equal(preview({ ...initial, notes: { x: 42 } }), undefined);
assert.equal(preview({ ...initial, notes: undefined }), undefined);
assert.equal(preview({ ...initial, settings: { ...initial.settings, shiftTimeOverrides: {
  fiveDutyFiveOff: { '당직': { startHour: 49, startMinute: 0, endHour: 2, endMinute: 0 } },
} } }), undefined);
assert.equal(preview({ ...initial, settings: { ...initial.settings, anchorIndex: 300 } }), undefined);
const backup = preview({ ...initial, notes: { '2026-07-01': '이전 기록' } });
assert.equal(backup.notes['2026-07-01'], '이전 기록');
assert.deepEqual(sample.api.load(), open, 'preview must not write');
sample.api.saveIfUnchanged(open, backup, 'restore');
assert.deepEqual(sample.api.snapshot('restore').data, open);
const edited = { ...backup, pinned: { '2026-07-01': true } };
sample.api.saveIfUnchanged(backup, edited);
assert.equal(sample.api.load().pinned['2026-07-01'], true);
assert.deepEqual(sample.api.snapshot('previous').data, backup);
assert.deepEqual(sample.api.snapshot('restore').data, open);
assert.throws(() => sample.api.saveIfUnchanged(open, backup), /새로고침/);
sample.store.set('shiftcal-web-v1', '{');
assert.throws(() => sample.api.saveIfUnchanged(edited, backup));
assert.equal(sample.store.get('shiftcal-web-v1'), '{');
const full = loadStorage(initial);
const original = full.store.get('shiftcal-web-v1');
full.store.set = () => { throw new Error('quota'); };
assert.throws(() => full.api.saveIfUnchanged(full.api.load(), backup, 'restore'), /저장/);
assert.equal(full.store.get('shiftcal-web-v1'), original);
const empty = loadStorage();
const first = empty.api.load();
empty.api.saveIfUnchanged(first, { ...first, overrides: { '2026-12-20': 1 } }, 'batch');
assert.deepEqual(empty.api.snapshot('batch').data, first);
console.log('storage memo contract: PASS');
