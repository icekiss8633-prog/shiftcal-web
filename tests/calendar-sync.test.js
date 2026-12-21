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
      assert.equal(init.method, 'PUT');
      assert.equal(init.headers['If-Match'], 'v1');
      events[events.findIndex(old => old.id === event.id)] = event;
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
  await sync();
  assert.equal(writes.length, 34);
  assert.equal(writes.at(-1).init.method, 'PUT');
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
  assert.equal(writes.at(-1).init.method, 'PUT');
  calendars.push({ id: 'other', summary: 'ShiftCal 메모', accessRole: 'owner' });
  await assert.rejects(client.discover(), /겹치거나/);
  const unauthorized = api.client('mock', null, async () => answer({}, 401));
  await assert.rejects(unauthorized.discover(), /만료/);
  console.log('Google Calendar sync contract: PASS');
}
integration().catch(error => { console.error(error); process.exitCode = 1; });
