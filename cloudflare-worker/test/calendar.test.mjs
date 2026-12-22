// 📅 라라랜드 오피스 홈 · 5개 카테고리 · 구글 캘린더(.ics) 파싱/Worker 중계 검증
//   node --test cloudflare-worker/test/calendar.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import worker, { calendarUrlAllowed } from '../worker.js';

const HERE = new URL('.', import.meta.url);
const html = fs.readFileSync(new URL('../../index.html', HERE), 'utf8');
const sw = fs.readFileSync(new URL('../../sw.js', HERE), 'utf8');
const script = (html.match(/<script id="rtCalendarScript">([\s\S]*?)<\/script>/) || [])[1];
assert.ok(script, 'index.html 에 #rtCalendarScript 블록이 있어야 합니다');

const NOW = new Date('2026-12-22T08:40:00+09:00');
const GOOGLE_PRIMARY = 'https://calendar.google.com/calendar/ical/seongbin%40gmail.com/private-aaa/basic.ics';
const GOOGLE_CUSTOMER = 'https://calendar.google.com/calendar/ical/customer%40gmail.com/private-bbb/basic.ics';
const PIN = 'pin-2468';
const ORIGIN = 'https://ssongbin58.github.io';

const SAMPLE_ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'BEGIN:VEVENT',
  'UID:single-1@google.com',
  'DTSTART;TZID=Asia/Seoul:20261222T093000',
  'DTEND;TZID=Asia/Seoul:20261222T103000',
  'SUMMARY:정진석님 투싼 전시차 배정 잡기',
  'LOCATION:어등대리점',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:utc-2@google.com',
  'DTSTART:20261222T000000Z',
  'DTEND:20261222T010000Z',
  'SUMMARY:UTC 9시 일정\\, 쉼표 포함',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:allday-3@google.com',
  'DTSTART;VALUE=DATE:20261223',
  'DTEND;VALUE=DATE:20261225',
  'SUMMARY:수목 종일 일정',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:weekly-4@google.com',
  'DTSTART;TZID=Asia/Seoul:20261201T120000',
  'DTEND;TZID=Asia/Seoul:20261201T130000',
  'RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=10',
  'EXDATE;TZID=Asia/Seoul:20261224T120000',
  'SUMMARY:화목 정기 소통',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:folded-5@google.com',
  'DTSTART;TZID=Asia/Seoul:20261222T140000',
  'DTEND;TZID=Asia/Seoul:20261222T150000',
  'SUMMARY:접힌 제목',
  ' 이어지는 줄',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function stubEl(id) {
  const classes = new Set();
  const attrs = {};
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    checked: false,
    className: '',
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => { const on = force === undefined ? !classes.has(c) : !!force; if (on) classes.add(c); else classes.delete(c); return on; },
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    querySelectorAll: () => [],
    addEventListener() {},
  };
}

function makeCtx({ storage = {}, fetchImpl, els: presetEls = {} } = {}) {
  const els = new Map();
  const getEl = (id) => {
    if (!els.has(id)) els.set(id, Object.assign(stubEl(id), presetEls[id] || {}));
    return els.get(id);
  };
  const store = new Map(Object.entries(storage));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const toasts = [];
  const document = {
    getElementById: getEl,
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    createElement: () => stubEl('created'),
  };
  const ctx = vm.createContext({
    document,
    window: { open() {}, addEventListener() {}, confirm: () => true },
    localStorage,
    fetch: fetchImpl || (async () => { throw new Error('no fetch'); }),
    URL,
    Intl,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    Set,
    Map,
    Promise,
    console,
    setTimeout,
    clearTimeout,
    showToast: (m) => toasts.push(String(m)),
    escAttr: (s) => String(s == null ? '' : s),
    currentView: 'home',
  });
  vm.runInContext(script, ctx);
  return { ctx, els, getEl, store, toasts };
}

/* ── index.html 구조 ── */
test('오피스 홈: 쿼터뷰 일러스트 + 5개 이름표 + 4남매 퀵 버튼 + 캘린더 카드', () => {
  assert.ok(html.includes('src="assets/raraland-office.png"'));
  assert.ok(fs.existsSync(new URL('../../assets/raraland-office.png', HERE)), 'assets/raraland-office.png 파일');
  for (const label of ['김성빈 대표 &amp; 라라', '라율', '고객·안부', '라엘', '마케팅', '라봄', '영업·견적', '라오', 'PC 개발']) assert.ok(html.includes(label), label);
  assert.ok(html.includes('cc-office-quick') && html.includes('cc-pin-boss') && html.includes('cc-pin-layul') && html.includes('cc-pin-lael') && html.includes('cc-pin-labom') && html.includes('cc-pin-lao'));
  assert.ok(html.includes('오늘 일정 · 이번 주 일정') && html.includes('id="calendarBody"') && html.includes('캘린더 연결 설정'));
  assert.ok(html.includes('아직 캘린더가 연결되지 않았어요'));
  assert.ok(html.includes('id="calModal"') && html.includes('id="calPrimaryUrl"') && html.includes('id="calCustomerUrl"'));
  // 모바일: 좁은 화면에서는 이미지 위 이름표를 숨기고 4남매 퀵 버튼 그리드를 보여 준다
  assert.ok(/@media \(max-width: 720px\) \{ \.cc-pin \{ display: none; \} \.cc-office-quick \{ grid-template-columns: 1fr 1fr; \} \}/.test(html));
});

test('5개 카테고리 사이드바: 오피스 홈 · 영업·견적실 · 고객·안부실 · 마케팅실 · 개발·PC실', () => {
  for (const name of ['오피스 홈', '영업·견적실', '고객·안부실', '마케팅실', '개발·PC실']) assert.ok(html.includes(name), name);
  for (const item of ['단일 안내', '차종 비교', '답문의', '더블픽 안내', '주행거리 패널티', '예측물량 조회', '수당 계산기', '고객·안부', '가망고객', '고객관리센터 실행', '스레드 마케팅', '스하리 현황', 'PC 작업 (코덱스·제미니)', '전기차 업무센터 실행', '작업 보관함', '라라 채팅']) {
    assert.ok(html.includes(item), item);
  }
  for (const cat of ['sales', 'care', 'marketing', 'dev']) assert.ok(html.includes(`data-rt-cat-toggle="${cat}"`));
  assert.ok(html.includes('function rtToggleCat(id)') && html.includes('function rtToolOpen(id)') && html.includes('function rtOpenToolConfig()'));
  assert.ok(html.includes('id="toolModal"') || html.includes('id="rtToolModal"'));
  assert.ok(html.includes('id="shariView"') && html.includes('id="marketingView"'));
  assert.ok(/CACHE = 'raratalk-v9'/.test(sw) && sw.includes('./assets/raraland-office.png'));
});

/* ── 캘린더 파싱 (브라우저 스크립트) ── */
test('캘린더 스크립트: 주소 검증·오늘(KST) 창', () => {
  const { ctx } = makeCtx();
  assert.equal(vm.runInContext(`calIsIcsUrl(${JSON.stringify(GOOGLE_PRIMARY)})`, ctx), true);
  assert.equal(vm.runInContext(`calIsIcsUrl('http://calendar.google.com/calendar/ical/a/private-b/basic.ics')`, ctx), false);
  assert.equal(vm.runInContext(`calIsIcsUrl('https://evil.example/a.ics')`, ctx), false);
  const s = vm.runInContext(`calSanitize({primary:${JSON.stringify(GOOGLE_PRIMARY)},customer:'https://evil.example/a.ics'})`, ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), { primary: GOOGLE_PRIMARY, customer: '' });
  const w = vm.runInContext(`calWindow(new Date(${JSON.stringify(NOW.toISOString())}))`, ctx);
  assert.equal(w.today, '2026-12-22');
  assert.equal(w.todayLabel, '12월 22일 화요일');
  assert.deepEqual(JSON.parse(JSON.stringify(w.days)), ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29']);
});

test('캘린더 스크립트: .ics 를 오늘·이번 주 일정으로 파싱한다 (TZID·UTC·종일·RRULE/EXDATE·접힌 줄)', () => {
  const { ctx } = makeCtx();
  const evs = JSON.parse(JSON.stringify(vm.runInContext(`calParseIcs(${JSON.stringify(SAMPLE_ICS)}, { now: new Date(${JSON.stringify(NOW.toISOString())}) })`, ctx)));
  const titles = evs.map((e) => e.summary);
  assert.ok(titles.includes('정진석님 투싼 전시차 배정 잡기'));
  assert.ok(titles.includes('UTC 9시 일정, 쉼표 포함'));
  assert.ok(titles.includes('수목 종일 일정'));
  assert.ok(titles.includes('화목 정기 소통'));
  assert.ok(titles.includes('접힌 제목이어지는 줄'));
  const normal = evs.find((e) => e.uid === 'single-1@google.com');
  assert.equal(normal.date, '2026-12-22');
  assert.equal(normal.startTime, '09:30');
  assert.equal(normal.endTime, '10:30');
  const utc = evs.find((e) => e.uid === 'utc-2@google.com');
  assert.equal(utc.date, '2026-12-22');
  assert.equal(utc.startTime, '09:00');
  const weekly = evs.filter((e) => e.uid === 'weekly-4@google.com').map((e) => e.date).sort();
  assert.deepEqual(weekly, ['2026-12-22', '2026-12-29'], '12/24(목)은 EXDATE, 12/29(화)는 포함');
  const feed = JSON.parse(JSON.stringify(vm.runInContext(`calBuildFeed([{key:'primary',label:'기본 캘린더',ics:${JSON.stringify(SAMPLE_ICS)}}], new Date(${JSON.stringify(NOW.toISOString())}))`, ctx)));
  assert.equal(feed.configured, true);
  assert.equal(feed.days.length, 8);
  assert.ok(feed.todayEvents.some((e) => e.summary === '정진석님 투싼 전시차 배정 잡기' && e.time === '09:30~10:30'));
  assert.ok(feed.days[1].events.some((e) => e.summary === '수목 종일 일정' && e.time === '종일'));
  assert.ok(feed.days[2].events.some((e) => e.summary === '수목 종일 일정'));
  assert.ok(feed.days[7].events.some((e) => e.summary === '화목 정기 소통'));
});

test('캘린더 카드: 연결 전 안내 → 설정 저장 → 직접/Worker 중계로 읽어 오기', async () => {
  // 연결 전
  const a = makeCtx();
  vm.runInContext('calRefresh(true)', a.ctx);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(a.getEl('calendarBody').innerHTML.includes('아직 캘린더가 연결되지 않았어요'));
  assert.equal(a.getEl('calStatus').textContent, '연결 전');

  // 잘못된 주소는 저장하지 않고 안내
  a.getEl('calPrimaryUrl').value = 'https://evil.example/a.ics';
  a.getEl('calCustomerUrl').value = '';
  vm.runInContext('calSaveSettings()', a.ctx);
  assert.match(a.getEl('calModalError').textContent, /Google Calendar/);
  assert.equal(a.store.has('raratalk.calendar.v1'), false);

  // 직접 fetch 성공
  const directCalls = [];
  const b = makeCtx({
    fetchImpl: async (url) => { directCalls.push(String(url)); return { ok: true, status: 200, text: async () => SAMPLE_ICS }; },
  });
  b.getEl('calPrimaryUrl').value = GOOGLE_PRIMARY;
  b.getEl('calCustomerUrl').value = GOOGLE_CUSTOMER;
  vm.runInContext('calSaveSettings()', b.ctx);
  for (let i = 0; i < 30 && vm.runInContext('calState.loading', b.ctx); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(directCalls.length, 2);
  assert.equal(b.getEl('calStatus').textContent, '연결됨');
  assert.ok(b.getEl('calendarBody').innerHTML.includes('정진석님 투싼 전시차 배정 잡기'));
  assert.ok(b.getEl('calendarBody').innerHTML.includes('오늘'));
  assert.ok(b.getEl('calendarBody').innerHTML.includes('이번 주'));
  assert.equal(JSON.parse(b.store.get('raratalk.calendar.v1')).primary, GOOGLE_PRIMARY);

  // 직접 fetch 가 막히면 라라 채팅 Worker(/api/calendar)로 중계
  const calls = [];
  const c = makeCtx({
    storage: { 'raratalk.calendar.v1': JSON.stringify({ primary: GOOGLE_PRIMARY, customer: '' }), lara_worker_url: 'https://laratalk.example.workers.dev/', lara_worker_pin: 'pin-1234' },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), headers: (init && init.headers) || {} });
      if (String(url).includes('/api/calendar?url=')) return { ok: true, status: 200, text: async () => SAMPLE_ICS };
      if (String(url).includes('calendar.google.com')) throw new Error('CORS blocked');
      throw new Error('unexpected ' + url);
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  calls.length = 0; // 초기 calInit 이 읽은 호출은 빼고 calFetchSource 만 본다
  const res = JSON.parse(JSON.stringify(await vm.runInContext(`calFetchSource(${JSON.stringify(GOOGLE_PRIMARY)})`, c.ctx)));
  assert.equal(res.ok, true);
  assert.ok(res.text.includes('BEGIN:VCALENDAR'));
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.startsWith('https://laratalk.example.workers.dev/api/calendar?url='));
  assert.ok(calls[1].url.includes(encodeURIComponent(GOOGLE_PRIMARY)));
  assert.equal(calls[1].headers['x-laratalk-pin'], 'pin-1234');

  // 둘 다 막히면 이유를 남긴다
  const d = makeCtx({ fetchImpl: async () => { throw new Error('offline'); } });
  const fail = JSON.parse(JSON.stringify(await vm.runInContext(`calFetchSource(${JSON.stringify(GOOGLE_PRIMARY)})`, d.ctx)));
  assert.equal(fail.ok, false);
  assert.match(fail.error, /Worker/);
});

test('스하리 현황·마케팅: 화면 요소와 저장 함수가 index.html 에 있다', () => {
  for (const id of ['shariView', 'marketingView', 'shariChecklist', 'shariLikes', 'shariFollows', 'shariReposts', 'shariMemo', 'shariHistory', 'rtMarketingMemo']) {
    assert.ok(new RegExp('id="' + id + '"').test(html), id);
  }
  for (const fn of ['function shariSave()', 'function shariRender()', 'function shariToggleStep(', 'function shariClearToday()', 'function rtSaveMarketingMemo()', 'function rtSyncNavCats()']) {
    assert.ok(html.includes(fn), fn);
  }
  assert.ok(html.includes('raratalk.shari.v1') && html.includes('raratalk.marketing.memo') && html.includes('raratalk.tools.v1'));
});

/* ── Cloudflare Worker 캘린더 중계 ── */
test('Worker /api/calendar: Google iCal 주소만 PIN 보호 아래 중계한다', async () => {
  assert.equal(calendarUrlAllowed(GOOGLE_PRIMARY), true);
  for (const bad of ['', 'http://calendar.google.com/calendar/ical/a/private-b/basic.ics', 'https://evil.example/a.ics', 'https://calendar.google.com/evil', 'https://user:pass@calendar.google.com/calendar/ical/a/private-b/basic.ics']) {
    assert.equal(calendarUrlAllowed(bad), false, bad);
  }
  const origFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init: init || {} };
    return new Response(SAMPLE_ICS, { status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8' } });
  };
  const env = { LARATALK_PIN: PIN, LARATALK_ORIGINS: ORIGIN };
  const call = (path, headers) => worker.fetch(new Request('https://laratalk.test' + path, { headers }), env);
  try {
    const res = await call('/api/calendar?url=' + encodeURIComponent(GOOGLE_PRIMARY), { 'x-laratalk-pin': PIN, origin: ORIGIN });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
    assert.match(res.headers.get('content-type') || '', /text\/calendar/);
    assert.match(await res.text(), /BEGIN:VCALENDAR/);
    assert.equal(captured.url, GOOGLE_PRIMARY);

    const bad = await call('/api/calendar?url=' + encodeURIComponent('https://evil.example/a.ics'), { 'x-laratalk-pin': PIN, origin: ORIGIN });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'bad_calendar_url');

    const nopin = await call('/api/calendar?url=' + encodeURIComponent(GOOGLE_PRIMARY), { origin: ORIGIN });
    assert.equal(nopin.status, 401);

    globalThis.fetch = async () => new Response('nope', { status: 404 });
    const notFound = await call('/api/calendar?url=' + encodeURIComponent(GOOGLE_PRIMARY), { 'x-laratalk-pin': PIN, origin: ORIGIN });
    assert.equal(notFound.status, 502);
    assert.equal((await notFound.json()).error, 'calendar_failed');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('오늘 일정 · 이번 주 일정 카드: 오늘은 내용 높이만큼, 이번 주는 내부 스크롤로 컴팩트하게', () => {
  // 2열 그리드가 두 열을 같은 높이로 늘리지 않는다(오늘 박스가 자기 내용 높이만큼만 차지).
  const grid = (html.match(/\.cc-cal-grid\s*\{[^}]*\}/) || [''])[0];
  assert.match(grid, /align-items:\s*start/);
  // 오른쪽 '이번 주' 목록은 260~280px 최대 높이의 내부 스크롤 영역이다.
  const list = (html.match(/\.cc-cal-weeklist\s*\{[^}]*\}/) || [''])[0];
  const maxHeight = list.match(/max-height:\s*(\d+)px/);
  assert.ok(maxHeight && Number(maxHeight[1]) >= 260 && Number(maxHeight[1]) <= 280, 'max-height 260~280px: ' + list);
  assert.match(list, /overflow-y:\s*auto/);
  // 오늘·이번 주 여백과 일정 행 간격을 타이트하게 다듬었다.
  assert.match((html.match(/\.cc-calendar\s*\{[^}]*\}/) || [''])[0], /padding:\s*14px 16px/);
  assert.match((html.match(/\.cc-cal-event\s*\{[^}]*\}/) || [''])[0], /padding:\s*3px 0/);
  // 이번 주 목록만 스크롤 상자로 감싸고, 오늘 박스는 그대로 둔다.
  assert.ok(html.includes('<div class="cc-cal-weeklist">\' + weekHtml + \'</div>'));
  // 서비스워커 캐시를 한 단계 올려 폰·PC 가 새 화면을 받는다.
  assert.ok(/CACHE = 'raratalk-v9'/.test(sw));
});
