// 🚀 RaraTalk 지휘소(견적 스튜디오) 2차 대개편 브라우저 검증 (Chromium headless)
//   · AI 비서 팀 홈 카드 4개 · PC/태블릿/모바일 가로 넘침 없음 · 콘솔 오류 0
//   · ← 뒤로 단추·브라우저 history · 단일 안내·차종 비교 단계별 편집기
//   · 지원혜택/특장 프리셋 추가 및 이름·세부조건·금액 수정·삭제 · 합계·별표 없는 카톡 멘트
//   node cloudflare-worker/test/redesign.browser.mjs

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PW_PATH = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const pwMod = await import(PW_PATH);
const chromium = pwMod.chromium || (pwMod.default && pwMod.default.chromium);
if (!chromium) throw new Error('playwright-core 를 불러오지 못했습니다: ' + PW_PATH);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const ART = path.join(HERE, 'artifacts');
const EXE = process.env.CHROMIUM_PATH || '/workspace/.toolchain/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8' };

function startStatic() {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      const file = path.resolve(ROOT, '.' + rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    } catch { res.writeHead(500); res.end('error'); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) })));
}

async function watchErrors(page, errors) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = (m.location && m.location().url) || '';
    if (/cdn\.jsdelivr\.net/i.test(url)) return;
    errors.push(m.text() + (url ? ' (' + url + ')' : ''));
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
}
const overflowOf = (page) => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, body: document.body.scrollWidth }));

async function main() {
  fs.mkdirSync(ART, { recursive: true });
  const site = await startStatic();
  const browser = await chromium.launch({ executablePath: EXE, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await watchErrors(page, errors);
    console.log('\n[1] 지휘소 홈 — AI 비서 팀 카드 4개');
    await page.goto(site.base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#homeView:not(.hidden)', { timeout: 8000 });
    await sleep(500);
    check('지휘소 첫 화면이 열린다', await page.locator('#homeView').isVisible());
    check('AI 비서 팀 카드가 4개', (await page.locator('.cc-team-card').count()) === 4, String(await page.locator('.cc-team-card').count()));
    const teamText = await page.locator('.cc-team-grid').innerText();
    for (const label of ['고객·안부 비서', '스레드 비서', '견적·영업 비서', 'PC 개발 비서']) check('홈 카드: ' + label, teamText.includes(label));
    check('스레드 계정 안내가 보인다', teamText.includes('@hyundai.raraland'));
    check('처음에는 뒤로 단추가 숨는다', await page.locator('#navBackBtn').isHidden());
    await page.screenshot({ path: path.join(ART, 'est-redesign-01-home-1440.png') });

    console.log('\n[2] 단일 안내 — 단계별 카드 · 프리셋 자유편집 · 합계/멘트 연동');
    await page.click('[data-rt-view="single"]');
    await page.waitForSelector('#singleView:not(.hidden)', { timeout: 5000 });
    await sleep(300);
    check('단일 안내 화면이 열린다', await page.locator('#singleView').isVisible());
    check('상단 ← 뒤로 단추가 보인다', await page.locator('#navBackBtn').isVisible());
    check('단계 카드 4개(차량·혜택·특장·합계/멘트)', (await page.locator('#estimateEditor .step-card').count()) === 4, String(await page.locator('#estimateEditor .step-card').count()));
    const bp = await page.locator('#benefitPresets .preset-chip').allInnerTexts();
    for (const need of ['연말 특별조건', '전시차 기본', '순수 전시차', '탁송료 할인', '다자녀/세제 감면', '노후차 지원', '+ 직접 추가']) check('지원혜택 프리셋: ' + need, bp.some((t) => t.includes(need)), bp.join(' / '));
    const ep = await page.locator('#extraPresets .preset-chip').allInnerTexts();
    for (const need of ['썬팅', '블랙박스', '언더코팅', '유리막코팅', '전동 윙바디', '냉동탑/리프트', '탁송료', '+ 직접 추가']) check('특장·용품 프리셋: ' + need, ep.some((t) => t.includes(need)), ep.join(' / '));

    const before = Number((await page.locator('#estSumTotal').innerText()).replace(/[^0-9]/g, ''));
    await page.locator('#benefitPresets [data-benefit-preset="yearEnd"]').click();
    await sleep(200);
    const brow = page.locator('#benefitList .item-row').last();
    await brow.locator('.item-name').fill('연말 특별조건 수정');
    await brow.locator('.item-note').fill('재고 한정 · 12월 말까지');
    await brow.locator('.item-amount').fill('550000');
    await sleep(250);
    const afterB = Number((await page.locator('#estSumTotal').innerText()).replace(/[^0-9]/g, ''));
    check('혜택 이름·조건·금액 수정이 합계에 반영(-55만)', afterB === before - 550000, `${before} → ${afterB}`);
    let msg = await page.locator('#singleMsgPreview').innerText();
    check('멘트에 수정한 혜택 이름·조건·금액이 들어간다', msg.includes('연말 특별조건 수정') && msg.includes('재고 한정 · 12월 말까지') && msg.includes('-550,000원'));
    check('멘트에 마크다운 별표(**)가 없다', !msg.includes('**'));

    // 반영 방식을 '지원 안내'로 바꾸면 총액 차감이 풀린다.
    await brow.locator('.item-apply').selectOption('support');
    await sleep(250);
    const afterSupport = Number((await page.locator('#estSumTotal').innerText()).replace(/[^0-9]/g, ''));
    check('반영 방식을 지원 안내로 바꾸면 총액 차감에서 빠진다', afterSupport === afterB + 550000, `${afterB} → ${afterSupport}`);
    await brow.locator('.item-apply').selectOption('deduct');
    await sleep(200);

    const extraBefore = await page.locator('#extraList .item-row').count();
    await page.locator('#extraPresets [data-extra-preset="tinting"]').click();
    await sleep(200);
    check('특장·용품 프리셋을 누르면 행이 추가된다', (await page.locator('#extraList .item-row').count()) === extraBefore + 1);
    const erow = page.locator('#extraList .item-row').last();
    await erow.locator('.item-name').fill('썬팅 - 레인보우 V90');
    await erow.locator('.item-note').fill('앞면 35% / 뒷면 15%');
    await erow.locator('.item-amount').fill('450000');
    await sleep(250);
    const afterE = Number((await page.locator('#estSumTotal').innerText()).replace(/[^0-9]/g, ''));
    check('특장·용품 이름·내용·금액 수정이 합계에 반영(+45만)', afterE === afterB + 450000, `${afterB} → ${afterE}`);
    msg = await page.locator('#singleMsgPreview').innerText();
    check('멘트에 썬팅 브랜드·농도·금액이 들어간다', msg.includes('썬팅 - 레인보우 V90') && msg.includes('앞면 35% / 뒷면 15%') && msg.includes('450,000원'));
    // 삭제 단추 동작
    await page.locator('#extraList .item-row').last().locator('.item-del').click();
    await sleep(200);
    check('추가한 특장·용품을 삭제할 수 있다', (await page.locator('#extraList .item-row').count()) === extraBefore);
    await page.locator('#extraPresets [data-extra-preset="tinting"]').click();
    await sleep(200);
    await page.locator('#extraList .item-row').last().locator('.item-name').fill('썬팅 - 레인보우 V90');
    await page.locator('#extraList .item-row').last().locator('.item-note').fill('앞면 35% / 뒷면 15%');
    await page.locator('#extraList .item-row').last().locator('.item-amount').fill('450000');
    await sleep(200);
    await page.evaluate(() => { const s = document.getElementById('singleView'); if (s) s.closest('.doc-scroll, .container, body'); document.querySelector('.doc-scroll')?.scrollTo(0, 0); window.scrollTo(0, 0); });
    await sleep(150);
    await page.screenshot({ path: path.join(ART, 'est-redesign-02-single-1440.png') });

    console.log('\n[3] 차종 비교 — 같은 편집기로 비교표·멘트 즉시 반영');
    await page.click('[data-rt-view="compare"]');
    await page.waitForSelector('#compareView:not(.hidden)');
    await sleep(300);
    check('차종 비교 화면이 열린다', await page.locator('#compareView').isVisible());
    check('차종 비교에서도 단계별 편집기를 그대로 쓴다', (await page.locator('#compareEditorMount #estimateEditor .step-card').count()) === 4);
    check('비교표가 차종별로 그려진다', (await page.locator('#compareTable tbody tr').count()) >= 6);
    const cmpMsg = await page.locator('#compareMsgPreview').innerText();
    check('비교 멘트에도 수정한 혜택·썬팅이 들어간다', cmpMsg.includes('연말 특별조건 수정') && cmpMsg.includes('썬팅 - 레인보우 V90'));
    check('비교 멘트에도 별표(**)가 없다', !cmpMsg.includes('**'));
    await page.screenshot({ path: path.join(ART, 'est-redesign-03-compare-1440.png') });

    console.log('\n[4] 뒤로가기 — 상단 버튼과 브라우저 history');
    await page.evaluate("setView('home', {replaceHistory:true})"); await sleep(250);
    await page.evaluate("history.replaceState({ raratalkEstimate: true, view: 'home', depth: 0 }, '')");
    await page.evaluate("setView('single')"); await sleep(250);
    await page.evaluate("setView('compare')"); await sleep(250);
    check('비교 화면에서 뒤로 단추 보임', await page.locator('#navBackBtn').isVisible());
    await page.goBack(); await sleep(350);
    check('브라우저 뒤로 → 단일 안내', (await page.locator('#singleView').isVisible()) && (await page.locator('#pageTitle').innerText()) === '단일 안내');
    await page.goBack(); await sleep(350);
    check('브라우저 뒤로 → 지휘소 홈', (await page.locator('#homeView').isVisible()) && (await page.locator('#pageTitle').innerText()) === '지휘소');
    check('홈에서는 뒤로 단추가 숨는다', await page.locator('#navBackBtn').isHidden());
    await page.evaluate("setView('single')"); await sleep(250);
    await page.click('#navBackBtn'); await sleep(350);
    check('상단 ← 뒤로 단추 → 지휘소 홈', (await page.locator('#homeView').isVisible()) && (await page.locator('#navBackBtn').isHidden()));
    await page.evaluate("setView('reply')"); await sleep(250);
    check('답문의 화면에도 뒤로 단추가 보인다', (await page.locator('#replyView').isVisible()) && (await page.locator('#navBackBtn').isVisible()));
    await page.click('#navBackBtn'); await sleep(300);

    console.log('\n[4-2] 더블픽(월납지원) 안내 생성기 — 계산 · 이미지 · 카톡 멘트');
    await page.click('[data-rt-view="doublepick"]');
    await page.waitForSelector('#doublepickView:not(.hidden)', { timeout: 5000 });
    await sleep(400);
    check('지휘소 메뉴로 더블픽 안내 화면이 열린다', await page.locator('#doublepickView').isVisible());
    check('더블픽 화면에도 상단 ← 뒤로 단추가 보인다', await page.locator('#navBackBtn').isVisible());
    const dpSum0 = await page.locator('#dpSummary').innerText();
    check('기본 예시(월 175만·1회차 할인 1,679만·24개월)가 자동 계산된다', dpSum0.includes('1,050,417원') && dpSum0.includes('1~9회차 (9개월)') && dpSum0.includes('10회차 710,000원') && dpSum0.includes('11회차부터') && dpSum0.includes('25,210,000원'), dpSum0.slice(0, 160));
    check('더블픽 미리보기 캔버스가 그려진다(1080px 이상, 비어 있지 않음)', await page.evaluate(() => {
      const c = document.getElementById('dpPreviewCanvas');
      if (!c || !c.width) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(40, c.height)).data;
      let nonZero = 0; for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2]) nonZero++;
      return c.width >= 1080 && nonZero > 0;
    }));
    await page.locator('#dpExtra').fill('210000');
    await sleep(250);
    const dpSum1 = await page.locator('#dpSummary').innerText();
    check('추가 지원금을 바꾸면 총 월납지원금·면제 회차가 즉시 바뀐다(1,700만 → 10회차 부분 50만)', dpSum1.includes('17,000,000원') && dpSum1.includes('10회차 500,000원') && dpSum1.includes('11회차부터'));
    await page.locator('[data-dp-tone="hyundai"]').click();
    await sleep(200);
    check('브랜드 톤을 현대 네이비+블루로 바꿀 수 있다', await page.locator('[data-dp-tone="hyundai"]').evaluate((el) => el.classList.contains('active')) && await page.evaluate(() => dpState.tone === 'hyundai'));
    await page.locator('#dpDistancePresets [data-dp-dist="d15"]').click();
    await sleep(250);
    check('약정거리 프리셋을 누르면 비교행이 추가되고 비교표가 보인다', (await page.locator('#dpDistanceList .dp-dist-row').count()) === 1 && (await page.locator('#dpCompareWrap').isVisible()));
    const dpCmpText = await page.locator('#dpCompareTable').innerText();
    check('약정거리별 비교표가 기본 약정 + 추가 약정을 보여 준다', dpCmpText.includes('연 10,000km') && dpCmpText.includes('연 15,000km'));
    await page.locator('#dpDistanceList .dp-dist-row .item-amount').fill('1830000');
    await sleep(250);
    check('약정거리별 월 납입금을 고치면 그 행의 평균이 다시 계산된다', (await page.locator('#dpCompareTable').innerText()).includes('1,121,667원'));
    const dpMsg = await page.locator('#dpMsgPreview').innerText();
    check('더블픽 카톡 멘트에 핵심 수치·약정거리 비교·연락처가 들어간다', dpMsg.includes('총 월납지원금: 17,000,000원') && dpMsg.includes('약정거리별 비교') && dpMsg.includes('연 15,000km') && dpMsg.includes('현대자동차 어등대리점 | 김성빈 카마스터 · 010-6279-1680'));
    check('더블픽 카톡 멘트에 마크다운 별표(**)가 없다', !dpMsg.includes('**'));
    const [dpDownload] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.locator('#doublepickView button:has-text("이미지 저장 (PNG)")').click()]);
    check('더블픽 안내 이미지를 PNG 파일로 저장한다', !!dpDownload && /더블픽_안내\.png$/.test(dpDownload.suggestedFilename()), dpDownload && dpDownload.suggestedFilename());
    check('공유하기 단추가 있다', (await page.locator('#doublepickView button:has-text("공유하기")').count()) === 1);
    await page.screenshot({ path: path.join(ART, 'est-redesign-09-doublepick-1440.png') });

    console.log('\n[4-3] 주행거리 초과 패널티 안내 생성기 — 계산 · 이미지 · 카톡 멘트');
    await page.evaluate("setView('mileage')");
    await sleep(400);
    check('주행거리 패널티 화면이 열린다', await page.locator('#mileageView').isVisible());
    const mlBan0 = await page.locator('#mlBanner').innerText();
    check('3년 82,000km → 연평균 25,000km 초과로 반납(가격보장) 불가 경고', mlBan0.includes('반납(가격보장) 불가') && mlBan0.includes('27,333km'), mlBan0);
    const mlSum0 = await page.locator('#mlSummary').innerText();
    check('초과 22,000km · 감가율 10% · 감가금액 2,500,000원이 계산된다', mlSum0.includes('22,000km') && mlSum0.includes('10%') && mlSum0.includes('2,500,000원'));
    await page.locator('#mlYears').selectOption('5');
    await sleep(250);
    const mlSum5 = await page.locator('#mlSummary').innerText();
    check('계약기간을 5년으로 바꾸면 기준 주행거리 100,000km로 다시 계산된다', mlSum5.includes('100,000km') && (await page.locator('#mlBanner').innerText()).includes('기준 주행거리'), mlSum5.slice(0, 140));
    await page.locator('#mlPresets .preset-chip', { hasText: '연 3만km' }).click();
    await sleep(250);
    check('빠른 예상 주행거리 프리셋을 누르면 예상 총 주행거리가 바뀐다(5년 × 3만 = 150,000km)', (await page.locator('#mlExpected').inputValue()) === '150000');
    await page.locator('#mlYears').selectOption('3');
    await page.locator('#mlExpected').fill('50000');
    await sleep(250);
    check('기준 이내로 바꾸면 초과 감가 없음 안내로 바뀐다', (await page.locator('#mlBanner').innerText()).includes('초과 감가 없음') && (await page.locator('#mlSummary').innerText()).includes('0원'));
    await page.locator('#mlExpected').fill('82000');
    await sleep(250);
    check('주행거리 미리보기 캔버스에 구간별 표·TIP·하단 바가 그려진다(1080px 이상)', await page.evaluate(() => {
      const c = document.getElementById('mlPreviewCanvas');
      if (!c || !c.width) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(60, c.height)).data;
      let nonZero = 0; for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2]) nonZero++;
      return c.width >= 1080 && c.height > 800 && nonZero > 0;
    }));
    const mlMsg = await page.locator('#mlMsgPreview').innerText();
    check('주행거리 카톡 멘트에 초과 수치·감가율·감가금액·반납 불가 경고가 들어간다', mlMsg.includes('예상 총 주행거리: 82,000km') && mlMsg.includes('감가율: 10%') && mlMsg.includes('예상 감가금액: 2,500,000원') && mlMsg.includes('반납(가격보장)이 불가합니다'));
    check('주행거리 카톡 멘트에도 별표(**)가 없다', !mlMsg.includes('**'));
    const [mlDownload] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.locator('#mileageView button:has-text("이미지 저장 (PNG)")').click()]);
    check('주행거리 안내 이미지를 PNG 파일로 저장한다', !!mlDownload && /주행거리_초과_안내\.png$/.test(mlDownload.suggestedFilename()), mlDownload && mlDownload.suggestedFilename());
    await page.screenshot({ path: path.join(ART, 'est-redesign-10-mileage-1440.png') });
    await page.click('#navBackBtn'); await sleep(350);
    check('뒤로 단추 → 더블픽 안내 화면', await page.locator('#doublepickView').isVisible());
    await page.click('#navBackBtn'); await sleep(350);
    check('뒤로 단추 → 지휘소 홈', await page.locator('#homeView').isVisible());

    console.log('\n[5] PC / 태블릿 — 가로 넘침 없음 · 콘솔 오류 0');
    for (const [w, h, label] of [[1440, 900, 'PC'], [1024, 768, '태블릿']]) {
      await page.setViewportSize({ width: w, height: h });
      for (const v of ['home', 'single', 'compare', 'reply', 'doublepick', 'mileage']) {
        await page.evaluate((view) => { try { window.setView(view); } catch {} }, v);
        await sleep(250);
        const ov = await overflowOf(page);
        check(`${label} ${w}px · ${v}: 가로 넘침 없음`, ov.sw <= ov.cw + 1, JSON.stringify(ov));
      }
    }
    await page.close();

    console.log('\n[6] 모바일 390px — 첫 화면부터 실제 메뉴로 이동 · 가로 넘침 없음');
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await watchErrors(mobile, errors);
    await mobile.goto(site.base + '/', { waitUntil: 'domcontentloaded' });
    await mobile.waitForSelector('#homeView:not(.hidden)');
    await sleep(400);
    check('모바일 첫 화면: 지휘소 홈이 보인다', await mobile.locator('#homeView').isVisible());
    let ov = await overflowOf(mobile);
    check('모바일 390px · home: 가로 넘침 없음', ov.sw <= ov.cw + 1, JSON.stringify(ov));
    await mobile.screenshot({ path: path.join(ART, 'est-redesign-04-mobile-home-390.png') });
    await mobile.click('#sbMenuBtn');
    await sleep(250);
    await mobile.click('[data-rt-view="single"]');
    await mobile.waitForSelector('#singleView:not(.hidden)');
    await sleep(350);
    check('모바일 메뉴로 단일 안내에 들어간다', await mobile.locator('#singleView').isVisible());
    check('모바일에서도 ← 뒤로 단추가 보인다', await mobile.locator('#navBackBtn').isVisible());
    ov = await overflowOf(mobile);
    check('모바일 390px · single: 가로 넘침 없음', ov.sw <= ov.cw + 1, JSON.stringify(ov));
    await mobile.locator('#benefitPresets [data-benefit-preset="displayBase"]').scrollIntoViewIfNeeded();
    await mobile.locator('#benefitPresets [data-benefit-preset="displayBase"]').click();
    await sleep(200);
    check('모바일에서도 혜택 프리셋을 누르면 행이 추가된다', (await mobile.locator('#benefitList .item-row').count()) >= 1);
    ov = await overflowOf(mobile);
    check('모바일 390px · single 편집 후에도 가로 넘침 없음', ov.sw <= ov.cw + 1, JSON.stringify(ov));
    await mobile.screenshot({ path: path.join(ART, 'est-redesign-05-mobile-single-390.png') });
    await mobile.click('#navBackBtn');
    await sleep(350);
    check('모바일 뒤로 단추 → 지휘소 홈', await mobile.locator('#homeView').isVisible());
    // 서랍으로 compare 열기
    await mobile.click('#sbMenuBtn'); await sleep(200);
    await mobile.click('[data-rt-view="compare"]'); await mobile.waitForSelector('#compareView:not(.hidden)'); await sleep(300);
    ov = await overflowOf(mobile);
    check('모바일 390px · compare: 가로 넘침 없음', ov.sw <= ov.cw + 1, JSON.stringify(ov));
    await mobile.screenshot({ path: path.join(ART, 'est-redesign-06-mobile-compare-390.png') });
    await mobile.goBack(); await sleep(300);
    await mobile.click('#sbMenuBtn'); await sleep(200);
    await mobile.click('[data-rt-view="mileage"]'); await mobile.waitForSelector('#mileageView:not(.hidden)'); await sleep(350);
    check('모바일 메뉴로 주행거리 패널티 화면이 열린다', await mobile.locator('#mileageView').isVisible());
    ov = await overflowOf(mobile);
    check('모바일 390px · mileage: 가로 넘침 없음', ov.sw <= ov.cw + 1, JSON.stringify(ov));
    await mobile.screenshot({ path: path.join(ART, 'est-redesign-07-mobile-mileage-390.png') });
    await mobile.click('#navBackBtn'); await sleep(350);
    check('모바일 뒤로 → 홈', await mobile.locator('#homeView').isVisible());
    await mobile.click('#sbMenuBtn'); await sleep(200);
    await mobile.click('[data-rt-view="doublepick"]'); await mobile.waitForSelector('#doublepickView:not(.hidden)'); await sleep(350);
    ov = await overflowOf(mobile);
    check('모바일 390px · doublepick: 가로 넘침 없음', ov.sw <= ov.cw + 1, JSON.stringify(ov));
    await mobile.screenshot({ path: path.join(ART, 'est-redesign-08-mobile-doublepick-390.png') });
    await mobile.click('#navBackBtn'); await sleep(300);
    check('모바일 더블픽 뒤로 → 홈', await mobile.locator('#homeView').isVisible());
    await mobile.close();

    check('콘솔·페이지 오류 0건', errors.length === 0, errors.slice(0, 5).join(' || '));
  } finally {
    await browser.close().catch(() => {});
    await site.close().catch(() => {});
  }
  console.log(`\n결과: ${pass}개 통과, ${fail}개 실패`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('검증 실패:', e); process.exit(1); });
