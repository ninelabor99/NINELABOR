/**
 * 가상 사무실 — 4대보험 변동(취득/상실/변경) 감지 및 급여대장 집계 규칙.
 *
 * Firestore·브라우저에 의존하지 않는 순수 함수만 둔다. 급여 담당(가상 직원)은
 * 이 규칙으로 자문사별 급여대장을 집계하고 변동을 찾아내며, 신고 담당(가상 직원)은
 * 여기서 계산한 신고 기한·신고 대상 보험을 기준으로 업무를 처리한다.
 *
 * 신고 기한은 실무상 일반 기준을 단순화한 것이다. 개별 사안(일용직, 단시간,
 * 60세 이상 국민연금 등)은 담당 노무사가 최종 확인해야 한다.
 */
import type { PayrollRecord, Worker } from '../../types';

export type InsuranceEventType = 'ACQUISITION' | 'LOSS' | 'CHANGE_WAGE' | 'CHANGE_LEAVE';

export type InsuranceKind = 'NPS' | 'NHIS' | 'EI' | 'IACI';

export const INSURANCE_LABELS: Record<InsuranceKind, string> = {
  NPS: '국민연금',
  NHIS: '건강보험',
  EI: '고용보험',
  IACI: '산재보험',
};

export const EVENT_LABELS: Record<InsuranceEventType, string> = {
  ACQUISITION: '자격 취득',
  LOSS: '자격 상실',
  CHANGE_WAGE: '보수월액 변경',
  CHANGE_LEAVE: '휴직 등 변경',
};

/** 보수 변동을 '변경 신고 검토 대상'으로 보는 기준(직전월 대비 변동률). */
export const WAGE_CHANGE_THRESHOLD = 0.2;

export interface InsuranceEvent {
  /** 회사·근로자·유형·기준일로 결정되는 고정 ID — 신고 진행상태 저장 키로 쓴다. */
  id: string;
  type: InsuranceEventType;
  companyId: string;
  companyName: string;
  workerId: string;
  workerName: string;
  department?: string;
  position?: string;
  maskedRrn?: string;
  /** 취득일 / 상실일(퇴사일 다음날) / 변경일 (YYYY-MM-DD) */
  effectiveDate: string;
  /** 퇴사일 (상실 건에만) */
  resignedDate?: string;
  /** 신고서에 기재할 보수월액(월 과세 보수 기준 추정치) */
  monthlyWage?: number;
  previousMonthlyWage?: number;
  insurances: InsuranceKind[];
  /** 보험별 신고 기한 (YYYY-MM-DD) */
  deadlines: Partial<Record<InsuranceKind, string>>;
  /** 가장 이른 신고 기한 */
  earliestDeadline: string;
  /** 급여 담당이 남긴 근거 설명 */
  reason: string;
  /** 감지된 급여대장 귀속월 */
  yearMonth: string;
}

// ---------------------------------------------------------------------------
// 날짜 유틸 (UTC 기준 문자열 연산 — 시간대 영향 없음)
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(value?: string): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 기준일이 속한 달의 다음달 15일 */
export function fifteenthOfNextMonth(date: string): string {
  const [y, m] = date.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-15`;
}

export function previousYearMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function inYearMonth(date: string | undefined, yearMonth: string): boolean {
  return isValidDate(date) && date.slice(0, 7) === yearMonth;
}

/** 오늘(YYYY-MM-DD)부터 기한까지 남은 일수. 지났으면 음수. */
export function daysUntil(deadline: string, today: string): number {
  const a = Date.parse(`${today}T00:00:00Z`);
  const b = Date.parse(`${deadline}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

// ---------------------------------------------------------------------------
// 신고 기한
// ---------------------------------------------------------------------------

/**
 * 일반 사업장 기준 신고 기한.
 * - 취득: 4대보험 모두 취득일이 속한 달의 다음달 15일
 * - 상실: 건강보험은 상실일로부터 14일 이내, 나머지는 상실일이 속한 달의 다음달 15일
 * - 변경(보수·휴직): 변경일이 속한 달의 다음달 15일
 */
export function computeDeadlines(
  type: InsuranceEventType,
  effectiveDate: string,
  insurances: InsuranceKind[]
): Partial<Record<InsuranceKind, string>> {
  const result: Partial<Record<InsuranceKind, string>> = {};
  for (const kind of insurances) {
    if (type === 'LOSS' && kind === 'NHIS') {
      result[kind] = addDays(effectiveDate, 13); // 상실일 포함 14일째
    } else {
      result[kind] = fifteenthOfNextMonth(effectiveDate);
    }
  }
  return result;
}

function earliest(deadlines: Partial<Record<InsuranceKind, string>>): string {
  return Object.values(deadlines).filter(Boolean).sort()[0] as string;
}

// ---------------------------------------------------------------------------
// 급여대장 집계
// ---------------------------------------------------------------------------

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * 보수월액 추정치 — 지급총액에서 비과세 항목(isTaxable === false)을 뺀 금액.
 * (payrollService 는 totalPay 를 payItems 합계로 저장한다.)
 */
export function estimateMonthlyWage(record: PayrollRecord): number {
  const nonTaxable = (record.payItems || [])
    .filter((item) => item.isTaxable === false)
    .reduce((sum, item) => sum + n(item.amount), 0);
  return Math.max(0, n(record.totalPay) - nonTaxable);
}

export interface LedgerRow {
  employeeId: string;
  employeeName: string;
  department?: string;
  position?: string;
  basePay: number;
  extraPay: number;
  totalPay: number;
  nationalPension: number;
  healthInsurance: number;
  longTermCare: number;
  employmentInsurance: number;
  incomeTaxes: number;
  otherDeduction: number;
  totalDeduction: number;
  netPay: number;
  status: PayrollRecord['status'];
}

export function toLedgerRow(record: PayrollRecord): LedgerRow {
  const basePay = n(record.baseSalary);
  const totalPay = n(record.totalPay);
  const nationalPension = n(record.nationalPension);
  const healthInsurance = n(record.healthInsurance);
  const longTermCare = n(record.longTermCare);
  const employmentInsurance = n(record.employmentInsurance);
  const incomeTaxes = n(record.incomeTax) + n(record.localIncomeTax);
  const totalDeduction = n(record.totalDeduction);
  const otherDeduction = Math.max(
    0,
    totalDeduction - nationalPension - healthInsurance - longTermCare - employmentInsurance - incomeTaxes
  );
  return {
    employeeId: record.employeeId,
    employeeName: record.employeeName,
    department: record.department,
    position: record.position,
    basePay,
    extraPay: Math.max(0, totalPay - basePay),
    totalPay,
    nationalPension,
    healthInsurance,
    longTermCare,
    employmentInsurance,
    incomeTaxes,
    otherDeduction,
    totalDeduction,
    netPay: n(record.netPay),
    status: record.status,
  };
}

export type LedgerTotals = Omit<LedgerRow, 'employeeId' | 'employeeName' | 'department' | 'position' | 'status'>;

export function sumLedger(rows: LedgerRow[]): LedgerTotals {
  const keys: (keyof LedgerTotals)[] = [
    'basePay', 'extraPay', 'totalPay', 'nationalPension', 'healthInsurance', 'longTermCare',
    'employmentInsurance', 'incomeTaxes', 'otherDeduction', 'totalDeduction', 'netPay',
  ];
  const totals = Object.fromEntries(keys.map((k) => [k, 0])) as LedgerTotals;
  for (const row of rows) for (const k of keys) totals[k] += row[k];
  return totals;
}

// ---------------------------------------------------------------------------
// 변동 감지
// ---------------------------------------------------------------------------

export interface DetectInput {
  companyId: string;
  companyName: string;
  yearMonth: string;
  workers: Worker[];
  payrolls: PayrollRecord[];
  previousPayrolls: PayrollRecord[];
}

const ALL_INSURANCES: InsuranceKind[] = ['NPS', 'NHIS', 'EI', 'IACI'];

function makeEvent(
  base: Omit<InsuranceEvent, 'id' | 'deadlines' | 'earliestDeadline'>
): InsuranceEvent {
  const deadlines = computeDeadlines(base.type, base.effectiveDate, base.insurances);
  return {
    ...base,
    id: `${base.companyId}__${base.workerId}__${base.type}__${base.effectiveDate}`,
    deadlines,
    earliestDeadline: earliest(deadlines),
  };
}

/**
 * 한 자문사의 한 달 급여대장에서 4대보험 변동을 찾아낸다.
 * - 입사일이 해당 월 → 취득
 * - 퇴사일이 해당 월 → 상실 (상실일 = 퇴사일 다음날)
 * - 휴직 상태이고 해당 월 급여가 없거나 0 → 휴직 등 변경
 * - 재직자의 보수월액이 직전월 대비 ±20% 이상 변동 → 보수월액 변경 검토
 */
export function detectInsuranceEvents(input: DetectInput): InsuranceEvent[] {
  const { companyId, companyName, yearMonth, workers, payrolls, previousPayrolls } = input;
  const events: InsuranceEvent[] = [];
  const payByWorker = new Map(payrolls.map((p) => [p.employeeId, p]));
  const prevByWorker = new Map(previousPayrolls.map((p) => [p.employeeId, p]));

  for (const worker of workers) {
    const current = payByWorker.get(worker.id);
    const previous = prevByWorker.get(worker.id);
    const wage = current ? estimateMonthlyWage(current) : undefined;
    const common = {
      companyId,
      companyName,
      workerId: worker.id,
      workerName: worker.name,
      department: worker.department,
      position: worker.position,
      maskedRrn: worker.maskedRrn,
      yearMonth,
    };

    if (inYearMonth(worker.joinDate, yearMonth)) {
      events.push(
        makeEvent({
          ...common,
          type: 'ACQUISITION',
          effectiveDate: worker.joinDate!,
          monthlyWage: wage,
          insurances: ALL_INSURANCES,
          reason: `입사일 ${worker.joinDate} — 신규 입사자로 4대보험 자격취득 신고가 필요합니다.`,
        })
      );
    }

    if (inYearMonth(worker.resignedDate, yearMonth)) {
      const lossDate = addDays(worker.resignedDate!, 1);
      events.push(
        makeEvent({
          ...common,
          type: 'LOSS',
          effectiveDate: lossDate,
          resignedDate: worker.resignedDate,
          monthlyWage: wage ?? (previous ? estimateMonthlyWage(previous) : undefined),
          insurances: ALL_INSURANCES,
          reason: `퇴사일 ${worker.resignedDate} — 상실일은 다음날(${lossDate})이며, 건강보험은 14일 이내 신고 대상입니다.`,
        })
      );
      continue; // 퇴사자는 보수 변경 검토 대상에서 제외
    }

    if (worker.status === 'on_leave' && (!current || n(current.totalPay) === 0) && previous) {
      events.push(
        makeEvent({
          ...common,
          type: 'CHANGE_LEAVE',
          effectiveDate: `${yearMonth}-01`,
          previousMonthlyWage: estimateMonthlyWage(previous),
          monthlyWage: 0,
          insurances: ['NPS', 'NHIS', 'EI'],
          reason: '휴직 상태이며 이번 달 급여가 지급되지 않았습니다 — 납부예외·휴직자 신고 여부를 확인하세요.',
        })
      );
      continue;
    }

    if (
      current &&
      previous &&
      worker.status === 'active' &&
      !inYearMonth(worker.joinDate, yearMonth) &&
      !inYearMonth(worker.joinDate, previousYearMonth(yearMonth))
    ) {
      const before = estimateMonthlyWage(previous);
      const after = wage ?? 0;
      if (before > 0 && after > 0) {
        const ratio = (after - before) / before;
        if (Math.abs(ratio) >= WAGE_CHANGE_THRESHOLD) {
          events.push(
            makeEvent({
              ...common,
              type: 'CHANGE_WAGE',
              effectiveDate: `${yearMonth}-01`,
              monthlyWage: after,
              previousMonthlyWage: before,
              insurances: ['NPS', 'NHIS'],
              reason: `보수월액이 직전월 대비 ${(ratio * 100).toFixed(1)}% 변동했습니다 — 보수월액 변경신고 여부를 검토하세요.`,
            })
          );
        }
      }
    }
  }

  return events.sort((a, b) => a.earliestDeadline.localeCompare(b.earliestDeadline));
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export function toCsv(headers: string[], rows: (string | number | undefined)[][]): string {
  const esc = (v: string | number | undefined) => {
    const s = v === undefined || v === null ? '' : String(v);
    // 수식 주입 방지 (=, +, -, @ 로 시작하는 문자열)
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return '﻿' + [headers, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}
