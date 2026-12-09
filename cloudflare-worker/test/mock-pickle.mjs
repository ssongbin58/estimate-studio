// 테스트용 가짜 피클 + 가짜 카카오 서버.
//   Worker(worker.js)가 실제 피클·카카오에 붙지 않고도 전 기능을 돌려보게 한다.
//   LARATALK_BASE_URL·LARATALK_KAKAO_TOKEN_URL 을 이 주소로 넘긴다.

import http from 'node:http';

export function makeJwt(expSeconds = 300) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64({ sub: 'user-live-test', sid: 'sid-1', iat: now, exp: now + expSeconds })}.sig`;
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export function startMockPickle({ port = 0, roomId = 'mock-room', token: initialToken = 'ls_mock_1' } = {}) {
  const state = {
    token: initialToken,
    seq: 0,
    messages: [],
    refreshes: 0,
    sent: [],
    read: [],
    answers: [],
    uploads: [],
    pending: new Map(),
    released: [],
    kakao: [],
    logins: [],
    lastAuthHeader: '',
  };

  const addMessage = (item) => {
    const it = { at: Math.floor(Date.now() / 1000), ...item, seq: ++state.seq };
    state.messages.push(it);
    return it;
  };

  addMessage({ role: 'user', id: 'seed-u1', text: '오늘 오후 일정 알려 줘', channel: 'chat' });
  addMessage({
    role: 'assistant',
    id: 'seed-a1',
    text: '<bubble>오후 2시에 상담 한 건 있어요.</bubble><bubble>포터2 윙바디 견적 문의가 와 있어요.</bubble>',
    channel: 'chat',
  });
  addMessage({
    role: 'agent_request',
    id: 'req-choice-1',
    state: 'pending',
    request: { kind: 'choice', question: '어떤 톤으로 보낼까요?', options: [{ id: 'opt-1', label: '정중한 안내문' }] },
    channel: 'chat',
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const p = url.pathname;
    const send = (status, obj, headers = {}) => {
      const body = JSON.stringify(obj);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
      res.end(body);
    };
    const readRaw = () =>
      new Promise((resolve) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => resolve(Buffer.concat(chunks)));
      });
    const readBody = async () => {
      const raw = await readRaw();
      try {
        return JSON.parse(raw.toString('utf8') || '{}');
      } catch {
        return {};
      }
    };
    state.lastAuthHeader = String(req.headers.authorization || '');

    // ── 테스트 조작 ──
    if (p === '/__mock/state') {
      return send(200, {
        token: state.token,
        seq: state.seq,
        refreshes: state.refreshes,
        sent: state.sent,
        read: state.read,
        answers: state.answers,
        uploads: state.uploads,
        pending: [...state.pending.keys()],
        released: state.released,
        kakao: state.kakao,
        logins: state.logins,
      });
    }
    if (p === '/__mock/emit' && req.method === 'POST') {
      const b = await readBody();
      const it = addMessage(b);
      return send(200, { ok: true, item: it });
    }
    if (p === '/__mock/reset-token' && req.method === 'POST') {
      const b = await readBody();
      state.token = String(b.token || 'ls_dead');
      return send(200, { ok: true, token: state.token });
    }

    // ── 카카오 토큰 ──
    if (p === '/oauth/token' && req.method === 'POST') {
      return readRaw().then((raw) => {
        const form = new URLSearchParams(raw.toString('utf8'));
        state.kakao.push({
          grant_type: form.get('grant_type'),
          client_id: form.get('client_id'),
          redirect_uri: form.get('redirect_uri'),
          code: form.get('code'),
          code_verifier: form.get('code_verifier'),
          ios_bundle_id: form.get('ios_bundle_id'),
          ka: String(req.headers.ka || ''),
        });
        if (form.get('code') === 'bad-code') return send(400, { error: 'invalid_grant' });
        send(200, { id_token: 'idtok-' + form.get('code') });
      });
    }

    // ── 피클 로그인 ──
    if (p === '/api/login-sessions/refresh' && req.method === 'POST') {
      return readBody().then((b) => {
        if (req.headers['x-pickle-login-session-rotation'] !== '1') return send(400, { detail: 'missing_rotation_header' });
        if (b.login_session_token !== state.token) return send(401, { detail: 'session_not_found' });
        state.refreshes++;
        state.token = 'ls_mock_' + (state.refreshes + 1);
        send(200, {
          login_session_jwt: makeJwt(300),
          login_session_token: state.token,
          expires_at: new Date(Date.now() + 604800000).toISOString(),
        });
      });
    }

    if (p === '/api/login-sessions' && req.method === 'POST') {
      return readBody().then((b) => {
        state.logins.push(b);
        if (b.kind === 'id_token' && b.id_token === 'idtok-phone-wall') {
          return send(200, { status: 'phone_verification_required', identity_ticket: 'ticket' });
        }
        if (b.kind === 'id_token' && String(b.id_token || '').startsWith('idtok-')) {
          state.token = 'ls_mock_login';
          return send(200, {
            status: 'ok',
            user_id: 'user-live-test',
            login_session_jwt: makeJwt(300),
            login_session_token: state.token,
            expires_at: new Date(Date.now() + 604800000).toISOString(),
          });
        }
        send(400, { detail: 'invalid_input' });
      });
    }

    // ── 첨부 ──
    if (p === '/api/attachments' && req.method === 'POST') {
      return readRaw().then((body) => {
        if (!req.headers.authorization) return send(401, { detail: 'unauthenticated' });
        if (req.headers['upload-draft-interop-version'] !== '6') return send(400, { detail: 'missing_interop' });
        if (!url.searchParams.get('upload_id')) return send(400, { detail: 'missing_upload_id' });
        const filename = String(url.searchParams.get('filename') || 'file');
        const ext = (filename.split('.').pop() || 'bin').toLowerCase();
        const ref = `attachments/2026-12-10/${filename}-${Math.random().toString(16).slice(2, 8)}.${ext}`;
        state.uploads.push({
          upload_id: String(url.searchParams.get('upload_id')),
          filename,
          ref,
          bytes: body.length,
          mime: String(req.headers['content-type'] || ''),
          app_headers: !!req.headers['x-client-version'],
        });
        send(200, { status: 'ok', ref });
      });
    }

    if (p === '/api/attachments/pending' && req.method === 'POST') {
      return readBody().then((b) => {
        if (!b.ref || !b.upload_id) return send(400, { detail: 'invalid_input' });
        state.pending.set(String(b.upload_id), String(b.ref));
        send(200, { status: 'ok' });
      });
    }

    if (p.startsWith('/api/attachments/pending/') && req.method === 'DELETE') {
      const id = decodeURIComponent(p.slice('/api/attachments/pending/'.length));
      state.pending.delete(id);
      state.released.push(id);
      return send(200, { status: 'ok' });
    }

    if (p.startsWith('/api/attachments/') && req.method === 'GET') {
      if (!String(req.headers.authorization || '').startsWith('Bearer ')) return send(401, { detail: 'unauthenticated' });
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': PNG.length });
      return res.end(PNG);
    }

    // ── 방 · 기록 ──
    if (p === '/api/sync') {
      return send(200, {
        rev: 1,
        rooms: [
          {
            room_id: roomId,
            kind: 'character',
            title: '라라',
            last_seq: state.seq,
            read_seq: 0,
            role: 'owner',
          },
        ],
      });
    }
    if (p === '/api/profile') return send(200, { display_name: '김성빈', handle: 'kimseongbin88', kind: 'user' });
    if (p === '/api/character') return send(200, { name: '라라', avatar_url: '', status: {} });

    if (p === `/api/rooms/${roomId}/history`) {
      return send(200, {
        v: 1,
        messages: state.messages.slice(-200),
        head_seq: state.seq,
        read_seq: 0,
      });
    }
    if (p === `/api/rooms/${roomId}/history/delta`) {
      const after = Number(url.searchParams.get('after_seq') || 0);
      return send(200, {
        v: 1,
        items: state.messages.filter((m) => m.seq > after),
        next_after: state.seq,
        has_more: false,
        head_seq: state.seq,
        read_seq: 0,
      });
    }
    if (p === `/api/rooms/${roomId}/history/page`) {
      const before = Number(url.searchParams.get('before_seq') || state.seq);
      const items = state.messages.filter((m) => m.seq < before);
      return send(200, { v: 1, items, has_more: items.length > 0, head_seq: state.seq });
    }
    if (p === `/api/rooms/${roomId}/messages` && req.method === 'POST') {
      return readBody().then((b) => {
        state.sent.push(b);
        const it = addMessage({
          role: 'user',
          id: b.client_msg_id,
          text: b.text,
          channel: 'chat',
          attachments: Array.isArray(b.attachments) ? b.attachments : [],
        });
        send(200, { status: 'ok', responder: 'character', seq: it.seq });
      });
    }
    if (p === `/api/rooms/${roomId}/read` && req.method === 'PUT') {
      return readBody().then((b) => {
        state.read.push(b);
        send(200, { status: 'ok' });
      });
    }
    if (p.startsWith('/api/chat/requests/') && p.endsWith('/answer') && req.method === 'POST') {
      return readBody().then((b) => {
        state.answers.push({ path: p, body: b });
        send(200, { status: 'ok' });
      });
    }

    send(404, { detail: 'not_found' });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const actual = server.address().port;
      resolve({
        server,
        port: actual,
        baseUrl: `http://127.0.0.1:${actual}`,
        state,
        close: () =>
          new Promise((r) => {
            server.closeAllConnections?.();
            server.close(() => r());
          }),
      });
    });
  });
}
