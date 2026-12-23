(() => {
  const root = 'https://www.googleapis.com/calendar/v3';
  const scopes = ['calendar.app.created', 'calendar.calendarlist.readonly']
    .map(name => 'https://www.googleapis.com/auth/' + name);
  const calendars = { roster: 'ShiftCal 근무', notes: 'ShiftCal 메모' };
  const marker = kind => 'ShiftCal Web / ' + kind + ' / v1';
  const zone = 'Asia/Seoul';
  const key = date => window.ShiftEngine.key(date);
  const kst = instant => new Date(Date.parse(instant) + 9 * 3600000).toISOString().slice(0, 16);
  const isClientId = value => /^\d+(?:-[a-z0-9]+)?\.apps\.googleusercontent\.com$/i.test(value);
  const midnight = date => date + 'T00:00:00+09:00';
  const monthOptions = [1, 2, 3, 6, 12];

  function plan(data, months, now = new Date()) {
    const today = window.ShiftEngine.fromKey(kst(now.toISOString()).slice(0, 10));
    const date = new Date(today.getFullYear(), today.getMonth(), 1);
    const first = key(date);
    const duration = monthOptions.includes(months) ? months : 1;
    const until = key(new Date(today.getFullYear(), today.getMonth() + duration, 1));
    const events = [];
    const lines = [];
    while (key(date) < until) {
      const day = key(date);
      const shift = window.ShiftEngine.shiftFor(date, data.settings, data.overrides);
      date.setDate(date.getDate() + 1);
      const tomorrow = key(date);
      const event = {
        id: 'scal' + day.replaceAll('-', ''),
        summary: shift.name,
        extendedProperties: { private: { shiftcalDay: day } },
        transparency: shift.isOff ? 'transparent' : 'opaque',
        reminders: { useDefault: false },
      };
      if (shift.isOff) {
        event.start = { date: day };
        event.end = { date: tomorrow };
      } else {
        const timed = minutes => {
          const time = String(Math.floor(minutes / 60) % 24).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
          return { dateTime: (minutes >= 1440 ? tomorrow : day) + 'T' + time + ':00+09:00', timeZone: zone };
        };
        const start = shift.startHour * 60 + shift.startMinute;
        const end = shift.endHour * 60 + shift.endMinute;
        event.start = timed(start);
        event.end = timed(end <= start ? end + 1440 : end);
      }
      events.push(event);
      lines.push(day + '  ' + shift.name + (shift.isOff ? '' : '  ' + window.ShiftEngine.timeRange(shift)));
    }
    return { first, until, events, preview: lines.join('\n') };
  }

  function readNotes(events, range) {
    const notes = {};
    for (const event of events) {
      if (event.status === 'cancelled' || !event.summary?.trim()) continue;
      const time = event.start.dateTime ? kst(event.start.dateTime) : event.start.date;
      const day = time.slice(0, 10);
      if (day < range.first || day >= range.until) continue;
      const line = (event.start.dateTime ? time.slice(11) + ' ' : '') + event.summary.trim();
      notes[day] = notes[day] ? notes[day] + '\n' + line : line;
    }
    return notes;
  }

  // PATCH only the fields owned by ShiftCal. A change of event type must
  // explicitly remove the old date or dateTime on both boundaries.
  function changedEvents(items, range, conflicts) {
    const existing = new Map(items.map(item => [item.id, item]));
    const sameTime = (a, b) => b.date ? a.date === b.date : Date.parse(a.dateTime) === Date.parse(b.dateTime);
    const boundary = (old, next) => {
      if (Boolean(old.date) === Boolean(next.date)) return next;
      return next.date ? { ...next, dateTime: null, timeZone: null } : { ...next, date: null };
    };
    const changes = [];
    for (const event of range.events) {
      const old = existing.get(event.id);
      if (old) {
        if (old.extendedProperties?.private?.shiftcalDay !== event.extendedProperties.private.shiftcalDay ||
            old.attendees?.length || old.recurrence || old.recurringEventId || !old.etag || !old.start || !old.end) {
          if (conflicts) {
            conflicts.push(event.extendedProperties.private.shiftcalDay);
            continue;
          }
          throw new Error('다른 일정과 충돌해 중단했습니다. Google에서 전용 근무 캘린더를 확인해 주세요.');
        }
        const patch = {};
        if (old.summary !== event.summary) patch.summary = event.summary;
        if (!sameTime(old.start, event.start) || !sameTime(old.end, event.end)) {
          patch.start = boundary(old.start, event.start);
          patch.end = boundary(old.end, event.end);
        }
        if ((old.transparency || 'opaque') !== event.transparency) patch.transparency = event.transparency;
        if (Object.keys(patch).length) changes.push({ event, etag: old.etag, patch });
      } else {
        changes.push({ event });
      }
    }
    return changes;
  }

  function client(token, signal, transport = fetch, isCurrent = () => true) {
    async function request(path, query = {}, method = 'GET', body, etag) {
      const headers = { Authorization: 'Bearer ' + token };
      if (body) headers['Content-Type'] = 'application/json';
      if (etag) headers['If-Match'] = etag;
      const url = root + path + '?' + new URLSearchParams(query);
      for (let retry = 0; ; retry++) {
        if (method !== 'GET' && !isCurrent()) throw new Error('다른 화면에서 근무표가 바뀌었습니다. 새로고침해 주세요.');
        const response = await transport(url, {
          method, headers, signal, body: JSON.stringify(body), cache: 'no-store', redirect: 'error',
        });
        if (response.ok) return response.json();
        const result = await response.json().catch(() => ({}));
        const status = response.status;
        const throttled = status === 429 || (status === 403 && /rateLimitExceeded/i.test(result.error?.errors?.[0]?.reason));
        if ((throttled || (method === 'GET' && status >= 500)) && retry < 2) {
          await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** retry + Math.random() * 300));
          continue;
        }
        const message = {
          401: 'Google 인증이 만료됐습니다. 다시 연결해 주세요.',
          403: 'Google Calendar API 사용 설정, 테스트 사용자와 전용 캘린더 권한을 확인해 주세요.',
          404: '전용 캘린더를 찾지 못했습니다. 연결을 해제한 뒤 다시 확인해 주세요.',
          409: '같은 일정이 이미 있습니다. Google에서 삭제하거나 이동한 근무가 있는지 확인해 주세요.',
          412: 'Google에서 일정이 바뀌었습니다. 다시 동기화해 주세요.',
        };
        const error = new Error(throttled ? '요청이 많습니다. 잠시 후 다시 시도해 주세요.' :
          message[status] || 'Google 캘린더 요청 실패 (' + status + '). 다시 시도해 주세요.');
        error.status = status;
        throw error;
      }
    }

    async function list(path, query) {
      const items = [];
      let pageToken;
      do {
        const page = await request(path, pageToken ? { ...query, pageToken } : query);
        items.push(...(page.items || []));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return items;
    }

    async function discover() {
      const entries = await list('/users/me/calendarList', {
        showHidden: true, fields: 'nextPageToken,items(id,summary,primary,description,accessRole,dataOwner)',
      });
      const account = entries.find(entry => entry.primary)?.id;
      if (!account) throw new Error('Google 계정을 확인할 수 없습니다.');
      const ids = {};
      for (const [kind, name] of Object.entries(calendars)) {
        const matches = entries.filter(entry => !entry.primary && (entry.summary === name || entry.description === marker(kind)));
        if (!matches.length) continue;
        const item = matches[0];
        if (matches.length !== 1 || item.description !== marker(kind) || item.accessRole !== 'owner' ||
            (item.dataOwner && item.dataOwner !== account)) {
          throw new Error('‘' + name + '’과 이름이 겹치거나 권한이 다릅니다. 기존 캘린더를 확인해 주세요.');
        }
        ids[kind] = item.id;
      }
      return { account, ids };
    }

    async function ensureCalendars(profile) {
      // Discover again on retry, including after a lost response during creation.
      const current = await discover();
      if (current.account !== profile.account) throw new Error('Google 계정이 바뀌었습니다. 다시 연결해 주세요.');
      for (const [kind, summary] of Object.entries(calendars)) {
        if (profile.ids[kind] && current.ids[kind] !== profile.ids[kind]) {
          throw new Error('전용 캘린더가 변경됐습니다. 다시 연결해 주세요.');
        }
        if (!current.ids[kind]) {
          const created = await request('/calendars', {}, 'POST', { summary, description: marker(kind), timeZone: zone });
          current.ids[kind] = created.id;
        }
        profile.ids[kind] = current.ids[kind];
      }
    }

    const eventsPath = id => '/calendars/' + encodeURIComponent(id) + '/events';
    async function sync(ids, range, progress, hooks = {}) {
      if (!ids.roster || !ids.notes || ids.roster === ids.notes) throw new Error('전용 캘린더를 다시 확인해 주세요.');
      const query = { timeMin: midnight(range.first), timeMax: midnight(range.until), timeZone: zone, maxResults: 500 };
      let notes;
      try {
        const items = await list(eventsPath(ids.notes), {
          ...query, singleEvents: true, orderBy: 'startTime', fields: 'nextPageToken,items(start,summary,status)',
        });
        notes = readNotes(items, range);
      } catch (error) {
        if (signal?.aborted || error.status === 401 || !hooks.onNoteError) throw error;
        hooks.onNoteError(error);
      }
      if (notes) hooks.onNotes?.(notes);
      const path = eventsPath(ids.roster);
      const roster = await list(path, {
        ...query, fields: 'nextPageToken,items(id,etag,summary,start,end,transparency,extendedProperties/private,attendees/responseStatus,recurrence,recurringEventId)',
      });
      const day = event => event.extendedProperties.private.shiftcalDay;
      const selected = hooks.onlyDays ? range.events.filter(event => hooks.onlyDays.includes(day(event))) : range.events;
      const failed = [];
      const changes = changedEvents(roster, { events: selected }, failed);
      const remaining = new Set([...failed, ...changes.map(change => day(change.event))]);
      hooks.onPending?.(remaining);
      for (const [index, { event, etag, patch }] of changes.entries()) {
        progress(index + 1, changes.length);
        try {
          if (etag) await request(path + '/' + event.id, {}, 'PATCH', patch, etag);
          else await request(path, {}, 'POST', event);
          remaining.delete(day(event));
          hooks.onPending?.(remaining);
        } catch (error) {
          if (![400, 409, 410, 412].includes(error.status)) throw error;
          failed.push(day(event));
        }
      }
      hooks.onFailed?.(failed.sort());
      return notes;
    }

    return { discover, ensureCalendars, sync };
  }

  window.ShiftCalendar = { scopes, monthOptions, isClientId, plan, readNotes, changedEvents, client };
})();
