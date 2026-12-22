# 라라톡 웹 브리지 — Cloudflare Worker 설치 안내

폰·태블릿·PC방 브라우저에서 여는 라라톡(`https://ssongbin58.github.io/estimate-studio/`)의
**라라 채팅** 탭이 피클과 실시간으로 대화할 수 있게 해 주는 작은 중계 서버입니다.

- 무료 Cloudflare 계정이면 **1~2분, 복붙만으로** 올라갑니다. 카드 등록 없음.
- 파일은 `worker.js` 하나이고 외부 패키지가 없습니다. (`wrangler.toml`·`package.json` 은 PC에서 올릴 때만)
- 접속은 **PIN 비밀번호**로 잠깁니다. PIN은 이 저장소가 아니라 **Cloudflare 설정(Secret)** 에만 들어갑니다.
- 이 저장소는 **공개**이므로 개인정보·토큰·PIN은 절대 코드에 넣지 않습니다. 아래 순서대로 Cloudflare에서만 넣습니다.

---

## 1. Worker 올리기 (복붙 4단계)

1. **https://dash.cloudflare.com** 에 로그인 (없으면 무료 가입)
2. 왼쪽 **Workers & Pages** → **Create** → **Start with Hello World!** → 이름 `laratalk` → **Deploy**
3. **Edit code** 를 눌러 편집기를 열고, 왼쪽 코드 전체를 지운 뒤 이 폴더의 **`worker.js` 내용을 통째로 붙여넣기** → 오른쪽 위 **Deploy**
4. Worker 개요에 뜨는 주소를 복사 → `https://laratalk.<내계정>.workers.dev`
   (안 보이면 **Settings → Domains & Routes** 에서 `workers.dev` 가 켜져 있는지 확인)

## 2. 세션 저장소(KV) 연결 — 필수

1. 왼쪽 **Storage & Databases → KV** → **Create instance** → 이름 `laratalk-kv` → **Create**
2. 다시 Worker(`laratalk`) 화면 → **Settings → Bindings** → **Add** → **KV namespace**
   - **Variable name**: `LARATALK_KV`  ← 이름이 정확히 같아야 합니다
   - **KV namespace**: 방금 만든 `laratalk-kv`
3. **Deploy**(또는 Save) — 바인딩은 다시 배포해야 적용됩니다

## 3. PIN 비밀번호 넣기 — 필수

1. Worker → **Settings → Variables and Secrets** → **Add**
2. **Type**: `Secret` / **Name**: `LARATALK_PIN` / **Value**: 원하는 비밀번호 (예: `2468` 이나 `lara-1210`)
3. **Deploy**

> PIN은 라라톡 웹의 연결 설정에도 똑같이 넣습니다. PIN이 다르면 Worker가 **401** 로 거절합니다.

## 4. 라라톡 웹에서 연결

1. 폰·태블릿 브라우저(또는 홈 화면 라라톡)에서 `https://ssongbin58.github.io/estimate-studio/` 열기
2. **라라 채팅** 탭 → **연결 설정**
   - **Worker 주소**: `https://laratalk.<내계정>.workers.dev`
   - **접속 PIN**: 3번에서 정한 값
   - **저장·연결**
3. 아래 둘 중 하나로 피클 로그인 (처음 한 번만)
   - **① 카카오 로그인 창을 열고** → 로그인 → 주소창이 `kakao41aae…://oauth?code=…` 로 바뀌면 그 주소를 통째로 복사 → 붙여넣기 → **이 주소로 연결**
   - **② PC 라라톡 세션 붙여넣기**: PC 라라톡 폴더의 `data\session.json` 내용을 그대로 붙여넣고 **세션으로 연결**
4. 끝. 이제 3초마다 새 답장을 받아 옵니다. 폰을 껐다 켜도 다시 로그인할 필요가 없습니다(세션 30일, 자동 갱신).

---

## 무엇을 해 주는 서버인가

| 하는 일 | 설명 |
| --- | --- |
| PIN 확인 | 모든 요청의 `X-Laratalk-Pin` 헤더를 `LARATALK_PIN` 과 비교. 틀리면 401 |
| 카카오 로그인 | 앱 전용 주소(`kakao41aa…://oauth`)로 로그인한 결과(code)를 받아 id_token → 피클 세션으로 교환 |
| 세션 보관·자동 갱신 | 피클 세션(리프레시 토큰)을 KV에 저장. 5분짜리 액세스 토큰은 Worker가 스스로 갱신 |
| 대화 중계 | 최근 대화 60건 / `after_seq` 이후 새 메시지만 돌려줌 → 웹은 3초마다 이것만 호출 |
| 사진·파일 | 20MB까지 업로드 중계, 첨부 원본은 `GET /api/attachment?id=` 로 중계 |
| 카드 답변 | 라라가 보낸 선택지를 눌렀을 때 답변을 피클로 전달 |
| 구글 캘린더 중계 | `GET /api/calendar?url=…` — Google Calendar 비공개 iCal(.ics) 주소(calendar.google.com 만 허용)를 대신 읽어 오피스 홈 캘린더 카드에 보여 줌 |

### 주소 목록

| 주소 | 설명 |
| --- | --- |
| `GET /api/health` | PIN 확인 + 연결 상태·방 목록 |
| `POST /api/auth/kakao/start` | 카카오 인가 주소 만들기(verifier는 KV에 15분 보관) |
| `POST /api/auth/kakao/paste` | 붙여넣은 `kakao41aa…://oauth?code=…` 로 로그인 |
| `POST /api/auth/session` | PC `data/session.json` 내용으로 바로 등록 |
| `POST /api/auth/logout` | 이 브라우저 연결 해제(세션 삭제) |
| `GET /api/room` | 방·캐릭터·내 정보 (토큰 갱신 포함) |
| `GET /api/messages` | `?limit=` 최근 대화 / `?after_seq=` 새 것 / `?before_seq=` 이전 것 |
| `POST /api/messages` | 글·첨부 전송 (JSON·multipart/form-data) |
| `POST /api/upload` | 첨부 하나 업로드 (`?filename=`) |
| `GET /api/attachment?id=attachments/…` | 첨부 원본 |
| `POST /api/read` / `POST /api/answer` | 읽음 위치 / 카드 답변 |
| `POST /api/upload/release` | 올렸다가 취소한 첨부 놓아주기 |

CORS는 `https://ssongbin58.github.io` 와 `http://localhost:*`·`http://127.0.0.1:*` 만 허용합니다.
주소를 더하려면 Settings → Variables and Secrets 에 `LARATALK_ORIGINS`(일반 변수)를 만들고
`https://ssongbin58.github.io,https://내주소` 처럼 쉼표로 적으면 됩니다.

## 무료 한도

- Workers 무료: **하루 100,000 요청** (3초 폴링은 화면을 켜 둔 동안만 돕니다. 탭을 닫으면 멈춤)
- KV 무료: 읽기 100,000/일, 쓰기 1,000/일 — 세션 갱신은 몇 분에 한 번이라 충분합니다
- 넘으면 다음 날 다시 돌아옵니다(과금 없음)

## 잘 안 될 때

| 증상 | 원인 / 해결 |
| --- | --- |
| `PIN이 맞지 않습니다` (401) | Cloudflare의 `LARATALK_PIN` 과 웹에 넣은 PIN이 다름. 다시 저장 |
| `LARATALK_KV 바인딩이 없습니다` | 2번 KV 바인딩 이름이 `LARATALK_KV` 인지 확인 후 다시 Deploy |
| `Worker에 연결하지 못했어요` | 주소 오타(`/` 빼고), workers.dev 꺼짐, 인터넷 상태 |
| 카카오 로그인 창이 안 열림 | 브라우저 팝업 차단 해제. 화면의 **카카오 로그인 열기** 링크를 눌러도 됨 |
| `로그인을 먼저 시작해 주세요` | 시작 후 **15분**이 지남 → 카카오 로그인을 다시 시작 |
| `이 카카오 계정은 아직 피클 계정과 연결돼 있지 않습니다` | 피클 앱에서 쓰는(전화번호 인증한) 카카오 계정으로 로그인 |
| `이 세션은 이미 만료됐어요` | PC 라라톡에서 다시 카카오 로그인 → 새 `session.json` 붙여넣기 |
| 자꾸 연결이 풀림 | PC 라라톡과 웹을 **동시에** 켜면 리프레시 토큰이 서로 밀어냅니다 → 주로 쓰는 쪽만 켜기 |
| 사진이 안 올라감 | 20MB 이하, JPG·PNG·HEIC·GIF·WEBP·PDF·문서·ZIP·코드만 |

## 참고

- 이 Worker는 **피클 공식 API가 아니라** 피클 iOS 앱이 실제로 주고받는 요청을 그대로 흉내 냅니다.
  (PC 라라톡 `lib/pickle.mjs`·`lib/kakao.mjs` 에서 검증된 흐름)
- 비밀번호 변경: Cloudflare에서 `LARATALK_PIN` 값을 바꾸고 라라톡 웹의 PIN도 새 값으로 저장
- 사용을 그만두려면: Worker 삭제 + KV 삭제 (라라톡 웹은 자동으로 "연결이 필요해요" 로 돌아갑니다)

## PC에서 wrangler 로 올리는 방법 (선택)

```bash
cd cloudflare-worker
npx wrangler login
npx wrangler kv namespace create LARATALK_KV      # 나온 id 를 wrangler.toml 에 넣기
npx wrangler secret put LARATALK_PIN              # PIN 입력
npx wrangler deploy
```

## 테스트 (개발자용)

```bash
node cloudflare-worker/test/worker.test.mjs       # Worker 단독: PIN·CORS·카카오·세션·메시지·첨부·갱신 38개
node cloudflare-worker/test/dev-server.mjs 8788   # 로컬 서버 (index.html + 진짜 worker + 가짜 피클)
node cloudflare-worker/test/ui-logic.test.mjs 8788  # 화면 로직: 연결·전송·사진·카드·폴링 11개
node --test cloudflare-worker/test/calendar.test.mjs  # 오피스 홈·5개 카테고리·캘린더 파싱·Worker 중계
```

모두 실제 네트워크 없이(가짜 피클·가짜 카카오) 돌아갑니다.
