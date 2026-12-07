/**
 * 가상 사무실 둘러보기(로그인 없이)용 예시 데이터.
 * 실제 자문사·근로자 정보가 아니며, Firestore 에 접근하지 않는다.
 */
import type { Company, PayrollRecord, Worker } from '../../../types';
import type { OfficeDataSource } from './VirtualOfficeView';

const ym = (offset: number) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const THIS = ym(0);
const PREV = ym(-1);

export const DEMO_COMPANIES: Company[] = [
  { id: 'demo-c1', companyName: '(예시) 나인테크', businessNumber: '000-00-00001', status: 'active', createdAt: '', updatedAt: '' },
  { id: 'demo-c2', companyName: '(예시) 한빛물류', businessNumber: '000-00-00002', status: 'active', createdAt: '', updatedAt: '' },
  { id: 'demo-c3', companyName: '(예시) 새봄카페', businessNumber: '000-00-00003', status: 'active', createdAt: '', updatedAt: '' },
];

const w = (id: string, companyId: string, name: string, extra: Partial<Worker> = {}): Worker => ({
  id, companyId, name, status: 'active', joinDate: '2023-03-02', department: '영업팀', position: '사원',
  maskedRrn: '900101-1******', createdAt: '', updatedAt: '', ...extra,
});

/** [이번 달 지급액, 지난 달 지급액] */
const DATA: Record<string, { workers: Worker[]; pay: Record<string, [number, number]> }> = {
  'demo-c1': {
    workers: [
      w('d1', 'demo-c1', '김민수'),
      w('d2', 'demo-c1', '박지영', { joinDate: `${THIS}-01`, position: '대리' }),
      w('d3', 'demo-c1', '최현우', { status: 'resigned', resignedDate: `${THIS}-03` }),
      w('d4', 'demo-c1', '정수연'),
    ],
    pay: { d1: [3_200_000, 3_150_000], d2: [3_500_000, 0], d3: [600_000, 3_000_000], d4: [4_500_000, 3_300_000] },
  },
  'demo-c2': {
    workers: [w('d5', 'demo-c2', '이도윤'), w('d6', 'demo-c2', '한서아', { status: 'on_leave' })],
    pay: { d5: [2_900_000, 2_900_000], d6: [0, 2_700_000] },
  },
  'demo-c3': { workers: [w('d7', 'demo-c3', '오지훈')], pay: { d7: [0, 0] } },
};

function record(companyId: string, worker: Worker, amount: number, month: string): PayrollRecord {
  const np = Math.round(amount * 0.0475);
  const hi = Math.round(amount * 0.03595);
  const lt = Math.round(hi * 0.1314);
  const ei = Math.round(amount * 0.009);
  const it = Math.round(amount * 0.03);
  const lit = Math.round(it * 0.1);
  const totalDeduction = np + hi + lt + ei + it + lit;
  return {
    id: `${worker.id}-${month}`, companyId, employeeId: worker.id, employeeName: worker.name,
    department: worker.department, position: worker.position, belongingYearMonth: month,
    baseSalary: amount, nationalPension: np, healthInsurance: hi, longTermCare: lt, employmentInsurance: ei,
    incomeTax: it, localIncomeTax: lit,
    payItems: [{ id: 'base', name: '기본급', amount }], deductionItems: [],
    totalPay: amount, totalDeduction, netPay: amount - totalDeduction, status: 'CONFIRMED',
    createdById: 'demo', updatedById: 'demo', createdAt: '', updatedAt: '',
  };
}

export const demoDataSource: OfficeDataSource = {
  async getWorkersByCompany(companyId) {
    return DATA[companyId]?.workers ?? [];
  },
  async getPayrollsByCompany(companyId, month) {
    const entry = DATA[companyId];
    if (!entry || (month !== THIS && month !== PREV)) return [];
    const amountOf = (wk: Worker) => entry.pay[wk.id]?.[month === THIS ? 0 : 1] ?? 0;
    return entry.workers
      .filter((wk) => amountOf(wk) > 0)
      .map((wk) => record(companyId, wk, amountOf(wk), month));
  },
};
