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

브라우저에서 라라와 비동기로 주고받는 채팅창입니다. 대화 내용은 이 공개 저장소가 아니라
사용자가 따로 만든 **비공개 저장소**(기본값 `ssongbin58/laratalk-inbox`)에만 저장됩니다.

- **연결**: `연결 설정` 패널에 저장소(`owner/repo`)와 Fine-grained PAT를 넣고 **저장**합니다.
  토큰은 그 브라우저의 `localStorage`(`lara_chat_token`)에만 저장되고 코드에는 들어가지 않습니다.
- **토큰 권한**: Repository access → Only select repositories → `laratalk-inbox`,
  Permissions → Repository permissions → **Contents: Read and write**.
- **공개 저장소 차단**: 연결 대상이 공개 저장소면(`private: false`) 전송을 막습니다.
- **자동 확인**: 채팅 탭이 열려 있고 화면이 보이는 동안 30초마다 `messages.json`을 다시 읽습니다.
  탭을 벗어나거나 백그라운드로 가면 멈춥니다.

### 저장 파일 규약 — `chat/messages.json`

GitHub Contents API로 읽고 씁니다(`GET`/`PUT` `https://api.github.com/repos/{owner}/{repo}/contents/chat/messages.json`).
파일이 없으면(404) 첫 메시지를 보낼 때 새로 만듭니다.

```json
{
  "app": "라라톡",
  "version": 1,
  "updatedAt": "2026-12-09T04:30:00.000Z",
  "messages": [
    { "id": "u-m3k2-8fa1c9", "sender": "user", "text": "내일 오전 그랜저 견적 정리해 줘",
      "createdAt": "2026-12-09T04:30:00.000Z", "status": "pending" },
    { "id": "l-m3k7-1b22de", "sender": "lara", "text": "정리했어요...",
      "createdAt": "2026-12-09T04:33:12.000Z", "status": "done", "replyTo": "u-m3k2-8fa1c9" }
  ]
}
```

- 배열만 있는 `[{...}]` 형식도 읽습니다(처음 만들 때는 위 객체 형식으로 씁니다).
- `sender`: `"user"`(사용자) 또는 `"lara"`(라라). 그 밖의 값은 `lara`로 읽습니다.
- `status`: `pending` | `done` | `failed`. 사용자 메시지의 상태 표시에 씁니다.
  (`status`가 `pending`인 채로 남아 있어도, 그 뒤에 라라 메시지가 있으면 화면은 `답변 완료`로 보여 줍니다.)
- `replyTo`(선택): 라라 답장이 어느 메시지에 대한 답인지. 있으면 그 사용자 메시지는 `답변 완료`로 표시합니다.
- 정렬은 `createdAt` 오름차순, 병합은 `id` 기준입니다. 그래서 라라가 답장을 쓸 때는
  기존 배열을 그대로 두고 항목만 덧붙이면 되고, 해당 사용자 메시지의 `status`를 `done`으로 바꾸면 됩니다.
- 파일 전체를 매번 다시 쓰므로, 쓰기 전에 최신 `sha`를 `GET`으로 받아 `PUT`에 함께 보내야 합니다
  (409가 나면 최신 파일을 다시 읽어 `id` 기준으로 병합한 뒤 재시도 — 페이지가 이렇게 동작합니다).
