// 워커 단위 테스트 — Worker 의 fetch 핸들러를 Node 에서 그대로 불러 가짜 피클·카카오로 돌린다.
//
//   node cloudflare-worker/test/worker.test.mjs
//
// 확인하는 것: CORS, PIN(401), 카카오 start/paste, PC 세션 등록, 방/메시지 조회,
// 메시지 전송, 첨부(base64·multipart·이진 업로드·프록시), 토큰 자동 갱신, 세션 만료 처리.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import worker, { loadSession, decodeJwtExp, attachmentMime, originAllowed, parseCode } from '../worker.js';
import { startMockPickle, makeJwt } from './mock-pickle.mjs';

// Node 18 에는 전역 crypto(WebCrypto)가 없어서 테스트할 때만 채워 준다.
// Cloudflare Workers 에서는 처음부터 전역으로 있다.
if (typeof globalThis.crypto === 'undefined') {
  globalThis.crypto = (await import('node:crypto')).webcrypto;
}

const PIN = 'pin-2468';
const ORIGIN = 'https://ssongbin58.github.io';

function makeKV() {
  const map = new Map();
  return {
    _map: map,
    async get(k) {
      return map.has(k) ? map.get(k) : null;
    },
    async put(k, v) {
      map.set(k, String(v));
    },
    async delete(k) {
      map.delete(k);
    },
    async list() {
      return { keys: [...map.keys()].map((name) => ({ name })) };
    },
  };
}

async function setup({ token } = {}) {
  const mock = await startMockPickle(token ? { token } : {});
  const kv = makeKV();
  const env = {
    LARATALK_KV: kv,
    LARATALK_PIN: PIN,
    LARATALK_ORIGINS: ORIGIN,
    LARATALK_BASE_URL: mock.baseUrl,
    LARATALK_KAKAO_TOKEN_URL: mock.baseUrl + '/oauth/token',
    LARATALK_KAKAO_AUTHORIZE_URL: 'https://kauth.kakao.com/oauth/authorize',
  };
  return { mock, kv, env };
}

async function call(env, path, { method = 'GET', pin = PIN, body, headers = {}, origin, rawBody } = {}) {
  const h = { ...headers };
  if (origin !== null) h.origin = origin === undefined ? ORIGIN : origin;
  if (pin !== null) h['x-laratalk-pin'] = pin;
  const init = { method, headers: h };
  if (rawBody !== undefined) init.body = rawBody;
  else if (body !== undefined) {
    if (body instanceof FormData) init.body = body;
    else if (body instanceof Uint8Array) init.body = body;
    else {
      h['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  const res = await worker.fetch(new Request('https://laratalk.test' + path, init), env);
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text, headers: res.headers };
}

function sessionOf(kv) {
  const raw = kv._map.get('session');
  return raw ? JSON.parse(raw) : null;
}

async function seedSession(env, kv, mock, { token = mock.state.token, jwtExp = 300, roomId = 'mock-room' } = {}) {
  await kv.put(
    'session',
    JSON.stringify({
      login_session_token: token,
      login_session_jwt: makeJwt(jwtExp),
      device_id: 'DEV-TEST',
      room_id: roomId,
      room_title: '라라',
      source: 'test',
    }),
  );
}

// ── 아주 작은 테스트 러너 ────────────────────────────────────────────────────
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

console.log('\n[laratalk worker] 단위 테스트');

// ── 1. 순수 함수 ────────────────────────────────────────────────────────────
await test('attachmentMime: 확장자로 형식 판단', () => {
  assert.equal(attachmentMime('a.PNG'), 'image/png');
  assert.equal(attachmentMime('b.pdf'), 'application/pdf');
  assert.equal(attachmentMime('noext'), null);
  assert.equal(attachmentMime('x.exe'), null);
});

await test('originAllowed: github.io·localhost 만 허용', () => {
  const env = { LARATALK_ORIGINS: ORIGIN };
  assert.equal(originAllowed(ORIGIN, env), true);
  assert.equal(originAllowed('http://localhost:5173', env), true);
  assert.equal(originAllowed('http://127.0.0.1:8080', env), true);
  assert.equal(originAllowed('https://evil.example', env), false);
  assert.equal(originAllowed('', env), true);
});

await test('parseCode: 커스텀 스킴 주소에서 code 추출 / 잘못된 입력 거부', () => {
  const scheme = 'kakao41aae57a320049f89503212f8452b399://oauth';
  assert.equal(parseCode(`${scheme}?code=abc123`), 'abc123');
  assert.equal(parseCode('plain-code'), 'plain-code');
  assert.throws(() => parseCode('https://example.com/?code=abc'));
  assert.throws(() => parseCode(`${scheme}?error=access_denied`));
  assert.throws(() => parseCode(''));
});

// ── 2. CORS · PIN ───────────────────────────────────────────────────────────
{
  const { mock, env } = await setup();

  await test('CORS preflight: 허용 주소면 204 + allow-origin', async () => {
    const r = await call(env, '/api/health', { method: 'OPTIONS', pin: null });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
    assert.match(r.headers.get('access-control-allow-headers') || '', /x-laratalk-pin/);
  });

  await test('CORS: 허용 밖 주소는 403 origin_not_allowed', async () => {
    const r = await call(env, '/api/health', { origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(r.data.error, 'origin_not_allowed');
  });

  await test('PIN 없음 → 401 pin_required', async () => {
    const r = await call(env, '/api/health', { pin: null });
    assert.equal(r.status, 401);
    assert.equal(r.data.error, 'pin_required');
  });

  await test('PIN 틀림 → 401 pin_invalid', async () => {
    const r = await call(env, '/api/health', { pin: 'nope' });
    assert.equal(r.status, 401);
    assert.equal(r.data.error, 'pin_invalid');
  });

  await test('PIN 맞음 → health 200, 아직 연결 전', async () => {
    const r = await call(env, '/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.connected, false);
    assert.equal(r.data.app, 'laratalk-worker');
  });

  await test('KV 바인딩이 없으면 500 kv_missing (안내 문구 포함)', async () => {
    const bare = { LARATALK_PIN: PIN };
    const r = await call(bare, '/api/health');
    assert.equal(r.status, 500);
    assert.equal(r.data.error, 'kv_missing');
    assert.match(r.data.message, /LARATALK_KV/);
  });

  await test('세션 없이 메시지 조회 → 409 not_connected', async () => {
    const r = await call(env, '/api/messages');
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'not_connected');
  });

  await mock.close();
}

// ── 3. 카카오 로그인 (start → paste) ────────────────────────────────────────
{
  const { mock, kv, env } = await setup();

  await test('kakao/start: 인가 URL + KV에 verifier 저장', async () => {
    const r = await call(env, '/api/auth/kakao/start', { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    const u = new URL(r.data.url);
    assert.equal(u.origin + u.pathname, 'https://kauth.kakao.com/oauth/authorize');
    assert.equal(u.searchParams.get('client_id'), '41aae57a320049f89503212f8452b399');
    assert.equal(u.searchParams.get('redirect_uri'), 'kakao41aae57a320049f89503212f8452b399://oauth');
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    const pending = JSON.parse(kv._map.get('auth:pending'));
    const expected = createHash('sha256').update(pending.verifier, 'utf8').digest('base64url');
    assert.equal(u.searchParams.get('code_challenge'), expected, 'PKCE S256 이 verifier 와 맞아야 한다');
  });

  await test('kakao/paste: 콜백 주소 → id_token → 피클 세션 저장 → 방까지', async () => {
    const r = await call(env, '/api/auth/kakao/paste', {
      method: 'POST',
      body: { text: 'kakao41aae57a320049f89503212f8452b399://oauth?code=good-code' },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.connected, true);
    assert.equal(r.data.room.id, 'mock-room');
    const s = sessionOf(kv);
    assert.equal(s.login_session_token, 'ls_mock_login');
    assert.equal(s.source, 'kakao');
    assert.ok(decodeJwtExp(s.login_session_jwt) > Math.floor(Date.now() / 1000));
    const k = mock.state.kakao.at(-1);
    assert.equal(k.code, 'good-code');
    assert.equal(k.ios_bundle_id, 'com.pickle.client');
    assert.equal(k.client_id, '41aae57a320049f89503212f8452b399');
    assert.ok(k.code_verifier && k.code_verifier.length >= 40);
    assert.equal(kv._map.get('auth:pending'), undefined, '성공하면 대기 verifier 는 지운다');
    assert.equal(mock.state.logins.at(-1).provider, 'kakao');
  });

  await test('kakao/paste: 대기 없이 붙여넣기 → 400 no_pending', async () => {
    const r = await call(env, '/api/auth/kakao/paste', { method: 'POST', body: { text: 'code-x' } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'no_pending');
  });

  await test('kakao/paste: 카카오가 거부하면 502 kakao_failed', async () => {
    await call(env, '/api/auth/kakao/start', { method: 'POST', body: {} });
    const r = await call(env, '/api/auth/kakao/paste', {
      method: 'POST',
      body: { text: 'kakao41aae57a320049f89503212f8452b399://oauth?code=bad-code' },
    });
    assert.equal(r.status, 502);
    assert.equal(r.data.error, 'kakao_failed');
  });

  await test('kakao/paste: 전화번호 인증이 필요한 계정은 안내하고 세션을 만들지 않는다', async () => {
    await call(env, '/api/auth/kakao/start', { method: 'POST', body: {} });
    const before = kv._map.get('session');
    const r = await call(env, '/api/auth/kakao/paste', {
      method: 'POST',
      body: { text: 'kakao41aae57a320049f89503212f8452b399://oauth?code=phone-wall' },
    });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'phone_verification_required');
    assert.equal(kv._map.get('session'), before);
  });

  await mock.close();
}

// ── 4. PC 세션 붙여넣기 + 메시지 ────────────────────────────────────────────
{
  const { mock, kv, env } = await setup();

  await test('auth/session: PC data/session.json 그대로 등록', async () => {
    const r = await call(env, '/api/auth/session', {
      method: 'POST',
      body: {
        login_session_token: mock.state.token,
        login_session_jwt: makeJwt(300),
        expires_at: '2026-12-20T00:00:00Z',
        user_id: 'user-live-test',
        device_id: 'PC-DEVICE',
        room_id: 'mock-room',
        room_title: '라라',
        saved_at: '2026-12-10T00:00:00Z',
      },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.connected, true);
    assert.equal(r.data.room.id, 'mock-room');
    const s = sessionOf(kv);
    assert.equal(s.source, 'session_json');
    assert.equal(s.device_id, 'PC-DEVICE');
  });

  await test('auth/session: 만료된 세션 문자열은 400 session_expired', async () => {
    const other = await setup();
    const r = await call(other.env, '/api/auth/session', {
      method: 'POST',
      body: { login_session_token: 'ls_dead_token', login_session_jwt: makeJwt(-100) },
    });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'session_expired');
    await other.mock.close();
  });

  await test('GET /api/messages: 최근 대화 + head_seq', async () => {
    const r = await call(env, '/api/messages?limit=10');
    assert.equal(r.status, 200);
    assert.equal(r.data.messages.length, 3);
    assert.equal(r.data.head_seq, 3);
    assert.equal(r.data.room.id, 'mock-room');
    assert.equal(r.data.messages[1].role, 'assistant');
  });

  await test('GET /api/messages?after_seq=: 새 것만(delta)', async () => {
    await call(env, '/api/messages');
    const emit = await call(env, '/api/messages'); // 상태 변화 없는 호출(연결 유지)
    assert.equal(emit.status, 200);
    const res = await fetch(mock.baseUrl + '/__mock/emit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'assistant', id: 'a-new', text: '새 답장' }),
    });
    assert.equal(res.status, 200);
    const r = await call(env, '/api/messages?after_seq=3');
    assert.equal(r.status, 200);
    assert.equal(r.data.messages.length, 1);
    assert.equal(r.data.messages[0].text, '새 답장');
    assert.equal(r.data.head_seq, 4);
  });

  await test('POST /api/messages: 글 전송', async () => {
    const r = await call(env, '/api/messages', { method: 'POST', body: { text: '  내일 일정 알려줘  ' } });
    assert.equal(r.status, 200, r.text);
    const sent = mock.state.sent.at(-1);
    assert.equal(sent.text, '내일 일정 알려줘');
    assert.ok(r.data.client_msg_id && sent.client_msg_id === r.data.client_msg_id);
    assert.equal(sent.in_call, false);
  });

  await test('POST /api/messages: 빈 내용은 400', async () => {
    const r = await call(env, '/api/messages', { method: 'POST', body: { text: '   ' } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'empty');
  });

  await test('POST /api/messages: 8,000자 넘으면 400', async () => {
    const r = await call(env, '/api/messages', { method: 'POST', body: { text: 'ㄱ'.repeat(8001) } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'too_long');
  });

  await test('POST /api/messages: 첨부 경로 검증(../ 차단)', async () => {
    const r = await call(env, '/api/messages', {
      method: 'POST',
      body: { text: 'x', attachments: [{ ref: 'attachments/../../etc/passwd' }] },
    });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'bad_ref');
  });

  await test('POST /api/read: 읽음 위치 기록', async () => {
    const r = await call(env, '/api/read', { method: 'POST', body: { seq: 4 } });
    assert.equal(r.status, 200);
    assert.equal(mock.state.read.at(-1).seq, 4);
  });

  await test('POST /api/answer: 카드 답변 중계', async () => {
    const r = await call(env, '/api/answer', {
      method: 'POST',
      body: { request_id: 'req-choice-1', action: 'answered', option_id: 'opt-1' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(mock.state.answers.at(-1).body.option_id, 'opt-1');
  });

  await test('GET /api/room: 방·캐릭터·내 정보', async () => {
    const r = await call(env, '/api/room');
    assert.equal(r.status, 200);
    assert.equal(r.data.room.title, '라라');
    assert.equal(r.data.character.name, '라라');
    assert.equal(r.data.me.handle, 'kimseongbin88');
  });

  await mock.close();
}

// ── 5. 첨부 ─────────────────────────────────────────────────────────────────
{
  const { mock, kv, env } = await setup();
  await seedSession(env, kv, mock);
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );

  await test('POST /api/upload: 이진 업로드 → ref·upload_id, 입력창 대기 등록', async () => {
    const r = await call(env, '/api/upload?filename=%EC%82%AC%EC%A7%84.png', {
      method: 'POST',
      rawBody: new Uint8Array(PNG),
      headers: { 'content-type': 'image/png' },
    });
    assert.equal(r.status, 200, r.text);
    assert.match(r.data.ref, /^attachments\//);
    assert.equal(r.data.mime, 'image/png');
    assert.equal(r.data.kind, 'image');
    assert.equal(r.data.size, PNG.length);
    assert.ok(mock.state.pending.has(r.data.upload_id));
    const up = mock.state.uploads.at(-1);
    assert.equal(up.bytes, PNG.length);
    assert.equal(up.mime, 'image/png');
  });

  await test('POST /api/upload: 받지 않는 확장자는 415', async () => {
    const r = await call(env, '/api/upload?filename=virus.exe', {
      method: 'POST',
      rawBody: new Uint8Array([1, 2, 3]),
      headers: { 'content-type': 'application/octet-stream' },
    });
    assert.equal(r.status, 415);
    assert.equal(r.data.error, 'bad_type');
  });

  await test('POST /api/messages: 올린 첨부를 실어 보내고 대기를 푼다', async () => {
    const up = await call(env, '/api/upload?filename=%EC%82%AC%EC%A7%84.png', {
      method: 'POST',
      rawBody: new Uint8Array(PNG),
      headers: { 'content-type': 'image/png' },
    });
    const r = await call(env, '/api/messages', {
      method: 'POST',
      body: { text: '이 사진 봐줘', attachments: [{ ref: up.data.ref, upload_id: up.data.upload_id }] },
    });
    assert.equal(r.status, 200, r.text);
    const sent = mock.state.sent.at(-1);
    assert.deepEqual(sent.attachments, [up.data.ref]);
    assert.ok(mock.state.released.includes(up.data.upload_id), '보내기 직전에 pending 을 놓는다');
    assert.ok(!mock.state.pending.has(up.data.upload_id));
  });

  await test('POST /api/messages: base64 첨부도 업로드해서 보낸다', async () => {
    const r = await call(env, '/api/messages', {
      method: 'POST',
      body: {
        text: 'base64 사진',
        attachments: [{ name: 'b.png', mime: 'image/png', data_base64: PNG.toString('base64') }],
      },
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.attachments.length, 1);
    assert.match(mock.state.sent.at(-1).attachments[0], /^attachments\//);
  });

  await test('POST /api/messages: multipart/form-data (파일 + 글)', async () => {
    const form = new FormData();
    form.set('text', '폼으로 보내는 사진');
    form.set('file', new Blob([PNG], { type: 'image/png' }), 'form.png');
    const r = await call(env, '/api/messages', { method: 'POST', body: form });
    assert.equal(r.status, 200, r.text);
    const sent = mock.state.sent.at(-1);
    assert.equal(sent.text, '폼으로 보내는 사진');
    assert.equal(sent.attachments.length, 1);
  });

  await test('GET /api/attachment: 원본 바이트 중계', async () => {
    const up = mock.state.uploads.at(-1);
    const res = await worker.fetch(
      new Request('https://laratalk.test/api/attachment?id=' + encodeURIComponent(up.ref), {
        headers: { origin: ORIGIN, 'x-laratalk-pin': PIN },
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.equal(bytes.length, PNG.length);
  });

  await test('GET /api/attachment: 잘못된 경로는 400', async () => {
    const r = await call(env, '/api/attachment?id=secret.txt');
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'bad_ref');
  });

  await test('POST /api/upload/release: 첨부 취소', async () => {
    const up = await call(env, '/api/upload?filename=c.png', {
      method: 'POST',
      rawBody: new Uint8Array(PNG),
      headers: { 'content-type': 'image/png' },
    });
    const r = await call(env, '/api/upload/release', { method: 'POST', body: { upload_id: up.data.upload_id } });
    assert.equal(r.status, 200);
    assert.equal(r.data.released, true);
    assert.ok(!mock.state.pending.has(up.data.upload_id));
  });

  await mock.close();
}

// ── 6. 토큰 자동 갱신 · 세션 만료 ───────────────────────────────────────────
{
  const { mock, kv, env } = await setup();

  await test('액세스 토큰이 만료됐으면 스스로 갱신하고 KV에 새 토큰을 남긴다', async () => {
    await seedSession(env, kv, mock, { jwtExp: -120 });
    const r = await call(env, '/api/messages');
    assert.equal(r.status, 200, r.text);
    assert.equal(mock.state.refreshes, 1);
    const s = sessionOf(kv);
    assert.equal(s.login_session_token, 'ls_mock_2');
    assert.ok(decodeJwtExp(s.login_session_jwt) > Math.floor(Date.now() / 1000));
  });

  await test('살아 있는 액세스 토큰이면 갱신하지 않는다', async () => {
    const before = mock.state.refreshes;
    const r = await call(env, '/api/messages');
    assert.equal(r.status, 200);
    assert.equal(mock.state.refreshes, before);
  });

  await test('피클이 세션을 거부하면 401 signed_out + KV 세션 삭제', async () => {
    await fetch(mock.baseUrl + '/__mock/reset-token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'ls_rotated_elsewhere' }),
    });
    await seedSession(env, kv, mock, { token: 'ls_old_gone', jwtExp: -120 });
    const r = await call(env, '/api/messages');
    assert.equal(r.status, 401, r.text);
    assert.equal(r.data.error, 'signed_out');
    assert.equal(kv._map.get('session'), undefined);
    const health = await call(env, '/api/health');
    assert.equal(health.data.connected, false);
  });

  await test('로그아웃하면 세션이 지워진다', async () => {
    await seedSession(env, kv, mock, { token: 'ls_mock_2' });
    assert.ok(await loadSession(env));
    const r = await call(env, '/api/auth/logout', { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.data.connected, false);
    assert.equal(await loadSession(env), null);
  });

  await mock.close();
}

// ── 결과 ────────────────────────────────────────────────────────────────────
console.log(`\n결과: ${pass}개 통과, ${failures.length}개 실패\n`);
if (failures.length) {
  for (const f of failures) console.log('실패: ' + f.name + '\n' + (f.e && f.e.stack ? f.e.stack : f.e));
  process.exit(1);
}
