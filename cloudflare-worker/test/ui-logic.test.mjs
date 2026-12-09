// 웹 라라톡(라라 채팅 탭) 화면 로직 테스트 — index.html 안의 wb* 코드를 그대로 떼어 내
// 작은 가짜 DOM 위에서 실행한다. 실제 worker.js + 가짜 피클(dev-server)에 붙어
// 연결 → 대화 불러오기 → 전송 → 사진 첨부 → 카드 답변 → 3초 폴링까지 확인한다.
//
//   node cloudflare-worker/test/ui-logic.test.mjs [포트]

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PORT = Number(process.argv[2] || 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const PIN = 'e2e-pin';

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const start = html.indexOf('const WB_KEY_URL');
const end = html.indexOf('\nloadReplyState();', start);
if (start < 0 || end < 0) throw new Error('index.html 에서 라라 채팅 코드를 찾지 못했습니다');
const section = html.slice(start, end);

// ── 아주 작은 가짜 DOM ──────────────────────────────────────────────────────
function makeElement(id) {
  const classes = new Set();
  const el = {
    id,
    tagName: 'DIV',
    value: '',
    textContent: '',
    innerHTML: '',
    style: {},
    disabled: false,
    type: 'text',
    href: '',
    src: '',
    alt: '',
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c);
        else classes.delete(c);
        return on;
      },
    },
    setAttribute() {},
    getAttribute() {
      return null;
    },
    removeAttribute() {},
    appendChild() {},
    focus() {},
    closest() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
  };
  return el;
}

const elements = new Map();
const document = {
  hidden: false,
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  },
  createElement(tag) {
    const el = makeElement('created-' + tag);
    el.tagName = String(tag).toUpperCase();
    return el;
  },
  addEventListener() {},
  querySelectorAll() {
    return [];
  },
};

const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const blobUrls = new Set();
const URLStub = {
  createObjectURL: () => {
    const u = 'blob:fake/' + Math.random().toString(36).slice(2);
    blobUrls.add(u);
    return u;
  },
  revokeObjectURL: (u) => blobUrls.delete(u),
};

const windowStub = {
  innerWidth: 1200,
  open: () => null,
  addEventListener() {},
  matchMedia: () => ({ matches: true }),
};

const toasts = [];

function loadUi() {
  const factory = new Function(
    'document',
    'window',
    'localStorage',
    'fetch',
    'CSS',
    'URL',
    'showToast',
    'currentView',
    'setInterval',
    'clearInterval',
    'setTimeout',
    'console',
    section +
      '\nreturn { wb, wbInit, wbSave, wbConnect, wbSend, wbPoll, wbRefresh, wbRender, wbMessageHtml, wbMerge, ' +
      'wbFilesPicked, wbAnswer, wbRenderPending, wbLoadOlder, wbClear, wbSetStatus };'
  );
  return factory(
    document,
    windowStub,
    localStorage,
    fetch,
    { escape: (s) => String(s).replace(/[^\w-]/g, (c) => '\\' + c) },
    URLStub,
    (m) => toasts.push(String(m)),
    'lara',
    setInterval,
    clearInterval,
    setTimeout,
    console
  );
}

let pass = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    failures.push({ name, e });
    console.log('  ✗ ' + name + ' — ' + (e && e.message ? e.message : e));
  }
}

async function ready() {
  const res = await fetch(BASE + '/api/health', { headers: { 'x-laratalk-pin': PIN } });
  return res.ok;
}

if (!(await ready())) {
  console.log('개발 서버가 없습니다. 먼저 `node cloudflare-worker/test/dev-server.mjs ' + PORT + '` 를 실행해 주세요.');
  process.exit(1);
}

console.log('\n[라라톡 웹 화면] 로직 테스트');
const ui = loadUi();

await test('wbInit: 저장된 주소·PIN을 칸에 채운다', () => {
  localStorage.setItem('lara_worker_url', BASE);
  localStorage.setItem('lara_worker_pin', PIN);
  ui.wbInit();
  assert.equal(ui.wb.url, BASE);
  assert.equal(ui.wb.pin, PIN);
  assert.equal(document.getElementById('wbUrl').value, BASE);
});

await test('wbSave: 연결하고 대화(3건)까지 불러온다', async () => {
  document.getElementById('wbUrl').value = BASE;
  document.getElementById('wbPin').value = PIN;
  await ui.wbSave();
  assert.equal(ui.wb.connected, true, 'PIN 연결 실패: ' + ui.wb.error);
  assert.equal(ui.wb.room.title, '라라');
  assert.equal(ui.wb.messages.length, 3);
  assert.equal(ui.wb.lastSeq, 3);
  assert.equal(ui.wb.loaded, true);
});

await test('wbRender: 말풍선·카드·날짜 구분선이 HTML로 그려진다', () => {
  ui.wbRender();
  const out = document.getElementById('wbBody').innerHTML;
  assert.match(out, /class="bubble"/);
  assert.match(out, /class="req-card"/);
  assert.match(out, /class="day-div"/);
  assert.ok(!out.includes('undefined'), 'HTML 에 undefined 가 섞이면 안 된다');
});

await test('wbMessageHtml: <bubble> 여러 개를 따로 그린다', () => {
  const out = ui.wbMessageHtml({ role: 'assistant', id: 'x', text: '<bubble>하나</bubble><bubble>둘</bubble>', at: 1765000000 });
  assert.equal((out.match(/class="bubble"/g) || []).length, 2);
  assert.match(out, /하나/);
  assert.match(out, /둘/);
});

await test('wbSend: 보내고, 피클이 돌려준 메아리와 합쳐진다', async () => {
  document.getElementById('wbInput').value = '테스트 메시지입니다';
  await ui.wbSend();
  assert.equal(document.getElementById('wbInput').value, '', '보내면 입력창을 비운다');
  assert.ok(ui.wb.messages.some(m => m.text === '테스트 메시지입니다'), '내 말풍선이 바로 뜬다');
  await ui.wbPoll();
  const mine = ui.wb.messages.filter(m => m.text === '테스트 메시지입니다');
  assert.equal(mine.length, 1, '메아리와 합쳐져 한 건만 남아야 한다');
  assert.equal(mine[0].local, false);
  assert.match(document.getElementById('wbBody').innerHTML, /테스트 메시지입니다/);
});

await test('wbPoll: 새 답장이 3초 폴링으로 들어온다', async () => {
  const r = await fetch(BASE + '/__test/emit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ role: 'assistant', id: 'a-poll-1', text: '<bubble>폴링으로 들어온 답장이에요.</bubble>' }),
  });
  assert.equal(r.status, 200);
  await ui.wbPoll();
  assert.ok(ui.wb.messages.some(m => m.id === 'a-poll-1'), '새 답장이 합쳐져야 한다');
  assert.match(document.getElementById('wbBody').innerHTML, /폴링으로 들어온 답장이에요/);
});

await test('wbFilesPicked: 사진을 올리고 대기 칩으로 보여 준다', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const file = new Blob([png], { type: 'image/png' });
  file.name = '테스트사진.png';
  const input = { files: [file], value: 'x' };
  await ui.wbFilesPicked(input);
  assert.equal(ui.wb.pending.length, 1, '대기 첨부가 하나여야 한다');
  assert.equal(ui.wb.pending[0].state, 'done');
  assert.match(ui.wb.pending[0].ref, /^attachments\//);
  assert.match(document.getElementById('wbAttRow').innerHTML, /테스트사진\.png/);
});

await test('wbSend: 사진을 실어 보내고 대기 칩을 비운다', async () => {
  document.getElementById('wbInput').value = '사진 보냅니다';
  await ui.wbSend();
  assert.equal(ui.wb.pending.length, 0);
  const sent = ui.wb.messages.filter(m => m.text === '사진 보냅니다');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachments.length, 1);
  assert.match(document.getElementById('wbBody').innerHTML, /img class="md-img"|data-att=/);
});

await test('wbAnswer: 선택 카드에 답하면 서버로 나간다', async () => {
  const card = ui.wb.messages.find(m => m.role === 'agent_request');
  assert.ok(card, '카드 메시지가 있어야 한다');
  await ui.wbAnswer(card.id, 'opt-1');
  assert.equal(ui.wb.reqStates.get(card.id), 'sent');
  ui.wbRender();
  assert.match(document.getElementById('wbBody').innerHTML, /답변을 보냈어요/);
});

await test('PIN이 틀리면 연결되지 않고 안내한다', async () => {
  ui.wb.pin = 'wrong-pin';
  const ok = await ui.wbConnect(true);
  assert.equal(ok, false);
  assert.equal(ui.wb.connected, false);
  assert.match(document.getElementById('wbStatus').textContent, /PIN/);
  ui.wb.pin = PIN;
});

await test('wbClear: 저장 정보를 지운다', () => {
  ui.wbClear();
  assert.equal(localStorage.getItem('lara_worker_url'), null);
  assert.equal(localStorage.getItem('lara_worker_pin'), null);
  assert.equal(ui.wb.messages.length, 0);
});

console.log(`\n결과: ${pass}개 통과, ${failures.length}개 실패\n`);
if (failures.length) {
  for (const f of failures) console.log('실패: ' + f.name + '\n' + (f.e && f.e.stack ? f.e.stack : f.e));
  process.exit(1);
}
