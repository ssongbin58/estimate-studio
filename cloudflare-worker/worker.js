/**
 * 라라톡 웹 브리지 — Cloudflare Worker (단일 파일 · 의존성 0)
 *
 * 하는 일
 *   · 폰·태블릿·PC방 브라우저(https://ssongbin58.github.io/estimate-studio/)에서
 *     피클 서버와 바로 통신할 수 없어서(CORS) 이 Worker가 대신 중계한다.
 *   · 카카오 PKCE 로그인으로 받은 피클 세션을 KV에 보관하고, 5분짜리 액세스 토큰을
 *     스스로 갱신한다. 그래서 한 번만 연결하면 웹에서는 재로그인 없이 계속 쓴다.
 *   · 모든 요청은 X-Laratalk-Pin 헤더(비밀번호)로 잠근다. PIN은 Secret LARATALK_PIN.
 *
 * 쓰는 바인딩
 *   LARATALK_KV       KV 네임스페이스 (세션 저장)            [필수]
 *   LARATALK_PIN      접속 비밀번호 (Secret)                  [필수]
 *   LARATALK_ORIGINS  허용 주소(쉼표 구분, 선택)              [선택]
 *   LARATALK_BASE_URL 피클 주소 바꿀 때만                     [선택]
 *
 * Node 전용 API(node:crypto·node:fs)는 쓰지 않는다. Web Standard API(crypto.subtle,
 * fetch, KV)만 쓴다. 그래서 복붙만 하면 Cloudflare 무료 플랜에서 그대로 돈다.
 */

const APP = 'laratalk-worker';
const VERSION = '1.0.0';

const DEFAULT_BASE_URL = 'https://character-api-prod.picklemem.com';
const APP_VERSION = '1.1.19';
const APP_BUILD = '202611071128';
const USER_AGENT = 'Pickle/202611071128 CFNetwork/3860.700.1 Darwin/25.6.0';

const KAKAO_NATIVE_APP_KEY = '41aae57a320049f89503212f8452b399';
const KAKAO_REDIRECT_URI = 'kakao41aae57a320049f89503212f8452b399://oauth';
const KAKAO_IOS_BUNDLE_ID = 'com.pickle.client';
const KAKAO_KA =
  'sdk/2.24.4 sdk_type/swift os/ios-18.1 lang/ko-KR res/1179x2556 device/iPhone origin/com.pickle.client appPkg/com.pickle.client';
const KAKAO_AUTHORIZE_URL = 'https://kauth.kakao.com/oauth/authorize';
const KAKAO_TOKEN_URL = 'https://kauth.kakao.com/oauth/token';

const SESSION_KEY = 'session';
const PENDING_KEY = 'auth:pending';
const SESSION_TTL = 60 * 60 * 24 * 30; // 30일 — 갱신할 때마다 다시 30일
const PENDING_TTL = 900; // 카카오 로그인 대기 15분
const DEFAULT_ORIGINS = 'https://ssongbin58.github.io';

// ── 첨부 한도 (피클 앱과 같은 값) ────────────────────────────────────────────
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const ATTACHMENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  js: 'text/plain',
  mjs: 'text/plain',
  ts: 'text/plain',
  py: 'text/plain',
  json: 'text/plain',
  jsonl: 'text/plain',
  html: 'text/plain',
  css: 'text/plain',
  bat: 'text/plain',
  sh: 'text/plain',
  log: 'text/plain',
};

export function attachmentMime(name) {
  const s = String(name || '');
  const dot = s.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = s.slice(dot + 1).toLowerCase();
  return ATTACHMENT_TYPES[ext] || null;
}

// ── 바이트 · base64 · JWT ────────────────────────────────────────────────────

function bytesToB64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64ToBytes(b64) {
  const bin = atob(String(b64));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64UrlToBytes(s) {
  let v = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
  while (v.length % 4) v += '=';
  return b64ToBytes(v);
}

function randomB64Url(n = 32) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return bytesToB64Url(a);
}

/** PKCE S256 */
async function s256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return bytesToB64Url(new Uint8Array(digest));
}

/** JWT 의 payload 에서 exp(초)만 본다. 서명 검증은 피클 서버 몫. */
export function decodeJwtExp(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return 0;
    const json = JSON.parse(new TextDecoder().decode(b64UrlToBytes(part)));
    return Number(json.exp) || 0;
  } catch {
    return 0;
  }
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function uid() {
  try {
    return crypto.randomUUID().toUpperCase();
  } catch {
    return randomB64Url(18).toUpperCase();
  }
}

/** 카카오 폼 인코딩 — 영숫자와 * - . _ 만 남기고, 공백은 + (Rust form_urlencoded 와 같다) */
export function formEncode(value) {
  const bytes = new TextEncoder().encode(String(value));
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const safe =
      (b >= 0x41 && b <= 0x5a) ||
      (b >= 0x61 && b <= 0x7a) ||
      (b >= 0x30 && b <= 0x39) ||
      b === 0x2a ||
      b === 0x2d ||
      b === 0x2e ||
      b === 0x5f;
    if (safe) out += String.fromCharCode(b);
    else if (b === 0x20) out += '+';
    else out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

function formBody(pairs) {
  return pairs.map(([k, v]) => `${formEncode(k)}=${formEncode(v)}`).join('&');
}

function enc(v) {
  return encodeURIComponent(String(v));
}

/** Workers 에는 AbortSignal.timeout 이 없는 판이 있어 직접 건다. */
async function fetchWithTimeout(url, init = {}, ms = 30000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => {
    try {
      ctl.abort();
    } catch {}
  }, ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
      throw new Error('시간 초과 (서버가 응답하지 않습니다)');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ── 피클 API ────────────────────────────────────────────────────────────────

export class PickleError extends Error {
  constructor(message, { status = 0, detail = '', path = '' } = {}) {
    super(message);
    this.name = 'PickleError';
    this.status = status;
    this.detail = detail;
    this.path = path;
  }
  get signedOut() {
    return (
      this.status === 401 &&
      (this.detail === 'session_not_found' ||
        this.detail === 'unauthenticated' ||
        this.detail === 'invalid_session' ||
        this.detail === 'token_expired')
    );
  }
  get tokenExpired() {
    return this.status === 401 && this.detail === 'token_expired';
  }
}

export class PickleApi {
  /**
   * @param {{baseUrl?:string, loginSessionToken?:string, accessToken?:string, deviceId?:string,
   *          onRotate?:(r:any)=>any, reload?:()=>Promise<any>}} opts
   */
  constructor(opts = {}) {
    this.baseUrl = String(opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.loginSessionToken = opts.loginSessionToken || '';
    this.access = opts.accessToken ? { token: opts.accessToken, exp: decodeJwtExp(opts.accessToken) } : null;
    this.launchId = uid();
    this.deviceId = opts.deviceId || uid();
    this.onRotate = opts.onRotate || (() => {});
    this.reload = opts.reload || null;
    this.refreshing = null;
  }

  appHeaders(auth = true) {
    const h = {
      accept: '*/*',
      'accept-language': 'en-US,en;q=0.9',
      'user-agent': USER_AGENT,
      pragma: 'no-cache',
      'cache-control': 'no-cache',
      'x-client-version': APP_VERSION,
      'x-client-build': APP_BUILD,
      'x-client-launch-id': this.launchId,
      'x-pickle-language': 'en',
      'x-pickle-language-source': 'device_language',
      'x-pickle-device-region': 'KR',
      'x-pickle-store-country-resolved': 'true',
      'x-pickle-storefront-country': 'KOR',
    };
    if (auth && this.access && this.access.token) h.authorization = `Bearer ${this.access.token}`;
    return h;
  }

  baseHeaders() {
    return {
      accept: '*/*',
      'accept-language': 'en-US,en;q=0.9',
      'user-agent': USER_AGENT,
      pragma: 'no-cache',
      'cache-control': 'no-cache',
    };
  }

  signInHeaders() {
    return {
      ...this.appHeaders(false),
      'x-pickle-onboarding-flow': '4',
      'x-pickle-sign-in-flow': '2',
      'x-client-timezone': 'Asia/Seoul',
      'x-client-platform': 'ios',
    };
  }

  hasSession() {
    return !!this.loginSessionToken;
  }

  setAccess(token) {
    this.access = token ? { token, exp: decodeJwtExp(token) } : null;
  }

  async ensureAccess() {
    if (!this.loginSessionToken) throw new PickleError('로그인이 필요합니다', { status: 401, detail: 'signed_out' });
    if (this.access && this.access.exp - 60 > nowSec()) return this.access.token;
    await this.refresh();
    if (!this.access || !this.access.token) {
      throw new PickleError('세션을 갱신하지 못했습니다', { status: 401, detail: 'refresh_failed' });
    }
    return this.access.token;
  }

  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const attempt = async (token) => {
        let res;
        try {
          res = await fetchWithTimeout(
            this.baseUrl + '/api/login-sessions/refresh',
            {
              method: 'POST',
              headers: {
                ...this.signInHeaders(),
                'x-pickle-login-session-rotation': '1',
                'content-type': 'application/json',
              },
              body: JSON.stringify({ login_session_token: token }),
            },
            30000,
          );
        } catch (e) {
          throw new PickleError(`세션 갱신 요청 실패: ${e && e.message ? e.message : e}`);
        }
        const text = await res.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        return { res, json };
      };

      let used = this.loginSessionToken;
      let out = await attempt(used);
      // 다른 요청(폰과 PC가 동시에 등)이 먼저 토큰을 돌렸을 수 있다 → KV의 새 토큰으로 한 번만 더.
      if (!out.res.ok && this.reload) {
        try {
          const fresh = await this.reload();
          if (fresh && fresh.login_session_token && fresh.login_session_token !== used) {
            used = fresh.login_session_token;
            this.loginSessionToken = used;
            out = await attempt(used);
          }
        } catch {}
      }
      if (!out.res.ok || !out.json || !out.json.login_session_jwt) {
        const detail = (out.json && (out.json.detail || out.json.error)) || '';
        throw new PickleError(`세션 갱신 거부 (HTTP ${out.res.status}${detail ? ', ' + detail : ''})`, {
          status: out.res.status,
          detail,
          path: '/api/login-sessions/refresh',
        });
      }
      // 쓴 리프레시 토큰은 이미 소모됐다 → 새 토큰부터 저장한다.
      this.loginSessionToken = out.json.login_session_token || used;
      this.setAccess(out.json.login_session_jwt);
      await this.onRotate({
        login_session_token: this.loginSessionToken,
        login_session_jwt: out.json.login_session_jwt,
        expires_at: out.json.expires_at || '',
      });
      return this.access.token;
    })();
    try {
      return await this.refreshing;
    } finally {
      this.refreshing = null;
    }
  }

  async request(method, path, { body, query, timeoutMs = 30000, auth = true, retry = true, signIn = false } = {}) {
    let url = this.baseUrl + path;
    if (query) {
      const qs = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${enc(k)}=${enc(v)}`)
        .join('&');
      if (qs) url += (url.includes('?') ? '&' : '?') + qs;
    }
    const headers = signIn ? this.signInHeaders() : this.appHeaders(auth);
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && !signIn) headers.authorization = `Bearer ${await this.ensureAccess()}`;

    let res;
    try {
      res = await fetchWithTimeout(
        url,
        { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
        timeoutMs,
      );
    } catch (e) {
      throw new PickleError(`요청 실패: ${e && e.message ? e.message : e}`, { path });
    }
    const text = await res.text();
    if (res.ok) {
      if (!text) return {};
      try {
        return JSON.parse(text);
      } catch {
        return {};
      }
    }
    let detail = '';
    try {
      detail = (JSON.parse(text) || {}).detail || '';
    } catch {}
    const err = new PickleError(`HTTP ${res.status}${detail ? ' ' + detail : ''}`, { status: res.status, detail, path });
    if (retry && auth && !signIn && err.tokenExpired) {
      this.setAccess(null);
      return this.request(method, path, { body, query, timeoutMs, auth, retry: false, signIn });
    }
    throw err;
  }

  loginWithKakao(idToken) {
    return this.request('POST', '/api/login-sessions', {
      auth: false,
      signIn: true,
      retry: false,
      body: { provider: 'kakao', kind: 'id_token', id_token: idToken },
    });
  }

  sync() {
    return this.request('GET', '/api/sync');
  }

  getProfile() {
    return this.request('GET', '/api/profile', { query: { region: 'KR' } });
  }

  getCharacter() {
    return this.request('GET', '/api/character');
  }

  historyWindow(roomId) {
    return this.request('GET', `/api/rooms/${enc(roomId)}/history`);
  }

  historyDelta(roomId, afterSeq, limit = 200) {
    return this.request('GET', `/api/rooms/${enc(roomId)}/history/delta`, {
      query: { after_seq: afterSeq, limit },
    });
  }

  historyPage(roomId, beforeSeq, limit = 60) {
    return this.request('GET', `/api/rooms/${enc(roomId)}/history/page`, {
      query: { limit, before_seq: beforeSeq },
    });
  }

  sendText(roomId, text, clientMsgId, attachments = []) {
    const body = { text, client_msg_id: clientMsgId, in_call: false };
    if (Array.isArray(attachments) && attachments.length) body.attachments = attachments;
    return this.request('POST', `/api/rooms/${enc(roomId)}/messages`, { body });
  }

  async bearerRequest(method, path, { body, timeoutMs = 60000, retry = true } = {}) {
    const headers = this.baseHeaders();
    if (body !== undefined) headers['content-type'] = 'application/json';
    headers.authorization = `Bearer ${await this.ensureAccess()}`;
    let res;
    try {
      res = await fetchWithTimeout(
        this.baseUrl + path,
        { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
        timeoutMs,
      );
    } catch (e) {
      throw new PickleError(`요청 실패: ${e && e.message ? e.message : e}`, { path });
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {}
    if (res.ok) return json || {};
    const detail = (json && (json.detail || json.error)) || '';
    const err = new PickleError(`HTTP ${res.status}${detail ? ' ' + detail : ''}`, { status: res.status, detail, path });
    if (retry && err.tokenExpired) {
      this.setAccess(null);
      return this.bearerRequest(method, path, { body, timeoutMs, retry: false });
    }
    throw err;
  }

  /** POST /api/attachments?filename=&upload_id= — 파일 본문 그대로 업로드 */
  async uploadAttachment(bytes, { name, mime, uploadId, retry = true }) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const path = `/api/attachments?filename=${enc(name)}&upload_id=${enc(uploadId)}`;
    const headers = {
      ...this.baseHeaders(),
      'content-type': mime,
      'upload-draft-interop-version': '6',
      'upload-complete': '?1',
      authorization: `Bearer ${await this.ensureAccess()}`,
    };
    let res;
    try {
      res = await fetchWithTimeout(this.baseUrl + path, { method: 'POST', headers, body: u8 }, 120000);
    } catch (e) {
      throw new PickleError(`첨부를 올리지 못했습니다: ${e && e.message ? e.message : e}`, { path });
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {}
    if (res.ok && json && json.ref) return { ref: String(json.ref), status: String(json.status || 'ok') };
    const detail = (json && (json.detail || json.error)) || (res.ok ? 'no_ref' : '');
    const err = new PickleError(`첨부를 올리지 못했습니다 (HTTP ${res.status}${detail ? ', ' + detail : ''})`, {
      status: res.status,
      detail,
      path,
    });
    if (retry && !res.ok && err.tokenExpired) {
      this.setAccess(null);
      return this.uploadAttachment(u8, { name, mime, uploadId, retry: false });
    }
    throw err;
  }

  registerPendingAttachment(ref, uploadId) {
    return this.bearerRequest('POST', '/api/attachments/pending', { body: { ref, upload_id: uploadId } });
  }

  releasePendingAttachment(uploadId) {
    return this.bearerRequest('DELETE', `/api/attachments/pending/${enc(uploadId)}`);
  }

  markRead(roomId, seq) {
    return this.request('PUT', `/api/rooms/${enc(roomId)}/read`, { body: { seq, device_id: this.deviceId } });
  }

  answerRequest(requestId, answer) {
    return this.request('POST', `/api/chat/requests/${enc(requestId)}/answer`, {
      body: { in_call: false, ...answer },
    });
  }

  /** 첨부 원본 스트림(Response 그대로) */
  async attachment(ref) {
    const encoded = String(ref || '')
      .split('/')
      .map((p) => enc(p))
      .join('/');
    const res = await fetchWithTimeout(
      `${this.baseUrl}/api/attachments/${encoded}`,
      { headers: { ...this.baseHeaders(), authorization: `Bearer ${await this.ensureAccess()}` } },
      120000,
    );
    return res;
  }
}

// ── KV 세션 저장 ────────────────────────────────────────────────────────────

function kv(env) {
  const store = env && env.LARATALK_KV;
  if (!store || typeof store.get !== 'function') {
    const e = new Error('LARATALK_KV 바인딩이 없습니다. Cloudflare Worker → Settings → Bindings 에 KV 네임스페이스를 LARATALK_KV 로 추가해 주세요.');
    e.code = 'kv_missing';
    throw e;
  }
  return store;
}

export async function loadSession(env) {
  try {
    const raw = await kv(env).get(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || !s.login_session_token) return null;
    return s;
  } catch (e) {
    if (e && e.code === 'kv_missing') throw e;
    return null;
  }
}

export async function saveSession(env, next) {
  const cur = (await loadSession(env).catch(() => null)) || {};
  const merged = { ...cur, ...next, saved_at: new Date().toISOString() };
  const put = kv(env).put(SESSION_KEY, JSON.stringify(merged), { expirationTtl: SESSION_TTL });
  // 마지막 저장이 늦게 끝나도 순서가 뒤집히지 않게 기다린다.
  await put;
  return merged;
}

async function clearSession(env) {
  try {
    await kv(env).delete(SESSION_KEY);
  } catch {}
}

/**
 * 세션이 끝났다는 응답을 받았을 때 지운다.
 * 단, 그 사이 다른 요청이 새 토큰으로 갱신해 두었다면 지우지 않는다(방금 산 세션을 뺏지 않게).
 */
async function clearSessionIfStale(env, attemptedToken) {
  let cur = null;
  try {
    cur = await loadSession(env);
  } catch {}
  if (!cur || !attemptedToken || cur.login_session_token === attemptedToken) {
    await clearSession(env);
    return true;
  }
  return false;
}

function apiFor(env, session) {
  return new PickleApi({
    baseUrl: env.LARATALK_BASE_URL || DEFAULT_BASE_URL,
    loginSessionToken: session.login_session_token,
    accessToken: session.login_session_jwt || '',
    deviceId: session.device_id || uid(),
    reload: () => loadSession(env),
    onRotate: async (r) => {
      await saveSession(env, {
        login_session_token: r.login_session_token,
        login_session_jwt: r.login_session_jwt,
        expires_at: r.expires_at || '',
      });
    },
  });
}

function pickRoom(sync) {
  const rooms = (sync && Array.isArray(sync.rooms) && sync.rooms) || [];
  const mine = rooms.find((r) => r && r.kind === 'character');
  const chosen = mine || rooms.find((r) => r && r.room_id) || null;
  if (!chosen) return null;
  return {
    id: String(chosen.room_id || ''),
    title: String(chosen.title || '라라'),
    last_seq: Number(chosen.last_seq) || 0,
    kind: String(chosen.kind || ''),
  };
}

function roomList(sync) {
  const rooms = (sync && Array.isArray(sync.rooms) && sync.rooms) || [];
  return rooms.slice(0, 20).map((r) => ({
    id: String((r && r.room_id) || ''),
    title: String((r && r.title) || ''),
    kind: String((r && r.kind) || ''),
    last_seq: Number((r && r.last_seq) || 0),
  }));
}

// ── 응답 · CORS ─────────────────────────────────────────────────────────────

function jsonResponse(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

function allowedOrigins(env) {
  return String((env && env.LARATALK_ORIGINS) || DEFAULT_ORIGINS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function originAllowed(origin, env) {
  if (!origin) return true; // 브라우저 밖(curl·테스트)
  if (allowedOrigins(env).includes(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)) return true;
  return false;
}

/** 구글 캘린더 비공개 iCal(.ics) 중계에 쓸 수 있는 주소인지 확인한다(calendar.google.com 만). */
export function calendarUrlAllowed(value) {
  const v = String(value ?? '').trim();
  if (!v || v.length > 1000) return false;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    if (u.hostname !== 'calendar.google.com') return false;
    if (!/\/calendar\/ical\//.test(u.pathname) && !/\.ics$/i.test(u.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

function corsHeaders(origin, env) {
  const h = {
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, x-laratalk-pin',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
  if (origin && originAllowed(origin, env)) h['access-control-allow-origin'] = origin;
  else if (allowedOrigins(env)[0]) h['access-control-allow-origin'] = allowedOrigins(env)[0];
  return h;
}

async function pinMatches(env, pin) {
  const expect = String((env && env.LARATALK_PIN) || '');
  if (!expect || !pin) return false;
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(pin))));
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(expect)));
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ── 본문 읽기 ───────────────────────────────────────────────────────────────

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const e = new Error('요청 형식이 올바르지 않습니다 (JSON)');
    e.code = 'bad_json';
    throw e;
  }
}

function cleanFileName(name) {
  const s = String(name || 'file').trim();
  return s.replace(/[\\/\r\n\t\u0000-\u001f]/g, '_').slice(0, 120) || 'file';
}

/**
 * multipart/form-data 파서 — Workers·Node 어디서나 같게 돌도록 직접 읽는다.
 * 파일(file/files)과 글(text 등)만 다룬다. 반환: { text, fields:{이름:값}, files:[{field,name,mime,bytes}] }
 */
export function parseMultipart(bytes, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(String(contentType || ''));
  if (!m) throw new Error('multipart 경계(boundary)를 찾지 못했습니다');
  const boundary = '--' + String(m[1] || m[2]).trim();
  const marker = new TextEncoder().encode(boundary);
  const crlf = new TextEncoder().encode('\r\n');

  const find = (needle, from) => {
    outer: for (let i = from; i <= bytes.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
      return i;
    }
    return -1;
  };

  const text = [];
  const fields = {};
  const files = [];
  let pos = find(marker, 0);
  if (pos < 0) return { text: '', fields, files };
  while (pos >= 0) {
    let start = pos + marker.length;
    // 마지막 경계는 '--' 로 끝난다.
    if (bytes[start] === 0x2d && bytes[start + 1] === 0x2d) break;
    if (bytes[start] === 0x0d && bytes[start + 1] === 0x0a) start += 2;
    const headEnd = find(new TextEncoder().encode('\r\n\r\n'), start);
    if (headEnd < 0) break;
    const next = find(marker, headEnd + 4);
    if (next < 0) break;
    const headers = new TextDecoder().decode(bytes.subarray(start, headEnd));
    let bodyEnd = next;
    if (bytes[bodyEnd - 2] === 0x0d && bytes[bodyEnd - 1] === 0x0a) bodyEnd -= 2;
    const body = bytes.subarray(headEnd + 4, bodyEnd);
    const nameMatch = /name="([^"]*)"/i.exec(headers);
    const fileMatch = /filename="([^"]*)"/i.exec(headers);
    const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(headers);
    const name = nameMatch ? nameMatch[1] : '';
    if (fileMatch) {
      files.push({
        field: name || 'file',
        name: fileMatch[1] || 'file',
        mime: typeMatch ? typeMatch[1].trim() : '',
        bytes: body,
      });
    } else if (name) {
      const value = new TextDecoder().decode(body);
      fields[name] = value;
      if (name === 'text' || name === 'message') text.push(value);
    }
    pos = next;
  }
  return { text: text.join('\n'), fields, files };
}

// ── 카카오 ──────────────────────────────────────────────────────────────────

export function buildAuthorize(env) {
  const base = (env && env.LARATALK_KAKAO_AUTHORIZE_URL) || KAKAO_AUTHORIZE_URL;
  const verifier = randomB64Url(32);
  return { base, verifier };
}

async function authorizeUrl(verifier, env) {
  const challenge = await s256(verifier);
  const query = formBody([
    ['response_type', 'code'],
    ['client_id', KAKAO_NATIVE_APP_KEY],
    ['redirect_uri', KAKAO_REDIRECT_URI],
    ['code_challenge', challenge],
    ['code_challenge_method', 'S256'],
    ['ka', KAKAO_KA],
  ]);
  const base = (env && env.LARATALK_KAKAO_AUTHORIZE_URL) || KAKAO_AUTHORIZE_URL;
  return `${base}?${query}`;
}

/** 붙여넣은 값에서 code 를 꺼낸다. */
export function parseCode(input) {
  let s = String(input == null ? '' : input).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1).trim();
  if (!s) throw new Error('입력이 비어 있습니다');
  if (/\s/.test(s)) throw new Error('공백이 섞여 있습니다 (한 줄로 붙여넣어 주세요)');
  if (!s.includes(':')) {
    if (/[?&#/]/.test(s)) throw new Error('code 형식이 아닙니다');
    return s;
  }
  if (s.includes('#')) throw new Error('주소에 # 뒤 조각이 붙어 있습니다');
  const qAt = s.indexOf('?');
  const base = qAt === -1 ? s : s.slice(0, qAt);
  const query = qAt === -1 ? '' : s.slice(qAt + 1);
  if (base !== KAKAO_REDIRECT_URI && base !== `${KAKAO_REDIRECT_URI}/`) {
    throw new Error(`리다이렉트 주소가 ${KAKAO_REDIRECT_URI} 가 아닙니다`);
  }
  const pairs = [...new URLSearchParams(query)];
  if (pairs.some(([k]) => k === 'error')) throw new Error('카카오 로그인이 취소/거부되었습니다');
  const codes = pairs.filter(([k]) => k === 'code').map(([, v]) => v);
  if (codes.length === 1 && codes[0] && !/\s/.test(codes[0])) return codes[0];
  throw new Error('code 값을 찾지 못했습니다');
}

async function exchangeCode(code, verifier, env) {
  const body = formBody([
    ['grant_type', 'authorization_code'],
    ['client_id', KAKAO_NATIVE_APP_KEY],
    ['redirect_uri', KAKAO_REDIRECT_URI],
    ['code', code],
    ['code_verifier', verifier],
    ['ios_bundle_id', KAKAO_IOS_BUNDLE_ID],
  ]);
  const url = (env && env.LARATALK_KAKAO_TOKEN_URL) || KAKAO_TOKEN_URL;
  let res;
  try {
    res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { ka: KAKAO_KA, 'content-type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'manual',
      },
      30000,
    );
  } catch (e) {
    throw new Error(`카카오 토큰 요청 실패(네트워크): ${e && e.message ? e.message : e}`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`카카오가 로그인을 거부했습니다 (HTTP ${res.status})`);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('카카오 응답을 읽지 못했습니다');
  }
  if (!json || !json.id_token) throw new Error('카카오 응답에 id_token 이 없습니다');
  return json.id_token;
}

// ── 메시지 다듬기 ───────────────────────────────────────────────────────────

function trimItem(it) {
  if (!it || typeof it !== 'object') return null;
  const out = {
    seq: Number(it.seq) || 0,
    id: String(it.id || ''),
    role: String(it.role || ''),
    text: it.text == null ? '' : String(it.text),
    at: Number(it.at) || 0,
  };
  if (it.channel) out.channel = String(it.channel);
  if (it.state) out.state = String(it.state);
  if (Array.isArray(it.attachments) && it.attachments.length) out.attachments = it.attachments.map(String);
  if (Array.isArray(it.files) && it.files.length) out.files = it.files.map(String);
  if (it.path) out.path = String(it.path);
  if (it.title) out.title = String(it.title);
  if (it.request && typeof it.request === 'object') out.request = it.request;
  return out;
}

function trimItems(list) {
  return (Array.isArray(list) ? list : []).map(trimItem).filter(Boolean);
}

// ── 라우팅 ──────────────────────────────────────────────────────────────────

async function handle(request, env, url, cors) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method || 'GET';
  const R = (body, status = 200) => jsonResponse(body, status, cors);

  // ── PIN 없는 확인용 ──
  if (p === '/' || p === '/api') {
    return R({ ok: true, app: APP, version: VERSION, hint: 'GET /api/health 에 X-Laratalk-Pin 을 붙여 주세요' });
  }

  // ── PIN 검증 ──
  const pin = request.headers.get('x-laratalk-pin') || url.searchParams.get('pin') || '';
  if (!(await pinMatches(env, pin))) {
    const expected = String((env && env.LARATALK_PIN) || '');
    return R(
      {
        ok: false,
        error: pin ? 'pin_invalid' : 'pin_required',
        message: !expected
          ? 'Worker 에 LARATALK_PIN 비밀값이 없습니다. Cloudflare 설정에서 추가해 주세요.'
          : pin
            ? 'PIN이 맞지 않습니다.'
            : 'PIN을 넣어 주세요.',
      },
      401,
    );
  }

  // ── 구글 캘린더 비공개 iCal(.ics) 중계 — 브라우저 CORS 를 피해 Worker 가 대신 읽는다 ──
  if (p === '/api/calendar' && method === 'GET') {
    const target = String(url.searchParams.get('url') || '');
    if (!calendarUrlAllowed(target)) {
      return R({ ok: false, error: 'bad_calendar_url', message: 'Google Calendar 비공개 iCal(.ics) 주소만 불러올 수 있습니다.' }, 400);
    }
    try {
      const upstream = await fetchWithTimeout(target, { headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5' } }, 12000);
      if (!upstream.ok) {
        return R({ ok: false, error: 'calendar_failed', message: `캘린더를 받지 못했습니다 (HTTP ${upstream.status})` }, 502);
      }
      const text = await upstream.text();
      return new Response(text, {
        status: 200,
        headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=60', ...cors },
      });
    } catch (e) {
      return R({ ok: false, error: 'calendar_failed', message: (e && e.message) || '캘린더에 연결하지 못했습니다.' }, 502);
    }
  }

  // ── 상태 ──
  if (p === '/api/health' && (method === 'GET' || method === 'POST')) {
    const session = await loadSession(env);
    const out = {
      ok: true,
      app: APP,
      version: VERSION,
      connected: !!session,
      room: session && session.room_id ? { id: session.room_id, title: session.room_title || '라라' } : null,
      rooms: [],
      character: session && session.character_name ? { name: session.character_name } : null,
      time: new Date().toISOString(),
    };
    if (session) {
      try {
        const api = apiFor(env, session);
        await api.ensureAccess();
        const sync = await api.sync();
        const room = pickRoom(sync);
        out.rooms = roomList(sync);
        if (room) {
          out.room = { id: room.id, title: room.title };
          if (session.room_id !== room.id || session.room_title !== room.title) {
            await saveSession(env, { room_id: room.id, room_title: room.title });
          }
        }
        try {
          const ch = await api.getCharacter();
          if (ch && ch.name) {
            out.character = { name: String(ch.name), avatar_url: ch.avatar_url || '' };
            if (session.character_name !== ch.name) await saveSession(env, { character_name: String(ch.name) });
          }
        } catch {}
      } catch (e) {
        out.session_error = e && e.detail ? String(e.detail) : String((e && e.message) || e);
        if (e && e.signedOut) {
          const cleared = await clearSessionIfStale(env, api.loginSessionToken);
          out.connected = !cleared;
          out.room = cleared ? null : out.room;
          out.signed_out = cleared;
        }
      }
    }
    return R(out);
  }

  // ── 카카오 로그인 시작 ──
  if (p === '/api/auth/kakao/start' && method === 'POST') {
    const { verifier } = buildAuthorize(env);
    const link = await authorizeUrl(verifier, env);
    await kv(env).put(PENDING_KEY, JSON.stringify({ verifier, created_at: Date.now() }), { expirationTtl: PENDING_TTL });
    return R({ ok: true, url: link, redirect_uri: KAKAO_REDIRECT_URI, expires_in: PENDING_TTL });
  }

  // ── 카카오 콜백 주소 붙여넣기 ──
  if (p === '/api/auth/kakao/paste' && method === 'POST') {
    let body;
    try {
      body = await readJson(request);
    } catch (e) {
      return R({ ok: false, error: 'bad_json', message: e.message }, 400);
    }
    const raw = String((body && (body.text || body.url || body.code)) || '');
    if (!raw.trim()) return R({ ok: false, error: 'empty', message: '붙여넣은 값이 비어 있습니다' }, 400);
    const rawPending = await kv(env).get(PENDING_KEY);
    let pending = null;
    try {
      pending = rawPending ? JSON.parse(rawPending) : null;
    } catch {}
    if (!pending || !pending.verifier) {
      return R({ ok: false, error: 'no_pending', message: '카카오 로그인을 먼저 시작해 주세요 (15분이 지나면 다시 시작해야 합니다).' }, 400);
    }
    let code;
    try {
      code = parseCode(raw);
    } catch (e) {
      return R({ ok: false, error: 'bad_redirect', message: e.message }, 400);
    }
    let idToken;
    try {
      idToken = await exchangeCode(code, pending.verifier, env);
    } catch (e) {
      return R({ ok: false, error: 'kakao_failed', message: e.message }, 502);
    }
    const api = new PickleApi({ baseUrl: env.LARATALK_BASE_URL || DEFAULT_BASE_URL });
    let res;
    try {
      res = await api.loginWithKakao(idToken);
    } catch (e) {
      return R({ ok: false, error: 'pickle_failed', message: e && e.message ? e.message : '피클 로그인에 실패했습니다' }, 502);
    }
    if (res && res.status === 'phone_verification_required') {
      return R(
        {
          ok: false,
          error: 'phone_verification_required',
          message:
            '이 카카오 계정은 아직 피클 계정과 연결돼 있지 않습니다. 피클 앱에서 쓰는 계정(전화번호 인증)으로 로그인한 뒤 다시 시도해 주세요.',
        },
        400,
      );
    }
    if (!res || !res.login_session_jwt || !res.login_session_token) {
      return R({ ok: false, error: 'no_session', message: '피클이 로그인 세션을 주지 않았습니다. 잠시 뒤 다시 시도해 주세요.' }, 502);
    }
    const saved = await saveSession(env, {
      login_session_token: res.login_session_token,
      login_session_jwt: res.login_session_jwt,
      expires_at: res.expires_at || '',
      user_id: res.user_id || '',
      device_id: uid(),
      source: 'kakao',
    });
    try {
      await kv(env).delete(PENDING_KEY);
    } catch {}
    const api2 = apiFor(env, saved);
    let room = null;
    try {
      await api2.ensureAccess();
      const sync = await api2.sync();
      room = pickRoom(sync);
      if (room) await saveSession(env, { room_id: room.id, room_title: room.title });
    } catch (e) {
      return R({
        ok: true,
        signed_in: true,
        connected: true,
        room: null,
        warning: `로그인은 됐지만 방 목록을 읽지 못했습니다: ${(e && e.message) || e}`,
      });
    }
    return R({ ok: true, signed_in: true, connected: true, room, rooms: [] });
  }

  // ── PC 세션(JSON) 그대로 등록 ──
  if (p === '/api/auth/session' && method === 'POST') {
    let body;
    try {
      body = await readJson(request);
    } catch (e) {
      return R({ ok: false, error: 'bad_json', message: e.message }, 400);
    }
    let s = body;
    if (typeof body === 'string') {
      try {
        s = JSON.parse(body);
      } catch {
        return R({ ok: false, error: 'bad_json', message: 'session.json 내용을 읽지 못했습니다' }, 400);
      }
    }
    s = s || {};
    const candidate = s.session && typeof s.session === 'object' ? s.session : s;
    let token = candidate.login_session_token || candidate.loginSessionToken || '';
    let jwt = candidate.login_session_jwt || candidate.loginSessionJwt || candidate.access_token || '';
    if (typeof token === 'object' && token) token = token.value || '';
    if (typeof jwt === 'object' && jwt) jwt = jwt.value || '';
    token = String(token || '').trim();
    jwt = String(jwt || '').trim();
    if (!token || token.length < 8) {
      return R({ ok: false, error: 'no_token', message: 'login_session_token 이 없습니다. data/session.json 내용을 그대로 붙여넣어 주세요.' }, 400);
    }
    const session = {
      login_session_token: token,
      login_session_jwt: jwt,
      expires_at: String(candidate.expires_at || ''),
      user_id: String(candidate.user_id || ''),
      device_id: String(candidate.device_id || uid()),
      room_id: String(candidate.room_id || ''),
      room_title: String(candidate.room_title || ''),
      source: 'session_json',
    };
    const api = apiFor(env, session);
    let room = null;
    try {
      // 액세스 토큰이 살아 있으면 그대로, 만료면 리프레시 한 번.
      await api.ensureAccess();
      const sync = await api.sync();
      room = pickRoom(sync);
    } catch (e) {
      if (e && e.signedOut) {
        return R(
          {
            ok: false,
            error: 'session_expired',
            message: '이 세션은 이미 만료됐어요. PC 라라톡에서 카카오로 다시 로그인하거나, 웹에서 카카오 로그인을 해 주세요.',
          },
          400,
        );
      }
      return R({ ok: false, error: 'pickle_failed', message: (e && e.message) || '피클에 연결하지 못했습니다' }, 502);
    }
    const saved = await saveSession(env, {
      ...session,
      login_session_token: api.loginSessionToken,
      login_session_jwt: api.access ? api.access.token : jwt,
      room_id: room ? room.id : session.room_id,
      room_title: room ? room.title : session.room_title,
    });
    // 저장이 확실히 끝난 뒤에만 성공으로 답한다.
    void saved;
    return R({ ok: true, connected: true, room });
  }

  if (p === '/api/auth/status' && method === 'GET') {
    const session = await loadSession(env);
    return R({
      ok: true,
      connected: !!session,
      room: session && session.room_id ? { id: session.room_id, title: session.room_title || '라라' } : null,
      source: session ? session.source || '' : '',
      saved_at: session ? session.saved_at || '' : '',
    });
  }

  if (p === '/api/auth/logout' && method === 'POST') {
    await clearSession(env);
    return R({ ok: true, connected: false });
  }

  // ── 여기부터는 세션 필요 ──
  const session = await loadSession(env);
  if (!session) {
    return R({ ok: false, error: 'not_connected', message: '먼저 카카오 로그인(또는 PC 세션 붙여넣기)으로 연결해 주세요.' }, 409);
  }
  const api = apiFor(env, session);

  const fail = async (e) => {
    if (e && e.signedOut) {
      const cleared = await clearSessionIfStale(env, api.loginSessionToken);
      return R(
        {
          ok: false,
          error: cleared ? 'signed_out' : 'retry',
          message: cleared
            ? '로그인 세션이 끝났어요. 다시 연결해 주세요.'
            : '세션이 방금 갱신됐어요. 다시 확인합니다.',
        },
        401,
      );
    }
    return R({ ok: false, error: 'pickle_failed', message: (e && e.message) || '피클 요청에 실패했습니다' }, 502);
  };

  // 방 목록 · 지금 방
  if (p === '/api/room' && method === 'GET') {
    try {
      await api.ensureAccess();
      const sync = await api.sync();
      const room = pickRoom(sync);
      if (!room) return R({ ok: false, error: 'no_room', message: '내 피클 방을 찾지 못했습니다' }, 502);
      const patch = { room_id: room.id, room_title: room.title };
      let character = null;
      try {
        const ch = await api.getCharacter();
        if (ch && ch.name) {
          character = { name: String(ch.name), avatar_url: ch.avatar_url || '' };
          patch.character_name = String(ch.name);
        }
      } catch {}
      let me = null;
      try {
        const pf = await api.getProfile();
        if (pf) me = { display_name: pf.display_name || '', handle: pf.handle || '' };
      } catch {}
      await saveSession(env, patch);
      return R({ ok: true, room, rooms: roomList(sync), character, me });
    } catch (e) {
      return fail(e);
    }
  }

  // 메시지 읽기 — after_seq 가 있으면 그 뒤만(delta), 없으면 최근 것(history)
  if (p === '/api/messages' && method === 'GET') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 200);
    const after = Number(url.searchParams.get('after_seq')) || 0;
    const before = Number(url.searchParams.get('before_seq')) || 0;
    const wantRead = url.searchParams.get('read') === '1';
    try {
      let roomId = session.room_id;
      if (!roomId) {
        const sync = await api.sync();
        const r = pickRoom(sync);
        if (!r) return R({ ok: false, error: 'no_room', message: '내 피클 방을 찾지 못했습니다' }, 502);
        roomId = r.id;
        await saveSession(env, { room_id: r.id, room_title: r.title });
      }
      let out;
      if (after > 0) {
        const delta = await api.historyDelta(roomId, after, Math.min(limit, 200));
        out = {
          ok: true,
          messages: trimItems(delta.items),
          head_seq: Number(delta.head_seq) || 0,
          has_more: !!delta.has_more,
          room: { id: roomId, title: session.room_title || '라라' },
        };
      } else if (before > 0) {
        const page = await api.historyPage(roomId, before, limit);
        out = {
          ok: true,
          messages: trimItems(page.items || page.messages),
          head_seq: Number(page.head_seq) || 0,
          has_more: !!page.has_more,
          room: { id: roomId, title: session.room_title || '라라' },
        };
      } else {
        const win = await api.historyWindow(roomId);
        const all = Array.isArray(win.messages) ? win.messages : [];
        out = {
          ok: true,
          messages: trimItems(all.length > limit ? all.slice(-limit) : all),
          head_seq: Number(win.head_seq) || 0,
          read_seq: Number(win.read_seq) || 0,
          room: { id: roomId, title: session.room_title || '라라' },
        };
      }
      const head = Number(out.head_seq) || 0;
      if (wantRead && head > 0) {
        out.read = await api.markRead(roomId, head).then(() => true).catch(() => false);
      }
      return R(out);
    } catch (e) {
      return fail(e);
    }
  }

  // 메시지 보내기 — JSON(base64 첨부) 또는 multipart/form-data
  if (p === '/api/messages' && method === 'POST') {
    const ctype = String(request.headers.get('content-type') || '').toLowerCase();
    let text = '';
    let requestedId = '';
    const uploads = []; // {ref, upload_id}
    try {
      if (ctype.includes('multipart/form-data')) {
        const bytes = new Uint8Array(await request.arrayBuffer());
        const form = parseMultipart(bytes, request.headers.get('content-type') || '');
        text = form.text;
        requestedId = form.fields.client_msg_id || '';
        const files = form.files.filter((f) => f.field === 'file' || f.field === 'files');
        if (files.length > MAX_ATTACHMENTS) {
          return R({ ok: false, error: 'too_many', message: `한 번에 ${MAX_ATTACHMENTS}개까지 보낼 수 있습니다` }, 400);
        }
        for (const f of files) {
          const name = cleanFileName(f.name || 'file');
          const mime = attachmentMime(name);
          if (!mime) {
            return R({ ok: false, error: 'bad_type', message: `${name} 은(는) 보낼 수 없는 형식입니다` }, 415);
          }
          if (!f.bytes.length) return R({ ok: false, error: 'empty_file', message: '빈 파일은 보낼 수 없습니다' }, 400);
          if (f.bytes.length > MAX_ATTACHMENT_BYTES) {
            return R({ ok: false, error: 'too_large', message: '파일 하나는 20MB까지 보낼 수 있습니다' }, 413);
          }
          uploads.push(await uploadOne(api, f.bytes, { name, mime }));
        }
      } else {
        const body = await readJson(request);
        text = String(body.text == null ? '' : body.text);
        requestedId = String(body.client_msg_id || body.clientMsgId || '');
        const raw = Array.isArray(body.attachments) ? body.attachments : [];
        if (raw.length > MAX_ATTACHMENTS) {
          return R({ ok: false, error: 'too_many', message: `한 번에 ${MAX_ATTACHMENTS}개까지 보낼 수 있습니다` }, 400);
        }
        for (const a of raw) {
          if (typeof a === 'string') {
            if (!validRef(a)) return R({ ok: false, error: 'bad_ref', message: '첨부 경로가 올바르지 않습니다' }, 400);
            uploads.push({ ref: a, upload_id: '' });
            continue;
          }
          if (!a || typeof a !== 'object') continue;
          if (a.data_base64 || a.base64 || a.data) {
            const name = cleanFileName(a.name || 'file');
            const mime = String(a.mime || '') || attachmentMime(name);
            if (!mime) return R({ ok: false, error: 'bad_type', message: `${name} 은(는) 보낼 수 없는 형식입니다` }, 415);
            const bytes = b64ToBytes(String(a.data_base64 || a.base64 || a.data));
            if (!bytes.length) return R({ ok: false, error: 'empty_file', message: '빈 파일은 보낼 수 없습니다' }, 400);
            if (bytes.length > MAX_ATTACHMENT_BYTES) {
              return R({ ok: false, error: 'too_large', message: '파일 하나는 20MB까지 보낼 수 있습니다' }, 413);
            }
            uploads.push(await uploadOne(api, bytes, { name, mime }));
            continue;
          }
          const ref = String(a.ref || '');
          if (!validRef(ref)) return R({ ok: false, error: 'bad_ref', message: '첨부 경로가 올바르지 않습니다' }, 400);
          uploads.push({ ref, upload_id: a.upload_id ? String(a.upload_id).slice(0, 64) : '' });
        }
      }
    } catch (e) {
      if (e && e.code === 'bad_json') return R({ ok: false, error: 'bad_json', message: e.message }, 400);
      if (e && e.status) {
        if (e.signedOut) return fail(e);
        return R({ ok: false, error: 'upload_failed', message: e.message }, 502);
      }
      return R({ ok: false, error: 'bad_request', message: (e && e.message) || '요청을 읽지 못했습니다' }, 400);
    }

    const clean = String(text || '').trim();
    const refs = uploads.map((u) => u.ref).filter(Boolean);
    if (!clean.trim() && !refs.length) {
      return R({ ok: false, error: 'empty', message: '보낼 내용이 없습니다' }, 400);
    }
    if (clean.length > 8000) return R({ ok: false, error: 'too_long', message: '글이 너무 깁니다 (8,000자까지)' }, 400);

    let roomId = session.room_id;
    // 화면이 정한 id 를 그대로 써야 피클이 돌려주는 메아리와 내 말풍선이 하나로 합쳐진다.
    const clientMsgId = String(requestedId || request.headers.get('x-client-msg-id') || '').slice(0, 80) || uid();
    try {
      if (!roomId) {
        const sync = await api.sync();
        const r = pickRoom(sync);
        if (!r) return R({ ok: false, error: 'no_room', message: '내 피클 방을 찾지 못했습니다' }, 502);
        roomId = r.id;
        await saveSession(env, { room_id: r.id, room_title: r.title });
      }
      // 피클 앱과 같은 순서: 보내기 직전에 입력창 대기를 풀고, 첨부 경로를 실어 보낸다.
      for (const u of uploads) {
        if (!u.upload_id) continue;
        try {
          await api.releasePendingAttachment(u.upload_id);
        } catch {}
      }
      const out = await api.sendText(roomId, clean, clientMsgId, refs);
      return R({
        ok: true,
        client_msg_id: clientMsgId,
        responder: out && out.responder ? out.responder : '',
        attachments: refs,
        room: { id: roomId, title: session.room_title || '라라' },
      });
    } catch (e) {
      return fail(e);
    }
  }

  // 첨부 하나 올리기(이진 본문) — 큰 사진은 이 길로
  if (p === '/api/upload' && method === 'POST') {
    const name = cleanFileName(url.searchParams.get('filename') || 'file');
    const mime = attachmentMime(name);
    if (!mime) {
      return R(
        {
          ok: false,
          error: 'bad_type',
          message:
            '사진(JPG·PNG·HEIC·GIF·WEBP)·문서(PDF·TXT·MD·CSV·Word·Excel·PPT)·압축(ZIP)·코드(JS·JSON·HTML·CSS·BAT·LOG)만 보낼 수 있습니다',
        },
        415,
      );
    }
    let bytes;
    try {
      const buf = await request.arrayBuffer();
      bytes = new Uint8Array(buf);
    } catch {
      return R({ ok: false, error: 'bad_body', message: '파일을 읽지 못했습니다' }, 400);
    }
    if (!bytes.length) return R({ ok: false, error: 'empty_file', message: '빈 파일은 보낼 수 없습니다' }, 400);
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
      return R({ ok: false, error: 'too_large', message: '파일 하나는 20MB까지 보낼 수 있습니다' }, 413);
    }
    try {
      const up = await uploadOne(api, bytes, { name, mime });
      return R({
        ok: true,
        ref: up.ref,
        upload_id: up.upload_id,
        name,
        size: bytes.length,
        mime,
        kind: mime.startsWith('image/') ? 'image' : 'file',
      });
    } catch (e) {
      return fail(e);
    }
  }

  if (p === '/api/upload/release' && method === 'POST') {
    let body;
    try {
      body = await readJson(request);
    } catch {
      body = {};
    }
    const id = String((body && body.upload_id) || '').slice(0, 64);
    if (!id) return R({ ok: false, error: 'no_id', message: 'upload_id 가 없습니다' }, 400);
    try {
      await api.releasePendingAttachment(id);
      return R({ ok: true, released: true });
    } catch {
      return R({ ok: true, released: false });
    }
  }

  if (p === '/api/read' && method === 'POST') {
    let body;
    try {
      body = await readJson(request);
    } catch {
      body = {};
    }
    const seq = Number((body && body.seq) || 0);
    if (!seq) return R({ ok: false, error: 'no_seq', message: 'seq 가 없습니다' }, 400);
    try {
      const roomId = session.room_id;
      if (!roomId) return R({ ok: false, error: 'no_room' }, 409);
      await api.markRead(roomId, seq);
      return R({ ok: true });
    } catch (e) {
      return fail(e);
    }
  }

  if (p === '/api/answer' && method === 'POST') {
    let body;
    try {
      body = await readJson(request);
    } catch {
      return R({ ok: false, error: 'bad_json' }, 400);
    }
    const requestId = String(body.request_id || '');
    if (!requestId) return R({ ok: false, error: 'no_request', message: 'request_id 가 없습니다' }, 400);
    const answer = {};
    if (body.action) answer.action = String(body.action);
    if (body.option_id != null) answer.option_id = String(body.option_id);
    if (body.value != null) answer.value = String(body.value);
    const first = { ...answer };
    if (!first.action) first.action = 'answered';
    try {
      let out = await api.answerRequest(requestId, first);
      if ((!out || out.status !== 'ok') && first.action === 'answered') {
        out = await api.answerRequest(requestId, { ...answer, action: 'select' });
      }
      const ok = !!(out && out.status === 'ok');
      return R({ ok, result: out || null }, ok ? 200 : 502);
    } catch (e) {
      return fail(e);
    }
  }

  // 첨부 원본 — <img> 는 헤더를 못 붙이므로 앱은 fetch(blob)로 받아 쓴다.
  if (p === '/api/attachment' && method === 'GET') {
    const ref = String(url.searchParams.get('id') || url.searchParams.get('path') || '');
    if (!validRef(ref)) return R({ ok: false, error: 'bad_ref', message: '첨부 경로가 올바르지 않습니다' }, 400);
    try {
      const upstream = await api.attachment(ref);
      if (!upstream.ok) {
        return R({ ok: false, error: 'attachment_failed', message: `첨부를 받지 못했습니다 (HTTP ${upstream.status})` }, 502);
      }
      const headers = {
        'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
        'cache-control': 'private, max-age=3600',
        'content-disposition': `inline; filename="${encodeURIComponent(ref.split('/').pop() || 'file')}"`,
        'x-content-type-options': 'nosniff',
        ...cors,
      };
      return new Response(upstream.body, { status: 200, headers });
    } catch (e) {
      return fail(e);
    }
  }

  return R({ ok: false, error: 'not_found', message: `없는 주소입니다: ${p}` }, 404);
}

function validRef(ref) {
  const s = String(ref || '');
  if (!s.startsWith('attachments/')) return false;
  if (s.length > 420) return false;
  if (s.includes('..') || s.includes('\\')) return false;
  return /^attachments\/[^\u0000-\u001f]{1,400}$/.test(s);
}

async function uploadOne(api, bytes, { name, mime }) {
  const uploadId = uid();
  const up = await api.uploadAttachment(bytes, { name, mime, uploadId });
  await api.registerPendingAttachment(up.ref, uploadId);
  return { ref: up.ref, upload_id: uploadId };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin') || '';
    const cors = corsHeaders(origin, env);

    if (!originAllowed(origin, env)) {
      return jsonResponse({ ok: false, error: 'origin_not_allowed', message: `허용되지 않은 주소입니다: ${origin}` }, 403, {
        vary: 'Origin',
      });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    try {
      return await handle(request, env, url, cors);
    } catch (e) {
      if (e && e.code === 'kv_missing') {
        return jsonResponse({ ok: false, error: 'kv_missing', message: e.message }, 500, cors);
      }
      return jsonResponse(
        { ok: false, error: 'server_error', message: (e && e.message) || 'Worker 오류' },
        500,
        cors,
      );
    }
  },
};
