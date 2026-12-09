# 라라톡 (견적 안내 스튜디오)

현대자동차 견적서를 고객 안내용 화면으로 정리해 주는 웹 앱입니다.
`index.html` 한 파일로 동작하는 정적 사이트이며, 별도 서버나 빌드 과정이 없습니다.

- **실행 주소**: https://ssongbin58.github.io/estimate-studio/
- **구성**: `index.html` (HTML/CSS/JS 단일 파일), `manifest.json` + `sw.js` + `icon-192.png` / `icon-512.png` (홈 화면 설치용 PWA)
- **설치**: Android Chrome·삼성 인터넷에서 주소를 열고 메뉴의 **앱 설치** 또는 **홈 화면에 추가**를 누르면 앱처럼 실행됩니다.
- **저장**: 입력한 차량·견적 데이터는 브라우저 `localStorage`에만 저장되며 외부로 전송되지 않습니다.

## 사용

링크를 열면 바로 사용할 수 있습니다. PC와 모바일 모두 지원하며, 화면 폭에 맞춰 레이아웃이 바뀝니다.

탭은 네 개입니다 — **단일 안내**, **차종 비교**, **답문의**, **라라 채팅**.

## 라라 채팅 탭

폰·태블릿·PC방 브라우저 어디서든 **라라와 실시간으로** 대화하는 탭입니다.
그냥 브라우저에서 피클 서버로 요청하면 CORS에 막히기 때문에, 무료 **Cloudflare Worker**
(`cloudflare-worker/`)가 PIN 잠금 상태로 대신 중계합니다.

- **준비**: `cloudflare-worker/README_설치안내.md` 대로 Worker를 한 번 올리고 **KV(`LARATALK_KV`)** 와
  **PIN(`LARATALK_PIN`)** 을 설정합니다. (무료, 복붙 1~2분)
- **연결**: 라라 채팅 탭 → `연결 설정` 에 Worker 주소와 PIN을 넣고 **저장·연결**.
  주소·PIN은 그 브라우저의 `localStorage`(`lara_worker_url`, `lara_worker_pin`)에만 저장됩니다.
- **피클 로그인**(처음 한 번): ① 카카오 로그인 창 → 로그인 후 바뀐 주소(`kakao41aae…://oauth?code=…`)를
  붙여넣기, 또는 ② PC 라라톡의 `data\session.json` 내용을 붙여넣기. 세션은 Worker의 KV에 보관되고
  액세스 토큰은 Worker가 스스로 갱신하므로, 웹에서는 다시 로그인하지 않아도 됩니다(30일).
- **실시간**: 채팅 탭이 보이는 동안 **3초마다** 새 메시지만 받아 옵니다(`?after_seq=`).
  화면을 닫거나 백그라운드로 가면 멈춥니다.
- **첨부**: 사진·PDF·문서·ZIP·코드 20MB까지. 사진은 눌러서 크게 볼 수 있습니다.
- **카드 답변**: 라라가 보낸 선택지는 말풍선 안 버튼으로 바로 답할 수 있습니다.

API·한도·문제 해결은 [`cloudflare-worker/README_설치안내.md`](cloudflare-worker/README_설치안내.md) 에 있습니다.
