// 로컬 확인용 개발 서버 — 저장소 파일(index.html 등)을 그대로 내보내고,
// /api/* 는 진짜 worker.js 의 fetch 핸들러에 넘긴다. 피클은 가짜 서버(mock-pickle)로 대신한다.
//
//   node cloudflare-worker/test/dev-server.mjs 8788
//   → 브라우저에서 http://127.0.0.1:8788/ 열고, 라라 채팅 탭에
//     Worker 주소 http://127.0.0.1:8788 , PIN e2e-pin 을 넣으면 전체 흐름을 눌러볼 수 있다.
//
// 실제 배포와 무관한 테스트 도구다(저장소에 올라가도 실행되지 않는다).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker.js';
import { startMockPickle, makeJwt } from './mock-pickle.mjs';

if (typeof globalThis.crypto === 'undefined') {
  globalThis.crypto = (await import('node:crypto')).webcrypto;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PORT = Number(process.argv[2] || 8788);
const PIN = process.env.LARATALK_PIN || 'e2e-pin';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

const map = new Map();
const kv = {
  async get(k) {
    return map.has(k) ? map.get(k) : null;
  },
  async put(k, v) {
    map.set(k, String(v));
  },
  async delete(k) {
    map.delete(k);
  },
};

const mock = await startMockPickle({});
const env = {
  LARATALK_KV: kv,
  LARATALK_PIN: PIN,
  LARATALK_ORIGINS: `http://127.0.0.1:${PORT}`,
  LARATALK_BASE_URL: mock.baseUrl,
  LARATALK_KAKAO_TOKEN_URL: mock.baseUrl + '/oauth/token',
};

// 처음부터 대화가 보이도록 PC 세션을 미리 넣어 둔다(브라우저에서 붙여넣기 테스트도 가능).
if (process.env.LARATALK_SEED !== '0') {
  map.set(
    'session',
    JSON.stringify({
      login_session_token: mock.state.token,
      login_session_jwt: makeJwt(300),
      device_id: 'DEV-E2E',
      room_id: 'mock-room',
      room_title: '라라',
      source: 'session_json',
    }),
  );
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  // 테스트 조작(/__test/emit 등)은 가짜 피클의 /__mock/... 으로 그대로 넘긴다.
  if (url.pathname.startsWith('/__test/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const out = await fetch(mock.baseUrl + url.pathname.replace('/__test', '/__mock') + url.search, {
      method: req.method,
      headers: { 'content-type': 'application/json' },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    res.writeHead(out.status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(await out.text());
    return;
  }
  if (url.pathname.startsWith('/api')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(url.toString(), {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    });
    const out = await worker.fetch(request, env);
    const headers = {};
    out.headers.forEach((v, k) => {
      headers[k] = v;
    });
    res.writeHead(out.status, headers);
    const buf = Buffer.from(await out.arrayBuffer());
    res.end(buf);
    return;
  }
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(ROOT, decodeURIComponent(rel));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  try {
    const data = await fs.promises.readFile(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`dev server: http://127.0.0.1:${PORT}  (PIN ${PIN})`);
});
