const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');

const ctx = vm.createContext({ window: {}, URLSearchParams, setTimeout });
for (const name of ['shift-engine.js', 'calendar-sync.js']) vm.runInContext(fs.readFileSync(name, 'utf8'), ctx);
const api = ctx.window.ShiftCalendar;
const settings = { pattern: 'fiveDutyFiveOff', anchorDate: '2026-12-31', anchorIndex: 0, policeRank: '경정',
  shiftTimeOverrides: { fiveDutyFiveOff: { 당직: { startHour: 9, startMinute: 0, endHour: 2, endMinute: 0 } } } };
const data = { settings, notes: { '2026-12-31': '비공개' }, overrides: { '2026-12-30': { name: '공가', isOff: true } } };
const now = new Date('2026-11-30T16:00:00Z');
const plan = api.plan(data, 1, now);
assert.equal(plan.first, '2026-12-01');
assert.equal(plan.until, '2027-01-01');
assert.equal(api.plan(data, 2, now).until, '2027-02-01');
const annual = api.plan(data, 12, now);
assert.equal(annual.first, '2026-12-01');
assert.equal(annual.until, '2027-12-01');
assert.equal(annual.events.length, 365);
assert.equal(annual.events.at(-1).extendedProperties.private.shiftcalDay, '2027-11-30');
assert.equal(api.plan(data, 3, now).until, '2027-03-01');
assert.equal(api.plan(data, 6, now).until, '2027-06-01');
assert.equal(api.plan(data, 12, new Date('2027-02-28T15:00:00Z')).events.length, 366);
const nextMonth = api.plan(data, 12, new Date('2026-12-31T15:00:00Z'));
assert.equal(nextMonth.first, '2027-01-01');
assert.equal(nextMonth.until, '2028-01-01');
assert.equal(api.changedEvents(annual.events.map(e => ({ ...e, etag: 'v1' })), nextMonth).length, 31);
assert.equal(api.plan(data, 13, now).events.length, 31);
assert.equal(api.readNotes([
  { start: { date: '2027-11-30' }, summary: '마지막 날' },
  { start: { date: '2027-12-01' }, summary: '범위 밖' },
], annual)['2027-11-30'], '마지막 날');
assert.equal(plan.events.length, 31);
assert.equal(plan.events.at(-1).start.dateTime, '2026-12-31T09:00:00+09:00');
assert.equal(plan.events.at(-1).end.dateTime, '2027-01-01T02:00:00+09:00');
assert.equal(plan.events.at(-2).end.date, '2026-12-31');
assert.equal(plan.events.at(-2).transparency, 'transparent');
assert.equal(plan.events.at(-2).summary, '공가');
assert.ok(!/경정|비공개|allowance|policeRank/.test(JSON.stringify(plan)));
assert.equal(new Set(plan.events.map(e => e.id)).size, 31);
assert.ok(plan.events.every(e => /^[a-v0-9]{5,}$/.test(e.id)));
assert.ok(api.isClientId('123456789-test.apps.googleusercontent.com'));
assert.ok(!api.isClientId('abc.apps.googleusercontent.com.other'));
assert.ok(!api.isClientId(''));
assert.equal(api.scopes.length, 2);
assert.ok(api.scopes.every(s => /calendar\.(app\.created|calendarlist\.readonly)$/.test(s)));
const received = api.readNotes([
  { start: { date: '2026-12-01' }, summary: '운동' },
  { start: { dateTime: '2026-11-30T16:30:00Z' }, summary: '전화' },
  { start: { date: '2026-11-30' }, summary: '이전 달' },
  { start: { date: '2027-01-01' }, summary: '다음 달' },
  { status: 'cancelled', summary: '취소' },
], plan);
assert.deepEqual({ ...received }, { '2026-12-01': '운동\n01:30 전화' });
const remote = plan.events.map(event => ({ ...event, etag: 'v1' }));
assert.equal(api.changedEvents(remote, plan).length, 0);
assert.equal(api.changedEvents([{ id: 'other' }, ...remote], plan).length, 0);
assert.throws(() => api.changedEvents([{ ...remote[0], attendees: [{}] }], plan), /충돌/);
assert.throws(() => api.changedEvents([{ id: remote[0].id }], plan), /충돌/);

async function integration() {
  const calendars = [{ primary: true, id: 'owner@example.invalid' }];
  const writes = [];
  const events = [];
  const answer = (data, status = 200) => ({ ok: status === 200, status, json: async () => data });
  const transport = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(init.headers.Authorization, 'Bearer mock');
    assert.equal(init.cache, 'no-store');
    assert.doesNotMatch(url, /mock|owner@/);
    assert.doesNotMatch(init.body || '', /비공개|경정/);
    if (init.method !== 'GET') writes.push({ pathname, init });
    if (pathname.endsWith('/calendarList')) {
      return searchParams.has('pageToken') ? answer({ items: calendars.slice(1) }) :
        answer({ items: [calendars[0]], nextPageToken: 'more' });
    }
    if (pathname.endsWith('/calendars')) {
      const entry = { ...JSON.parse(init.body), id: 'cal' + calendars.length, accessRole: 'owner' };
      calendars.push(entry);
      return answer(entry);
    }
    if (pathname.endsWith('/cal2/events')) {
      assert.equal(init.method, 'GET');
      assert.equal(searchParams.get('timeZone'), 'Asia/Seoul');
      return answer({ items: [{ start: { date: plan.first }, summary: '공유 일정' }] });
    }
    assert.ok(pathname.includes('/cal1/events'));
    if (init.method === 'GET') {
      if (searchParams.has('pageToken')) return answer({ items: events.slice(250) });
      return answer({ items: events.slice(0, 250), nextPageToken: events.length > 250 ? 'more' : undefined });
    }
    const event = { ...JSON.parse(init.body), etag: 'v1' };
    if (init.method === 'POST') events.push(event);
    else {
      assert.equal(init.method, 'PATCH');
      assert.equal(init.headers['If-Match'], 'v1');
      const original = events.find(old => old.id === pathname.split('/').at(-1));
      for (const key of Object.keys(JSON.parse(init.body))) {
        assert.ok(['summary', 'start', 'end', 'transparency'].includes(key));
      }
      Object.assign(original, event);
    }
    return answer(event);
  };
  const client = api.client('mock', null, transport);
  const profile = await client.discover();
  assert.equal(writes.length, 0);
  await client.ensureCalendars(profile);
  await client.ensureCalendars(profile);
  assert.equal(writes.length, 2);
  assert.equal(calendars[1].summary, 'ShiftCal 근무');
  assert.equal(calendars[2].summary, 'ShiftCal 메모');
  const sync = () => client.sync(profile.ids, plan, () => {});
  assert.equal((await sync())[plan.first], '공유 일정');
  await sync();
  assert.equal(writes.length, 33);
  events[0].summary = '변경된 근무';
  Object.assign(events[0], { location: '테스트', description: '설명', reminders: { useDefault: true } });
  await sync();
  assert.equal(writes.length, 34);
  assert.equal(writes.at(-1).init.method, 'PATCH');
  assert.deepEqual(JSON.parse(writes.at(-1).init.body), { summary: plan.events[0].summary });
  assert.equal(events[0].location, '테스트');
  assert.equal(events[0].description, '설명');
  assert.equal(events[0].reminders.useDefault, true);
  const progress = [];
  await client.sync(profile.ids, annual, count => progress.push(count));
  assert.equal(progress.length, 365 - 31);
  assert.equal(events.length, 365);
  const beforeRetry = writes.length;
  await client.sync(profile.ids, annual, () => assert.fail('Unchanged days should not be uploaded again'));
  assert.equal(writes.length, beforeRetry);
  events[354].summary = '수정된 근무';
  await client.sync(profile.ids, annual, () => {});
  assert.equal(writes.length, beforeRetry + 1);
  assert.equal(writes.at(-1).init.method, 'PATCH');
  const off = events.at(-1).start.date ? events.at(-1) : events.find(item => item.start.date);
  const duty = events.find(item => item.start.dateTime);
  const converted = { ...annual, events: [
    { ...off, start: duty.start, end: duty.end },
    { ...duty, start: off.start, end: off.end },
  ] };
  await client.sync(profile.ids, converted, () => {});
  const toTimed = JSON.parse(writes.at(-2).init.body);
  const toDay = JSON.parse(writes.at(-1).init.body);
  assert.equal(toTimed.start.date, null);
  assert.equal(toTimed.end.date, null);
  assert.equal(toDay.start.dateTime, null);
  assert.equal(toDay.end.timeZone, null);
  calendars.push({ id: 'other', summary: 'ShiftCal 메모', accessRole: 'owner' });
  await assert.rejects(client.discover(), /겹치거나/);
  const unauthorized = api.client('mock', null, async () => answer({}, 401));
  await assert.rejects(unauthorized.discover(), /만료/);
  console.log('Google Calendar sync contract: PASS');
}
async function conflicts() {
  const ids = { roster: 'roster', notes: 'notes' };
  const range = { ...plan, events: plan.events.slice(0, 5) };
  const answer = (items, status = 200) => ({ ok: status === 200, status, json: async () => ({ items }) });
  const calls = [];
  const roster = remote.slice(0, 5).map(e => ({ ...e, summary: '변경됨' }));
  roster[0].attendees = [{}];
  roster.splice(2, 1);
  let fail = true;
  let delivered = null;
  let failed = [];
  let pending = [];
  const transport = async (url, init) => {
    if (url.includes('/notes/')) return answer([{ start: { date: plan.first }, summary: '새 메모' }]);
    if (init.method === 'GET') return answer(roster);
    assert.equal(delivered[plan.first], '새 메모', 'show notes before any roster write');
    const id = init.method === 'POST' ? JSON.parse(init.body).id : new URL(url).pathname.split('/').at(-1);
    calls.push(id);
    if (fail && id === remote[1].id) return answer([], 412);
    if (fail && id === remote[2].id) return answer([], 409);
    return answer([]);
  };
  const hooks = {
    onNotes: notes => { delivered = notes; },
    onPending: days => { pending = [...days]; },
    onFailed: days => { failed = [...days]; },
  };
  const client = api.client('mock', null, transport);
  await client.sync(ids, range, () => {}, hooks);
  assert.deepEqual(calls, Array.from(range.events.slice(1), e => e.id));
  assert.deepEqual(failed, ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(pending, failed);
  calls.length = 0;
  fail = false;
  await client.sync(ids, range, () => {}, { ...hooks, onlyDays: failed });
  assert.deepEqual(calls, [remote[1].id, remote[2].id]);
  assert.deepEqual(failed, ['2026-12-01']);
  calls.length = 0;
  const stale = api.client('mock', null, transport, () => false);
  await assert.rejects(stale.sync(ids, range, () => {}, hooks), /새로고침/);
  assert.equal(calls.length, 0);
  const badNotes = api.client('mock', null, (url, init) =>
    url.includes('/notes/') ? answer([], 403) : transport(url, init));
  let notesError;
  await badNotes.sync(ids, range, () => {}, { ...hooks, onNoteError: error => { notesError = error; } });
  assert.equal(notesError.status, 403);
  assert.equal(calls.length, 4);
  delivered = null;
  const badRoster = api.client('mock', null, (url, init) =>
    url.includes('/roster/') ? answer([], 403) : transport(url, init));
  await assert.rejects(badRoster.sync(ids, range, () => {}, hooks), /권한/);
  assert.equal(delivered[plan.first], '새 메모');
}
integration().then(conflicts).catch(error => { console.error(error); process.exitCode = 1; });
