(() => {
  const $ = id => document.getElementById(id);
  const api = window.ShiftCalendar;
  const configKey = 'shiftcal-google-v1';

  function setup(getData, updateNotes) {
    let profile;
    let controller;
    let connection;
    let active = false;
    let running = false;
    let pending = false;
    let expiry;
    let preview;
    let script;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(configKey) || '{}') || {};
    } catch { /* Local-only use remains available. */ }
    if (api.isClientId(saved.clientId)) $('syncClient').value = saved.clientId;
    $('syncOrigin').textContent = location.origin;
    for (const months of api.monthOptions) {
      const label = months === 1 ? '이번 달만' : months === 2 ? '이번 달과 다음 달' : '이번 달부터 ' + months + '개월';
      $('syncMonths').append(new Option(label, String(months)));
    }
    // Offer the annual range on the first preview after upgrading. Never sync it before confirmation.
    $('syncMonths').value = String(api.monthOptions.includes(saved.confirmedMonths) ? saved.confirmedMonths : 12);
    if (saved.connected && saved.notes && typeof saved.notes === 'object') {
      updateNotes(Object.fromEntries(Object.entries(saved.notes).filter(([day, text]) =>
        /^\d{4}-\d{2}-\d{2}$/.test(day) && typeof text === 'string')));
    }

    function remember(next) {
      saved = next;
      localStorage.setItem(configKey, JSON.stringify(next));
    }

    function message(text, error = false) {
      $('syncMessage').textContent = text;
      $('syncMessage').classList.toggle('error', error);
      $('calendarSyncStatus').hidden = !saved.connected && !active;
      document.querySelector('.privacy-note').hidden = !$('calendarSyncStatus').hidden;
      $('calendarSyncStatus').textContent = 'Google · ' + text;
    }

    function controls() {
      $('syncSetup').hidden = Boolean(profile);
      $('syncConfirm').hidden = !profile;
      $('syncStop').hidden = !controller && !saved.connected;
      $('syncConnect').disabled = Boolean(controller) || Boolean(script && !window.google?.accounts?.oauth2);
      $('syncClient').disabled = Boolean(controller);
      $('syncMonths').disabled = running;
      $('syncStart').disabled = running;
      $('syncConnect').textContent = window.google?.accounts?.oauth2 ? 'Google 계정 선택' : 'Google 연결 준비';
      $('syncStart').textContent = active ? '지금 동기화' : '이 근무표로 동기화 시작';
    }

    function resetSession() {
      controller?.abort();
      clearTimeout(expiry);
      controller = connection = profile = preview = null;
      active = running = pending = false;
      $('syncAccount').textContent = '';
      $('syncPreview').value = '';
      controls();
    }

    function stop(reason = '이 기기에서 연결을 해제했습니다.') {
      resetSession();
      saved = {};
      localStorage.removeItem(configKey);
      $('syncClient').value = '';
      updateNotes({});
      controls();
      message(reason);
    }

    function refreshPreview() {
      preview = api.plan(getData(), Number($('syncMonths').value));
      const last = preview.events.at(-1).extendedProperties.private.shiftcalDay;
      $('syncPeriod').textContent = preview.first + ' ~ ' + last + ' · 총 ' + preview.events.length + '일';
      $('syncFirstRun').hidden = active || preview.events.length < 90;
      $('syncPreview').value = preview.preview;
    }

    function open() {
      if (profile) refreshPreview();
      controls();
      $('syncDialog').showModal();
      $('syncDialog').querySelector('.sync-panel').scrollTop = 0;
    }

    function loadGoogle() {
      if (script) return;
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      $('syncConnect').disabled = true;
      message('Google 인증을 준비하고 있습니다.');
      script.onload = () => {
        controls();
        message('Google 계정을 선택해 주세요. 아직 일정은 전송되지 않습니다.');
      };
      script.onerror = () => {
        script.remove();
        script = null;
        controls();
        message('Google 인증을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.', true);
      };
      document.head.append(script);
    }

    function authorize() {
      const clientId = $('syncClient').value.trim();
      if (!api.isClientId(clientId)) {
        message('웹 애플리케이션용 클라이언트 ID를 확인해 주세요. 보안 비밀은 입력하지 마세요.', true);
        $('syncClient').focus();
        return;
      }
      if (!navigator.onLine) return message('인터넷에 연결한 뒤 다시 시도해 주세요.', true);
      if (!window.google?.accounts?.oauth2) return loadGoogle();
      controller = new AbortController();
      const { signal } = controller;
      controls();
      message('Google 계정을 확인하고 있습니다.');
      function fail(reason) {
        if (signal.aborted) return;
        resetSession();
        message(reason, true);
      }
      try {
        const oauth = window.google.accounts.oauth2;
        oauth.initTokenClient({
          client_id: clientId, scope: api.scopes.join(' '), include_granted_scopes: false,
          prompt: 'select_account',
          error_callback: () => fail('인증 창을 열 수 없거나 닫았습니다. 팝업을 허용하고 다시 시도해 주세요.'),
          callback: async result => {
            if (signal.aborted) return;
            if (!result.access_token || !oauth.hasGrantedAllScopes(result, ...api.scopes)) {
              return fail('필요한 캘린더 권한을 모두 허용한 후 다시 연결해 주세요.');
            }
            try {
              connection = api.client(result.access_token, signal);
              expiry = setTimeout(() => fail('인증이 만료됐습니다. 다시 연결해 주세요.'), (Number(result.expires_in) || 3600) * 1000);
              const found = await connection.discover();
              if (signal.aborted) return;
              profile = found;
              $('syncAccount').textContent = found.account;
              refreshPreview();
              controls();
              message('계정과 전송할 근무표를 확인해 주세요.');
              $('syncDialog').querySelector('.sync-panel').scrollTop = 0;
            } catch (error) {
              fail(error instanceof TypeError ? '연결에 실패했습니다. 네트워크를 확인해 주세요.' : error.message);
            }
          },
        }).requestAccessToken();
      } catch {
        fail('인증을 시작하지 못했습니다. 클라이언트 ID와 등록한 원본 주소를 확인해 주세요.');
      }
    }

    async function sync(confirm = false) {
      if (!profile || (!active && !confirm)) return;
      if (running) { pending = true; return; }
      if (!navigator.onLine) return message(active ? '오프라인 · 다시 연결되면 동기화합니다.' : '인터넷에 연결한 뒤 동기화를 시작해 주세요.');
      const months = Number($('syncMonths').value);
      const range = api.plan(getData(), months);
      if (!active && range.preview !== preview.preview) {
        refreshPreview();
        return message('근무표가 변경됐습니다. 다시 확인해 주세요.', true);
      }
      const { signal } = controller;
      running = true;
      controls();
      try {
        message('전용 캘린더를 확인하고 있습니다.');
        if (!active) {
          const clientId = $('syncClient').value.trim();
          if (saved.account !== profile.account || saved.clientId !== clientId) updateNotes({});
          remember({ connected: true, clientId, confirmedMonths: months, account: profile.account,
            notes: saved.account === profile.account && saved.clientId === clientId ? saved.notes : {} });
          await connection.ensureCalendars(profile);
          if (signal.aborted) return;
          active = true;
        }
        const notes = await connection.sync(profile.ids, range, (count, total) => {
          if (!signal.aborted) message('변경된 근무 반영 중 · ' + count + '/' + total);
        });
        if (signal.aborted) return;
        remember({ ...saved, notes });
        $('syncFirstRun').hidden = true;
        updateNotes(notes);
        const time = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
        message('동기화 완료 · ' + time);
      } catch (error) {
        if (signal.aborted) return;
        if (error.status === 401) resetSession();
        else if (error.status && [403, 404, 409, 412].includes(error.status)) active = false;
        const network = error instanceof TypeError || !navigator.onLine;
        message(network ? '연결을 확인해 주세요. 완료되지 않은 변경은 다음 동기화 때 다시 시도합니다.' :
          error.name === 'QuotaExceededError' ? '브라우저 저장 공간을 확인해 주세요.' : error.message, true);
      } finally {
        if (!signal.aborted) {
          running = false;
          controls();
          if (pending) {
            pending = false;
            sync();
          }
        }
      }
    }

    function changed() {
      if (profile) refreshPreview();
      if (active) sync();
      else if (saved.connected) message('근무표가 바뀌었습니다. 다시 연결해 주세요.');
    }

    $('openSync').onclick = open;
    $('calendarSyncStatus').onclick = open;
    $('closeSync').onclick = () => $('syncDialog').close();
    $('syncConnect').onclick = authorize;
    $('syncStart').onclick = () => sync(true);
    $('syncMonths').onchange = () => {
      active = false;
      refreshPreview();
      controls();
      message('기간을 확인한 뒤 동기화를 시작해 주세요.');
    };
    $('syncStop').onclick = () => stop();
    $('syncClient').oninput = controls;
    window.addEventListener('online', () => sync());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) sync();
    });
    window.addEventListener('storage', event => {
      if (!controller && !saved.connected) return;
      if (event.key === 'shiftcal-web-v1' || event.key === configKey || event.key === null) {
        resetSession();
        updateNotes({});
        $('syncConnect').disabled = true;
        message('다른 탭에서 내용이 바뀌었습니다. 새로고침해 주세요.', true);
      }
    });
    setInterval(() => {
      if (!document.hidden && !running) sync();
    }, 120000);
    if (saved.connected) message('마지막으로 받은 메모 표시 중 · 다시 연결');
    controls();
    return { changed, stop };
  }

  window.ShiftCalendarUI = { setup };
})();
