// RaraTalk 지휘소(웹) 구조 검증 — 브랜드·테마·3단 지휘소 메뉴·필수 기능 보존·인라인 스크립트 문법
//   node cloudflare-worker/test/ui-structure.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
  }
}

console.log('\n[RaraTalk 지휘소 웹 구조]');

// 브랜드·테마
check('제목이 RaraTalk 지휘소 브랜드다', /<title>RaraTalk 지휘소/.test(html) && /<title>.*라라톡/.test(html));
check('영문 브랜드에 lara 표기가 남아 있지 않다', !/lalatalk|LaraTalk|LARATALK\b/.test(manifest.name + manifest.short_name + sw.split('\n')[1] + (html.match(/<title>.*<\/title>/) || [''])[0]));
check('매니페스트 이름·색이 RaraTalk 지휘소 팔레트다', manifest.name.startsWith('RaraTalk') && manifest.theme_color === '#F59E0B' && manifest.background_color === '#FAF7F0');
check('서비스워커 캐시가 새 버전(raratalk)이다', /CACHE = 'raratalk-v\d+'/.test(sw));

// 팔레트 (웜 크림 #FAF7F0 · 앰버 옐로우 #F59E0B · 딥 차콜 #1F2937)
check('팔레트: 웜 크림·앰버 옐로우·딥 차콜 변수가 있다', /--bg:\s*#FAF7F0/i.test(html) && /--gold:\s*#F59E0B/i.test(html) && /--text:\s*#1F2937/i.test(html) && /--navy:\s*#1F2937/i.test(html));
check('theme-color 메타가 웜 크림이다', /<meta name="theme-color" content="#FAF7F0">/.test(html));
check('라이트 테마로 고정(color-scheme light)', /color-scheme:\s*light/.test(html));

// 지휘소 레이아웃 · 메뉴
check('왼쪽 사이드바 + .main 2단 구조', /<aside class="sidebar"/.test(html) && /<div class="main">/.test(html) && /class="app"/.test(html));
check('사이드바에 RaraTalk 브랜드가 있다', /<div class="sb-brand">[\s\S]*?<b>RaraTalk<\/b>[\s\S]*?판매마스터의 업무 공간/.test(html));
for (const [view, label] of [['home', '지휘소'], ['single', '단일 안내'], ['compare', '차종 비교'], ['reply', '답문의'], ['lara', '라라 채팅']]) {
  check(`지휘소 메뉴: ${label}`, new RegExp(`data-rt-view="${view}"[^>]*>.*?${label}`).test(html) || new RegExp(`data-rt-view="${view}"[\\s\\S]{0,220}?${label}`).test(html));
}
check('메뉴 아이콘은 2D 플랫 SVG 심볼만 쓴다', /<symbol id="rti-home"/.test(html) && /<use href="#rti-home"\/>/.test(html));
check('좁은 화면 서랍(메뉴 단추·가림막)', /id="sbMenuBtn"/.test(html) && /id="sideScrim"/.test(html) && /@media \(max-width: 999px\)/.test(html) && /body\.side-open \.sidebar/.test(html));
check('지휘소 첫 화면(homeView) 카드 4개', /id="homeView"/.test(html) && /오늘의 안내 도구/.test(html) && /라라 비서/.test(html) && /등록된 견적 차종/.test(html) && /고객 유형/.test(html));

// 기존 기능 보존
for (const id of ['singleView', 'compareView', 'replyView', 'laraView', 'carCard', 'carStrip', 'modeCorp', 'modePersonal', 'tabSingle', 'tabCompare', 'tabReply', 'tabLara', 'wbUrl', 'wbPin', 'wbSetToggle', 'wbBody', 'wbInput', 'wbSendBtn', 'wbLoginBox', 'wbConnectedBox', 'wbKakaoPaste', 'wbSessionBox']) {
  check(`보존된 요소 #${id}`, new RegExp(`id="${id}"`).test(html));
}
check('법인|개인 토글 버튼이 한 번씩만 있다', (html.match(/id="modeCorp"/g) || []).length === 1 && (html.match(/id="modePersonal"/g) || []).length === 1);
check('견적 계산·안내 로직(renderAll·renderPreview·renderCompare·renderReply)이 남아 있다', ['function renderAll()', 'function renderPreview()', 'function renderCompare()', 'function renderReply()', 'function renderHome()'].every((f) => html.includes(f)));
check('Cloudflare Worker 연결 설정 UI(주소·PIN·저장·카카오·세션)가 남아 있다', ['Worker 주소', '접속 PIN', 'wbSave()', 'wbKakaoStart()', 'wbSessionPaste()'].every((k) => html.includes(k)));
check('첫 화면 기본은 지휘소(home)', /return "home";/.test(html) && /if \(v === "chat"\) return "lara";/.test(html));
check('setMode·setView가 지휘소 메뉴와 동기화된다', /data-rt-view/.test(html) && /pageTitle/.test(html) && /cc-car-row/.test(html));

// 🚀 2차 대개편 — 뒤로가기 · 단계별 편집기 · AI 비서 팀 홈
check('상단 ← 뒤로 단추(#navBackBtn)와 history 연동(pushState·popstate·navBack)이 있다', /id="navBackBtn"/.test(html) && /history\.pushState/.test(html) && /addEventListener\("popstate"/.test(html) && /function navBack\(\)/.test(html));
check('지휘소 홈이 AI 비서 팀 카드 4개로 구성된다', ['고객·안부 비서', '스레드 비서', '견적·영업 비서', 'PC 개발 비서'].every((t) => html.includes(t)) && (html.match(/class="cc-card cc-team-card/g) || []).length === 4);
check('단일 안내·차종 비교가 4단계 편집 카드를 쓴다', /id="estimateEditor"/.test(html) && /id="singleEditorMount"/.test(html) && /id="compareEditorMount"/.test(html) && ['차량 선택 · 기본가', '지원혜택 · 할인', '특장 · 용품 / 별도 품목', '실시간 합계 · 카톡 안내 멘트'].every((t) => html.includes(t)));
check('지원혜택 원클릭 프리셋 6종+직접 추가, 특장·용품 프리셋 7종+직접 추가가 있다', ['연말 특별조건', '전시차 기본', '순수 전시차', '탁송료 할인', '다자녀/세제 감면', '노후차 지원'].every((t) => html.includes(t)) && ['썬팅', '블랙박스', '언더코팅', '유리막코팅', '전동 윙바디', '냉동탑/리프트'].every((t) => html.includes(t)) && /addBenefitPreset\(id\)/.test(html) && /addExtraPreset\(id\)/.test(html));
check('혜택·특장 행에서 이름·세부조건·금액·삭제를 자유 편집한다', /updateBenefit\([^,]+, 'name'/.test(html) && /updateBenefit\([^,]+, 'note'/.test(html) && /updateBenefit\([^,]+, 'amount'/.test(html) && /updateExtra\([^,]+, 'name'/.test(html) && /updateExtra\([^,]+, 'note'/.test(html) && /updateExtra\([^,]+, 'amount'/.test(html) && /removeBenefit\(/.test(html) && /removeExtra\(/.test(html));
check('카톡 멘트는 별표 없는 순수 텍스트로 만든다', /buildSingleMessage/.test(html) && /buildCompareMessage/.test(html) && !/\*\*/.test((html.match(/function buildSingleMessage[\s\S]*?function previewRows/) || [''])[0]));

// 🧮 더블픽(월납지원) · 주행거리 초과 패널티 안내 생성기
check('지휘소 메뉴에 더블픽 안내·주행거리 패널티가 있다', /data-rt-view="doublepick"[^>]*>.*?더블픽 안내/.test(html) && /data-rt-view="mileage"[^>]*>.*?주행거리 패널티/.test(html));
check('더블픽·주행거리 패널티 화면이 따로 있다', ['doublepickView', 'mileageView'].every((id) => new RegExp(`id="${id}"`).test(html)) && /RT_VIEW_NAMES = \{[^}]*doublepick: "더블픽 안내"[^}]*mileage: "주행거리 패널티"/.test(html));
check('더블픽 입력(모델·월납입금·1회차 할인·추가 지원금·계약기간·브랜드 톤·약정거리)이 있다', ['dpModel', 'dpMonthly', 'dpBaseDiscount', 'dpExtra', 'dpMonths', 'dpDistanceLabel', 'dpToneChips', 'dpDistancePresets', 'dpDistanceList'].every((id) => new RegExp(`id="${id}"`).test(html)) && html.includes('제네시스 차콜+골드') && html.includes('현대 네이비+블루'));
check('주행거리 입력(차종·신차가격·계약기간 2~5년·예상 총 주행거리)이 있다', ['mlModel', 'mlMsrp', 'mlYears', 'mlExpected', 'mlPresets'].every((id) => new RegExp(`id="${id}"`).test(html)) && ['value="2"', 'value="3"', 'value="4"', 'value="5"'].every((v) => html.includes(v)));
check('두 생성기 모두 화면 미리보기 캔버스·이미지 저장/공유·카톡 멘트 복사가 있다', ['dpPreviewCanvas', 'mlPreviewCanvas', 'dpMsgPreview', 'mlMsgPreview'].every((id) => new RegExp(`id="${id}"`).test(html)) && ['dpSaveImage()', 'dpShareImage()', 'mlSaveImage()', 'mlShareImage()'].every((f) => html.includes(f)) && html.includes('navigator.share'));
check('생성기 계산·이미지 함수(dpCalc·dpMessage·drawDoublePickCanvas·mlCalc·mlMessage·drawMileageCanvas)가 있다', ['function dpCalc(', 'function dpMessage(', 'function drawDoublePickCanvas(', 'function dpCompareRows(', 'function mlCalc(', 'function mlMessage(', 'function drawMileageCanvas(', 'function mlBracketRows('].every((f) => html.includes(f)));
check('생성기 카톡 멘트 빌더에 마크다운 별표(**)가 없다', !/\*\*/.test((html.match(/function dpMessage[\s\S]*?\n}\n/) || [''])[0]) && !/\*\*/.test((html.match(/function mlMessage[\s\S]*?\n}\n/) || [''])[0]));
check('안내 이미지 하단 바에 대리점·카마스터·전화번호가 들어간다', html.includes('현대자동차 어등대리점 | 김성빈 카마스터 · 010-6279-1680') && /genFooterText\(\)/.test(html));
check('서비스워커 캐시가 v7 이상으로 올라갔다', /CACHE = 'raratalk-v([7-9]|\d{2,})'/.test(sw));

// 인라인 스크립트 문법
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
check('인라인 스크립트가 3개 이상 있다', scripts.length >= 3, String(scripts.length));
for (let i = 0; i < scripts.length; i++) {
  try {
    new vm.Script(scripts[i], { filename: `index.html#script${i + 1}` });
    check(`인라인 스크립트 #${i + 1} 문법`, true);
  } catch (e) {
    check(`인라인 스크립트 #${i + 1} 문법`, false, e.message);
  }
}

// ui-logic.test.mjs 가 떼어내는 라라 채팅 구간 경계가 그대로인지
check('라라 채팅 코드 경계(WB_KEY_URL ~ loadReplyState) 유지', html.indexOf('const WB_KEY_URL') > 0 && html.indexOf('\nloadReplyState();', html.indexOf('const WB_KEY_URL')) > 0);

console.log(`\n결과: ${pass}개 통과, ${fail}개 실패`);
process.exit(fail ? 1 : 0);
