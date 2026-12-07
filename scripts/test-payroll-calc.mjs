import assert from 'node:assert/strict';
import {
  calculatePayslip, defaultSettings, defaultNpsMode, monthAmounts, toPayrollItems, amountsFromRecord,
  sanitizeSettings, floor10, emptyWorkerSetting,
} from '../src/services/virtualOffice/payrollCalc.ts';

let n = 0;
const ok = (fn) => { fn(); n++; };

ok(() => assert.equal(floor10(2_800_000 * 0.009), 25_200)); // 부동소수점 오차
// 국민연금 방식 기본값: 참예우 계열·축협유통만 요율
ok(() => assert.equal(defaultNpsMode('참예우 전주'), 'RATE'));
ok(() => assert.equal(defaultNpsMode('참예우김제'), 'RATE'));
ok(() => assert.equal(defaultNpsMode('참예우 전주판매'), 'RATE'));
ok(() => assert.equal(defaultNpsMode('(주)축협유통'), 'RATE'));
ok(() => assert.equal(defaultNpsMode('한빛물류'), 'FIXED'));
ok(() => assert.equal(floor10(12_349.9), 12_340));

// 고정 국민연금 사업장: 기본급 250만 + 식대 20만 + 차량 20만 + 연장 30만
const s = defaultSettings('c1', '한빛물류');
const w = { ...emptyWorkerSetting(), fixed: { base: 2_500_000, meal: 200_000, car: 200_000 }, npsFixed: 123_450, incomeTax: 45_678 };
const amounts = monthAmounts(s, w, { overtime: 300_000 });
ok(() => assert.deepEqual(amounts, { base: 2_500_000, meal: 200_000, car: 200_000, overtime: 300_000, holiday: 0, annualLeave: 0 }));
const c = calculatePayslip({ settings: s, worker: w, amounts });
ok(() => assert.equal(c.totalPay, 3_200_000));
ok(() => assert.equal(c.taxFreeTotal, 400_000));
ok(() => assert.equal(c.taxablePay, 2_800_000));
ok(() => assert.equal(c.nationalPension, 123_450));              // 고지액 그대로
ok(() => assert.equal(c.healthInsurance, floor10(2_800_000 * 0.03595)));   // 100,660
ok(() => assert.equal(c.healthInsurance, 100_660));
ok(() => assert.equal(c.longTermCare, floor10(2_800_000 * 0.004724)));     // 13,220
ok(() => assert.equal(c.employmentInsurance, 25_200));
ok(() => assert.equal(c.incomeTax, 45_670));                     // 10원 미만 절사
ok(() => assert.equal(c.localIncomeTax, 4_560));
ok(() => assert.equal(c.totalDeduction, 123_450 + 100_660 + c.longTermCare + 25_200 + 45_670 + 4_560));
ok(() => assert.equal(c.netPay, c.totalPay - c.totalDeduction));

// 이번 달만 고정항목을 바꾼 경우 입력값이 우선
ok(() => assert.equal(monthAmounts(s, w, { base: 1_000_000 }).base, 1_000_000));

// 식대가 한도를 넘으면 넘는 부분만 과세
const meal = calculatePayslip({ settings: s, worker: w, amounts: { base: 0, meal: 250_000 } });
ok(() => assert.equal(meal.taxablePay, 50_000));

// 요율 국민연금: 기준소득월액 천원 미만 절사 + 상·하한
const r = defaultSettings('c2', '참예우 전주');
const rc = calculatePayslip({ settings: r, worker: emptyWorkerSetting(), amounts: { base: 2_345_678 } });
ok(() => assert.equal(rc.nationalPension, floor10(2_345_000 * 0.0475)));
const low = calculatePayslip({ settings: r, worker: emptyWorkerSetting(), amounts: { base: 300_000 } });
ok(() => assert.equal(low.nationalPension, floor10(400_000 * 0.0475)));
const high = calculatePayslip({ settings: r, worker: emptyWorkerSetting(), amounts: { base: 9_000_000 } });
ok(() => assert.equal(high.nationalPension, floor10(6_370_000 * 0.0475)));

// 개별 미가입·사업장 미공제
const noEi = calculatePayslip({ settings: s, worker: { ...w, noEmploymentInsurance: true, noNationalPension: true }, amounts });
ok(() => assert.equal(noEi.employmentInsurance, 0));
ok(() => assert.equal(noEi.nationalPension, 0));
const noIns = calculatePayslip({ settings: { ...s, noInsurance: true }, worker: w, amounts });
ok(() => assert.equal(noIns.healthInsurance + noIns.nationalPension + noIns.employmentInsurance + noIns.longTermCare, 0));
ok(() => assert.equal(noIns.incomeTax, 45_670));                 // 세금은 그대로

// 급여 0원이면 보험료 없음
const zero = calculatePayslip({ settings: s, worker: w, amounts: {} });
ok(() => assert.equal(zero.totalDeduction, 45_670 + 4_560));

// 저장 항목 변환과 되살리기
const { payItems, deductionItems } = toPayrollItems(c, s);
ok(() => assert.equal(payItems.length, 4));                      // 0원 항목 제외
ok(() => assert.equal(payItems.find((p) => p.name === '식대').isTaxable, false));
ok(() => assert.equal(payItems.find((p) => p.name === '기본급').isTaxable, true));
ok(() => assert.equal(payItems.reduce((a, p) => a + p.amount, 0), c.totalPay));
ok(() => assert.equal(deductionItems.reduce((a, d) => a + d.amount, 0), c.totalDeduction));
const back = amountsFromRecord(s, { payItems, deductionItems });
ok(() => assert.deepEqual(back.amounts, amounts));
ok(() => assert.equal(back.incomeTax, 45_670));

// 설정 정리: 음수·빈 이름·없는 항목 제거, 요율 범위 확인
const dirty = sanitizeSettings({
  ...s,
  items: [...s.items, { id: 'x', name: '  ', kind: 'FIXED', taxFreeLimit: -5 }],
  workers: { a: { fixed: { base: -100, ghost: 5 }, npsFixed: -1, incomeTax: 12.6 } },
  rates: { ...s.rates, health: 7 },
});
ok(() => assert.equal(dirty.items.length, 6));
ok(() => assert.deepEqual(dirty.workers.a.fixed, { base: 0 }));
ok(() => assert.equal(dirty.workers.a.npsFixed, 0));
ok(() => assert.equal(dirty.workers.a.incomeTax, 13));
ok(() => assert.equal(dirty.rates.health, 0.03595));

console.log(`PASS: ${n} payroll calculation assertions`);
