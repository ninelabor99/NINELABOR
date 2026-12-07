import assert from 'node:assert/strict';
import {
  addDays, fifteenthOfNextMonth, previousYearMonth, computeDeadlines, detectInsuranceEvents,
  estimateMonthlyWage, toLedgerRow, sumLedger, toCsv, daysUntil,
} from '../src/services/virtualOffice/insuranceRules.ts';

let count = 0;
const ok = (fn) => { fn(); count++; };

// 날짜 유틸
ok(() => assert.equal(addDays('2026-12-31', 1), '2027-01-01'));
ok(() => assert.equal(addDays('2028-02-28', 1), '2028-02-29'));
ok(() => assert.equal(fifteenthOfNextMonth('2026-12-03'), '2027-01-15'));
ok(() => assert.equal(fifteenthOfNextMonth('2026-01-31'), '2026-02-15'));
ok(() => assert.equal(previousYearMonth('2026-01'), '2025-12'));
ok(() => assert.equal(daysUntil('2026-12-15', '2026-12-05'), 10));
ok(() => assert.equal(daysUntil('2026-12-01', '2026-12-05'), -4));

// 신고 기한: 상실 시 건강보험만 14일, 나머지는 다음달 15일
const d = computeDeadlines('LOSS', '2026-11-21', ['NPS', 'NHIS', 'EI', 'IACI']);
ok(() => assert.equal(d.NHIS, '2026-12-04'));
ok(() => assert.equal(d.NPS, '2026-12-15'));
ok(() => assert.equal(computeDeadlines('ACQUISITION', '2026-11-03', ['NHIS']).NHIS, '2026-12-15'));

const pay = (employeeId, totalPay, extra = {}) => ({
  id: `p-${employeeId}`, companyId: 'c1', employeeId, employeeName: employeeId, belongingYearMonth: '2026-11',
  payItems: [{ id: 'b', name: '기본급', amount: totalPay }], deductionItems: [], totalPay,
  totalDeduction: 0, netPay: totalPay, status: 'DRAFT', createdById: 'a', updatedById: 'a', createdAt: '', updatedAt: '', ...extra,
});
const worker = (id, extra = {}) => ({ id, companyId: 'c1', name: id, status: 'active', createdAt: '', updatedAt: '', ...extra });

// 비과세 항목은 보수월액에서 제외
ok(() => assert.equal(estimateMonthlyWage(pay('x', 0, {
  totalPay: 3_200_000,
  payItems: [{ id: '1', name: '기본급', amount: 3_000_000 }, { id: '2', name: '식대', amount: 200_000, isTaxable: false }],
})), 3_000_000));

const events = detectInsuranceEvents({
  companyId: 'c1', companyName: '나인상사', yearMonth: '2026-11',
  workers: [
    worker('new', { joinDate: '2026-11-03' }),
    worker('quit', { status: 'resigned', resignedDate: '2026-11-20' }),
    worker('raise', { joinDate: '2024-01-01' }),
    worker('flat', { joinDate: '2024-01-01' }),
    worker('leave', { status: 'on_leave', joinDate: '2023-05-01' }),
    worker('recent', { joinDate: '2026-10-15' }),
  ],
  payrolls: [pay('new', 2_800_000), pay('quit', 2_000_000), pay('raise', 4_000_000), pay('flat', 3_100_000), pay('recent', 3_000_000)],
  previousPayrolls: [pay('quit', 3_000_000), pay('raise', 3_000_000), pay('flat', 3_000_000), pay('leave', 2_500_000), pay('recent', 1_000_000)],
});
const byWorker = Object.fromEntries(events.map((e) => [`${e.workerId}:${e.type}`, e]));
ok(() => assert.equal(events.length, 4, JSON.stringify(events.map((e) => `${e.workerId}:${e.type}`))));
ok(() => assert.equal(byWorker['new:ACQUISITION'].effectiveDate, '2026-11-03'));
ok(() => assert.equal(byWorker['new:ACQUISITION'].monthlyWage, 2_800_000));
ok(() => assert.equal(byWorker['quit:LOSS'].effectiveDate, '2026-11-21'));
ok(() => assert.equal(byWorker['quit:LOSS'].earliestDeadline, '2026-12-04'));
ok(() => assert.ok(byWorker['raise:CHANGE_WAGE']));
ok(() => assert.equal(byWorker['raise:CHANGE_WAGE'].previousMonthlyWage, 3_000_000));
ok(() => assert.ok(byWorker['leave:CHANGE_LEAVE']));
ok(() => assert.ok(!byWorker['flat:CHANGE_WAGE'], '3.3% 변동은 대상 아님'));
ok(() => assert.ok(!byWorker['recent:CHANGE_WAGE'], '직전월 입사자의 첫 온전한 달은 변경 대상 아님'));
ok(() => assert.ok(!byWorker['quit:CHANGE_WAGE'], '퇴사자는 보수변경 대상 아님'));
ok(() => assert.equal(new Set(events.map((e) => e.id)).size, events.length));
ok(() => assert.deepEqual(events.map((e) => e.earliestDeadline), [...events.map((e) => e.earliestDeadline)].sort()));

// 급여대장 집계
const row = toLedgerRow(pay('a', 3_000_000, {
  baseSalary: 2_500_000, nationalPension: 135_000, healthInsurance: 107_850, longTermCare: 14_170,
  employmentInsurance: 27_000, incomeTax: 74_350, localIncomeTax: 7_430, totalDeduction: 400_000, netPay: 2_600_000,
}));
ok(() => assert.equal(row.extraPay, 500_000));
ok(() => assert.equal(row.incomeTaxes, 81_780));
ok(() => assert.equal(row.otherDeduction, 400_000 - 135_000 - 107_850 - 14_170 - 27_000 - 81_780));
ok(() => assert.equal(sumLedger([row, row]).netPay, 5_200_000));

// CSV: BOM, 따옴표, 수식 주입 방지
const csv = toCsv(['a', 'b'], [['=SUM(A1)', 'x,"y"'], [-5, undefined]]);
ok(() => assert.ok(csv.startsWith('﻿')));
ok(() => assert.ok(csv.includes(`'=SUM(A1)`)));
ok(() => assert.ok(csv.includes('"x,""y"""')));
ok(() => assert.ok(csv.endsWith('-5,')));

console.log(`PASS: ${count} virtual office rule assertions`);
