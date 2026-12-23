const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');

async function test() {
  const elements = {};
  const get = id => elements[id] ||= {
    value: '', textContent: '', classList: { toggle() {} }, append() {}, querySelector() { return {}; },
  };
  const listeners = {};
  let oauth;
  let expire;
  let timer;
  let persisted = '';
  let received;
  let fail = true;
  let confirmed = false;
  let onlyDays;
  let shift = '당직';
  const day = '2027-01-01';
  const connection = {
    discover: async () => ({ ids: {}, account: 'test@example.invalid' }),
    ensureCalendars: async () => { confirmed = true; },
    sync: async (ids, range, progress, hooks) => {
      onlyDays = hooks.onlyDays;
      hooks.onNotes({ [day]: '테스트 메모' });
      hooks.onPending(new Set(fail ? [day] : []));
      hooks.onFailed(fail ? [day] : []);
    },
  };
  const api = {
    scopes: [], monthOptions: [1, 12], isClientId: Boolean, client: () => connection,
    plan: () => ({
      first: day, until: '2028-01-01', preview: '테스트',
      events: [{ summary: shift, extendedProperties: { private: { shiftcalDay: day } } }],
    }),
  };
  const ctx = {
    document: { getElementById: get, querySelector: get, addEventListener() {} },
    window: {
      ShiftCalendar: api,
      addEventListener: (event, fn) => { listeners[event] = fn; },
      google: { accounts: { oauth2: {
        initTokenClient: settings => { oauth = settings; return { requestAccessToken() {} }; },
        hasGrantedAllScopes: () => true,
      } } },
    },
    AbortController, navigator: { onLine: true }, location: { origin: 'https://example.invalid' },
    Option: class {}, setTimeout: fn => { expire = fn; }, clearTimeout() {}, setInterval: fn => { timer = fn; },
    localStorage: { getItem: () => persisted, setItem: (_, raw) => { persisted = raw; }, removeItem: () => { persisted = ''; } },
  };
  vm.runInNewContext(fs.readFileSync('calendar-ui.js', 'utf8'), ctx);
  const sync = ctx.window.ShiftCalendarUI.setup(() => ({}), notes => { received = notes; });
  get('syncClient').value = 'test-id';
  get('syncConnect').onclick();
  await oauth.callback({ access_token: 'mock-only' });
  timer();
  assert.equal(confirmed, false);
  await get('syncStart').onclick();
  assert.equal(confirmed, true);
  assert.equal(received[day], '테스트 메모');
  assert.equal(get('syncRetry').hidden, false);
  assert.equal(get('syncNew').hidden, false);
  assert.match(get('syncHealth').textContent, /1건/);
  assert.ok(!persisted.includes('mock-only'));
  fail = false;
  await get('syncRetry').onclick();
  assert.deepEqual([...onlyDays], [day]);
  assert.equal(get('syncRetry').hidden, true);
  assert.equal(get('syncNew').hidden, false);
  get('syncNew').onclick();
  assert.equal(get('syncNew').hidden, true);
  assert.ok(JSON.parse(persisted).lastSuccess);
  assert.match(get('syncHealth').textContent, /0건/);
  ctx.navigator.onLine = false;
  shift = '비번';
  sync.changed();
  assert.match(get('syncHealth').textContent, /1건/);
  assert.match(get('calendarSyncStatus').textContent, /오프라인/);
  ctx.navigator.onLine = true;
  await listeners.online();
  assert.match(get('syncHealth').textContent, /0건/);
  assert.equal(get('syncNew').hidden, true);
  get('syncMonths').value = '1';
  get('syncMonths').onchange();
  get('syncDialog').onclose();
  assert.equal(get('syncMonths').value, '12');
  assert.equal(get('syncStart').textContent, '지금 동기화');
  expire();
  assert.match(get('calendarSyncStatus').textContent, /다시 연결/);
  assert.equal(get('syncConnect').disabled, false);
  listeners.storage({ key: 'shiftcal-web-v1' });
  assert.equal(received[day], '테스트 메모');
  assert.equal(get('syncConnect').disabled, true);
  sync.stop();
  assert.equal(persisted, '');
  assert.equal(Object.keys(received).length, 0);
  console.log('Google Calendar UI contract: PASS');
}

test().catch(error => { console.error(error); process.exitCode = 1; });
