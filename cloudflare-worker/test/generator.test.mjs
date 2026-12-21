// 🧮 RaraTalk 지휘소(견적 스튜디오) — 더블픽(월납지원) · 주행거리 초과 패널티 계산/멘트/이미지 생성 단위 검증
//   node --test cloudflare-worker/test/generator.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

function sliceBetween(startMark, endMark) {
  const a = SRC.indexOf(startMark);
  const b = SRC.indexOf(endMark, a);
  assert.ok(a >= 0 && b > a, startMark + ' ~ ' + endMark + ' 구간을 찾지 못했습니다');
  return SRC.slice(a, b);
}

function genContext(localValues) {
  const store = new Map(Object.entries(localValues || {}));
  const snippet = sliceBetween('function genWon(n) {', '/* ---------- 라라 채팅 : Cloudflare Worker 실시간 브리지 ---------- */');
  const ctx = vm.createContext({
    console, Date, Math, Number, String, Array, Object, JSON,
    setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    document: { getElementById() { return null; }, querySelectorAll() { return []; }, activeElement: null },
    window: { innerWidth: 1440 },
    navigator: {},
    showToast() {},
    escAttr(v) { return String(v == null ? '' : v); },
    wrapCanvas(ctx2, text) { return [String(text)]; },
  });
  vm.runInContext(snippet, ctx);
  ctx.__store = store;
  return ctx;
}

test('더블픽 계산: 1회차 할인 1,679만원·월 174만원·24개월 → 전액 면제 9회차, 첫 부분 납입 10회차', () => {
  const ctx = genContext();
  const s = vm.runInContext('dpCalc({ monthly: 1740000, baseDiscount: 16790000, extra: 0, months: 24 })', ctx);
  assert.equal(s.totalSupport, 16790000);
  assert.equal(s.fullExempt, 9, '16,790,000 / 1,740,000 = 9.649 → 9개월 전액 면제');
  assert.equal(s.partialMonth, 10);
  assert.equal(s.partialSupport, 1130000);
  assert.equal(s.partialAmount, 610000);
  assert.equal(s.normalStart, 11);
  assert.equal(s.totalPaid, 24 * 1740000 - 16790000);
  assert.equal(s.avgMonthly, Math.round((24 * 1740000 - 16790000) / 24));

  // GV80 예시(연 10,000km · 월 165.85만원 · 1회차 할인 11,817,800원) — 약 7개월 면제, 실질 월 약 117만원
  const g = vm.runInContext('dpCalc({ monthly: 1658500, baseDiscount: 11817800, extra: 0, months: 24 })', ctx);
  assert.equal(g.fullExempt, 7);
  assert.equal(g.partialMonth, 8);
  assert.equal(g.partialAmount, 1450200);
  assert.equal(g.normalStart, 9);
  assert.equal(g.totalPaid, 27986200);
  assert.equal(g.avgMonthly, 1166092);
});

test('더블픽 계산: 추가 지원금 합산·정확히 나눠떨어지는 경우·전액 면제·지원금 0원 경계', () => {
  const ctx = genContext();
  // 추가 지원금 21만원 → 총 1,700만원
  const a = vm.runInContext('dpCalc({ monthly: 1750000, baseDiscount: 16790000, extra: 210000, months: 24 })', ctx);
  assert.equal(a.totalSupport, 17000000);
  assert.equal(a.fullExempt, 9);
  assert.equal(a.partialMonth, 10);
  assert.equal(a.partialSupport, 1250000);
  assert.equal(a.partialAmount, 500000);
  assert.equal(a.normalStart, 11);
  assert.equal(a.totalPaid, 25000000);
  assert.equal(a.avgMonthly, Math.round(25000000 / 24));

  // 정확히 나눠떨어지면(면제 5개월) 첫 부분 납입 없이 6회차부터 정상 납입
  const b = vm.runInContext('dpCalc({ monthly: 1000000, baseDiscount: 5000000, extra: 0, months: 24 })', ctx);
  assert.equal(b.fullExempt, 5);
  assert.equal(b.partialMonth, 0);
  assert.equal(b.normalStart, 6);
  assert.equal(b.totalPaid, 19000000);
  assert.equal(b.avgMonthly, Math.round(19000000 / 24));

  // 지원금이 계약 총액 이상이면 전액 면제(실납입 0원)
  const c = vm.runInContext('dpCalc({ monthly: 1000000, baseDiscount: 30000000, extra: 0, months: 24 })', ctx);
  assert.equal(c.fullExempt, 24);
  assert.equal(c.partialMonth, 0);
  assert.equal(c.normalStart, 0);
  assert.equal(c.totalPaid, 0);
  assert.equal(c.avgMonthly, 0);

  // 지원금이 없으면 1회차부터 정상 납입
  const d = vm.runInContext('dpCalc({ monthly: 1000000, baseDiscount: 0, extra: 0, months: 24 })', ctx);
  assert.equal(d.fullExempt, 0);
  assert.equal(d.normalStart, 1);
  assert.equal(d.totalPaid, 24000000);
  assert.equal(d.avgMonthly, 1000000);
});

test('더블픽 약정거리 비교: 기본 약정 + 최대 3개 약정거리를 같은 지원금으로 각각 계산한다', () => {
  const ctx = genContext();
  const state = {
    model: 'GV70 2026 2.5T AWD', tone: 'genesis', monthly: 1658500, distanceLabel: '연 10,000km',
    baseDiscount: 11817800, extra: 0, months: 24,
    rows: [{ label: '연 15,000km', monthly: 1720000 }, { label: '연 20,000km', monthly: 1805000 }]
  };
  ctx.state = state;
  const out = vm.runInContext('dpCompareRows(state)', ctx);
  assert.equal(out.length, 3);
  assert.equal(out[0].label, '연 10,000km');
  assert.equal(out[0].monthly, 1658500);
  assert.equal(out[0].main, true);
  assert.equal(out[1].label, '연 15,000km');
  assert.equal(out[1].monthly, 1720000);
  assert.equal(out[2].label, '연 20,000km');
  // 월 납입금이 높을수록 전액 면제 개월이 줄어든다(같은 1회차 할인 기준).
  assert.ok(out[0].fullExempt >= out[2].fullExempt);
  assert.equal(out[0].avgMonthly, Math.round((24 * 1658500 - 11817800) / 24));
  assert.equal(out[1].avgMonthly, Math.round((24 * 1720000 - 11817800) / 24));
  // rows 가 없어도 기본 약정 한 줄은 나온다.
  const single = vm.runInContext('dpCompareRows(Object.assign({}, state, { rows: [] }))', ctx);
  assert.equal(single.length, 1);
  assert.equal(single[0].label, '연 10,000km');
});

test('더블픽 카톡 멘트: 별표(**) 없이 순수 텍스트로 핵심 수치·약정거리 비교·연락처가 들어간다', () => {
  const ctx = genContext();
  ctx.state = {
    model: 'GV70 2026 2.5T AWD', tone: 'genesis', monthly: 1750000, distanceLabel: '연 10,000km',
    baseDiscount: 16790000, extra: 0, months: 24,
    rows: [{ label: '연 15,000km', monthly: 1830000 }]
  };
  const msg = vm.runInContext('dpMessage(state)', ctx);
  assert.ok(!msg.includes('**'), '카톡 멘트에는 마크다운 별표가 없어야 한다');
  for (const need of [
    'GV70 2026 2.5T AWD', '24개월', '1,750,000원', '연 10,000km', '1회차 할인: 16,790,000원', '추가 지원금: 0원',
    '총 월납지원금: 16,790,000원', '전액 면제: 1~9회차 (9개월)', '첫 부분 납입: 10회차 710,000원',
    '정상 납입 시작: 11회차부터', '총 실납입액: 25,210,000원', '실질 월 평균 납입금: 1,050,417원',
    '약정거리별 비교', '연 15,000km: 월 1,830,000원', '현대자동차 어등대리점 | 김성빈 카마스터 · 010-6279-1680'
  ]) assert.ok(msg.includes(need), '멘트에 빠진 항목: ' + need);
  ctx.state.rows = [];
  assert.ok(!vm.runInContext('dpMessage(state)', ctx).includes('약정거리별 비교'));
});

test('주행거리 초과 계산: 3년 82,000km → 기준 60,000km, 초과 22,000km, 10% 감가, 반납 불가 경고', () => {
  const ctx = genContext();
  const c = vm.runInContext('mlCalc({ msrp: 25000000, years: 3, expected: 82000 })', ctx);
  assert.equal(c.baseKm, 60000);
  assert.equal(c.noReturnLine, 75000);
  assert.equal(c.excess, 22000);
  assert.equal(c.steps, 5);
  assert.equal(c.rate, 10, '5,000km마다 2% → 5구간 = 10%');
  assert.equal(c.amount, 2500000);
  assert.equal(c.bracketFrom, 20001);
  assert.equal(c.bracketTo, 25000);
  assert.equal(c.noReturn, true, '연평균 27,333km > 25,000km → 반납(가격보장) 불가');
  assert.ok(Math.abs(c.avgYear - 27333.333) < 0.01);

  // 기준 이내
  const within = vm.runInContext('mlCalc({ msrp: 25000000, years: 3, expected: 60000 })', ctx);
  assert.equal(within.excess, 0);
  assert.equal(within.rate, 0);
  assert.equal(within.amount, 0);
  assert.equal(within.noReturn, false);

  // 초과 5,000km 단위 올림: 1km 초과도 2%(1구간)
  const one = vm.runInContext('mlCalc({ msrp: 25000000, years: 3, expected: 60001 })', ctx);
  assert.equal(one.steps, 1);
  assert.equal(one.rate, 2);
  assert.equal(one.amount, 500000);
  const over = vm.runInContext('mlCalc({ msrp: 25000000, years: 3, expected: 65001 })', ctx);
  assert.equal(over.steps, 2);
  assert.equal(over.rate, 4);
  assert.equal(over.amount, 1000000);

  // 연평균 25,000km 경계: 75,000km 는 유지, 75,001km 는 불가
  assert.equal(vm.runInContext('mlCalc({ msrp: 25000000, years: 3, expected: 75000 }).noReturn', ctx), false);
  assert.equal(vm.runInContext('mlCalc({ msrp: 25000000, years: 3, expected: 75001 }).noReturn', ctx), true);

  // 계약기간별 기준 주행거리 (연 20,000km) · 반납 기준 (연 25,000km)
  const y2 = vm.runInContext('mlCalc({ msrp: 30000000, years: 2, expected: 52000 })', ctx);
  assert.equal(y2.baseKm, 40000);
  assert.equal(y2.noReturnLine, 50000);
  assert.equal(y2.excess, 12000);
  assert.equal(y2.rate, 6);
  assert.equal(y2.amount, 1800000);
  assert.equal(y2.noReturn, true);
  const y5 = vm.runInContext('mlCalc({ msrp: 30000000, years: 5, expected: 110000 })', ctx);
  assert.equal(y5.baseKm, 100000);
  assert.equal(y5.noReturnLine, 125000);
  assert.equal(y5.excess, 10000);
  assert.equal(y5.rate, 4);
  assert.equal(y5.noReturn, false);
});

test('주행거리 구간별 예시표: 기준 행 + 초과 5,000km 구간 5개, 반납 불가 구간을 표시한다', () => {
  const ctx = genContext();
  const rows = vm.runInContext('mlBracketRows(mlCalc({ msrp: 25000000, years: 3, expected: 82000 }))', ctx);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].step, 0);
  assert.equal(rows[0].rate, 0);
  assert.equal(rows[0].toTotal, 60000);
  assert.deepEqual(Array.from(rows, r => r.rate), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(Array.from(rows, r => r.amount), [0, 500000, 1000000, 1500000, 2000000, 2500000]);
  assert.equal(rows[1].fromTotal, 60001);
  assert.equal(rows[1].toTotal, 65000);
  assert.equal(rows[5].fromTotal, 80001);
  assert.equal(rows[5].toTotal, 85000);
  // 3년 기준 반납(가격보장) 한도 75,000km: 75,000km 이하 구간은 가능, 넘는 구간은 불가.
  assert.deepEqual(Array.from(rows, r => r.noReturn), [false, false, false, false, true, true]);
  // 표의 마지막 행이 현재 초과 구간(10%).
  assert.equal(rows[rows.length - 1].step, 5);
});

test('주행거리 카톡 멘트: 별표(**) 없이 초과 수치·감가율·감가금액·반납 불가 경고·연락처가 들어간다', () => {
  const ctx = genContext();
  ctx.state = { model: '디 올 뉴 아반떼 차량반납 유예형', msrp: 25000000, years: 3, expected: 82000 };
  const msg = vm.runInContext('mlMessage(state)', ctx);
  assert.ok(!msg.includes('**'));
  for (const need of [
    '디 올 뉴 아반떼 차량반납 유예형', '신차가격(MSRP): 25,000,000원', '3년 (기준 주행거리 연 20,000km → 60,000km)',
    '예상 총 주행거리: 82,000km', '초과 주행거리: 22,000km', '초과 구간: +20,001~25,000km',
    '감가율: 10%', '예상 감가금액: 2,500,000원', '연평균 예상 주행거리: 약 27,333km',
    '연평균 25,000km(총 75,000km)를 초과해 반납(가격보장)이 불가합니다', '현대자동차 어등대리점 | 김성빈 카마스터 · 010-6279-1680'
  ]) assert.ok(msg.includes(need), '멘트에 빠진 항목: ' + need);
  // 기준 이내면 감가 0원, 반납 조건 유지로 안내한다.
  ctx.state = { model: '아반떼', msrp: 25000000, years: 3, expected: 50000 };
  const ok = vm.runInContext('mlMessage(state)', ctx);
  assert.ok(ok.includes('초과 주행거리: 없음 (기준 이내)'));
  assert.ok(ok.includes('감가율: 0%') && ok.includes('예상 감가금액: 0원'));
  assert.ok(ok.includes('반납(가격보장) 조건이 유지됩니다'));
});

test('화면·이미지 생성기 구성: 두 화면·사이드바 메뉴·캔버스 미리보기·저장/공유·프리셋이 있다', () => {
  for (const id of ['doublepickView', 'mileageView', 'dpModel', 'dpMonthly', 'dpBaseDiscount', 'dpExtra', 'dpMonths', 'dpDistanceLabel', 'dpToneChips', 'dpDistancePresets', 'dpDistanceList', 'dpSummary', 'dpCompareTable', 'dpPreviewCanvas', 'dpMsgPreview', 'mlModel', 'mlMsrp', 'mlYears', 'mlExpected', 'mlPresets', 'mlBanner', 'mlSummary', 'mlPreviewCanvas', 'mlMsgPreview']) {
    assert.ok(new RegExp('id="' + id + '"').test(SRC), '빠진 요소 #' + id);
  }
  for (const view of ['doublepick', 'mileage']) {
    assert.ok(new RegExp('data-rt-view="' + view + '"').test(SRC), '사이드바 메뉴: ' + view);
  }
  assert.ok(/RT_VIEW_NAMES\s*=\s*\{[^}]*doublepick:\s*"더블픽 안내"[^}]*mileage:\s*"주행거리 패널티"/.test(SRC));
  for (const fn of ['dpCalc', 'dpCompareRows', 'dpMessage', 'drawDoublePickCanvas', 'dpSaveImage', 'dpShareImage', 'mlCalc', 'mlBracketRows', 'mlMessage', 'drawMileageCanvas', 'mlSaveImage', 'mlShareImage']) {
    assert.ok(SRC.includes('function ' + fn) || SRC.includes('async function ' + fn), '함수 누락: ' + fn);
  }
  // 화면 미리보기 캔버스 + 저장/공유 버튼
  assert.ok(SRC.includes('onclick="dpSaveImage()"') && SRC.includes('onclick="dpShareImage()"') && SRC.includes('onclick="mlSaveImage()"') && SRC.includes('onclick="mlShareImage()"'));
  assert.ok(SRC.includes('navigator.share') && SRC.includes('toDataURL("image/png")'));
  // 브랜드 톤 2종 · 약정거리 프리셋 · 빠른 예상 주행거리 프리셋
  assert.ok(SRC.includes('제네시스 차콜+골드') && SRC.includes('현대 네이비+블루'));
  assert.ok(SRC.includes('연 10,000km') && SRC.includes('연 15,000km') && SRC.includes('연 20,000km'));
  assert.ok(SRC.includes('연 2.5만km') && SRC.includes('연 3만km') && SRC.includes('연 4만km'));
  // 서비스워커 캐시 버전이 올라갔다(v7 이상)
  const sw = fs.readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
  const m = sw.match(/CACHE = 'raratalk-v(\d+)'/);
  assert.ok(m && Number(m[1]) >= 7, '서비스워커 캐시 버전이 v7 이상이어야 한다');
});
