/**
 * 자문사별 급여 계산 규칙 (iPay 대체).
 *
 * - 지급항목: 사업장마다 고정항목(매달 같은 금액)과 변동항목(그달 입력)을 정의한다.
 *   항목마다 비과세 한도(예: 식대·차량유지비 월 20만원)를 둘 수 있다.
 * - 공제:
 *   · 국민연금: 사업장 설정에 따라 '고지액 고정'(직원별 금액) 또는 '요율 계산'
 *   · 건강보험·장기요양·고용보험: 과세 지급액 × 요율
 *   · 소득세: 직원별 입력 금액, 지방소득세: 소득세의 10%
 *   · 모든 보험료·세금은 10원 미만 절사
 *
 * 요율·상하한은 연도마다 바뀌므로 사업장 설정에서 바꿀 수 있게 기본값으로만 둔다.
 */

export type PayItemKind = 'FIXED' | 'VARIABLE';
export type NpsMode = 'FIXED' | 'RATE';

export interface PayItemDef {
  id: string;
  name: string;
  kind: PayItemKind;
  /** 월 비과세 한도(원). 0 이면 전액 과세. */
  taxFreeLimit: number;
}

export interface InsuranceRates {
  /** 국민연금 근로자 부담률 */
  nps: number;
  /** 국민연금 기준소득월액 하한·상한 */
  npsMinBase: number;
  npsMaxBase: number;
  /** 건강보험 근로자 부담률 */
  health: number;
  /** 장기요양보험 근로자 부담률 (보수월액 기준) */
  longTermCare: number;
  /** 고용보험 근로자 부담률 */
  employment: number;
}

/** 2026년 기준 근로자 부담분. 공단 고시가 바뀌면 사업장 설정에서 고친다. */
export const DEFAULT_RATES_2026: InsuranceRates = {
  nps: 0.0475,
  npsMinBase: 400_000,
  npsMaxBase: 6_370_000,
  health: 0.03595,
  longTermCare: 0.004724,
  employment: 0.009,
};

export interface WorkerPaySetting {
  /** 고정항목 금액 (itemId → 원) */
  fixed: Record<string, number>;
  /** 국민연금 고지액 (npsMode === 'FIXED' 일 때 사용) */
  npsFixed: number;
  /** 매달 기본으로 넣을 소득세 (간이세액표 금액을 옮겨 적는다) */
  incomeTax: number;
  /** 고용보험 미가입(예: 65세 이후 신규 취득) 등 */
  noEmploymentInsurance?: boolean;
  /** 국민연금 미가입(예: 60세 이상) */
  noNationalPension?: boolean;
  /** 건강·장기요양 미가입 */
  noHealthInsurance?: boolean;
}

export interface CompanyPaySettings {
  companyId: string;
  companyName: string;
  npsMode: NpsMode;
  items: PayItemDef[];
  workers: Record<string, WorkerPaySetting>;
  rates: InsuranceRates;
  /** 4대보험을 공제하지 않는 사업장 */
  noInsurance?: boolean;
  updatedAt?: string;
  updatedById?: string;
}

export const DEDUCTION_NAMES = {
  nps: '국민연금',
  health: '건강보험',
  ltc: '장기요양보험',
  ei: '고용보험',
  incomeTax: '소득세',
  localTax: '지방소득세',
} as const;

const NPS_RATE_COMPANY_KEYWORDS = ['참예우', '축협유통'];

/** 국민연금을 요율로 계산하는 사업장(참예우 전주·김제·전주판매, 축협유통)의 기본값 */
export function defaultNpsMode(companyName: string): NpsMode {
  const name = companyName.replace(/\s/g, '');
  return NPS_RATE_COMPANY_KEYWORDS.some((k) => name.includes(k)) ? 'RATE' : 'FIXED';
}

export function defaultItems(): PayItemDef[] {
  return [
    { id: 'base', name: '기본급', kind: 'FIXED', taxFreeLimit: 0 },
    { id: 'meal', name: '식대', kind: 'FIXED', taxFreeLimit: 200_000 },
    { id: 'car', name: '차량유지비', kind: 'FIXED', taxFreeLimit: 200_000 },
    { id: 'overtime', name: '연장근로수당', kind: 'VARIABLE', taxFreeLimit: 0 },
    { id: 'holiday', name: '휴일근로수당', kind: 'VARIABLE', taxFreeLimit: 0 },
    { id: 'annualLeave', name: '미사용연차수당', kind: 'VARIABLE', taxFreeLimit: 0 },
  ];
}

export function defaultSettings(companyId: string, companyName: string): CompanyPaySettings {
  return {
    companyId,
    companyName,
    npsMode: defaultNpsMode(companyName),
    items: defaultItems(),
    workers: {},
    rates: { ...DEFAULT_RATES_2026 },
  };
}

export function emptyWorkerSetting(): WorkerPaySetting {
  return { fixed: {}, npsFixed: 0, incomeTax: 0 };
}

/**
 * 10원 미만 절사. 요율 곱셈의 부동소수점 오차(예: 2,800,000 × 0.009 = 25,199.999…)로
 * 10원이 덜 깎이지 않도록 소수 셋째 자리에서 먼저 반올림한다.
 */
export const floor10 = (v: number) => Math.max(0, Math.floor(Math.round(v * 1000) / 10_000) * 10);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

export interface PayLine {
  itemId: string;
  name: string;
  amount: number;
  taxFree: number;
}

export interface PayslipCalc {
  lines: PayLine[];
  totalPay: number;
  taxFreeTotal: number;
  /** 4대보험·소득세 기준이 되는 과세 지급액 */
  taxablePay: number;
  nationalPension: number;
  healthInsurance: number;
  longTermCare: number;
  employmentInsurance: number;
  incomeTax: number;
  localIncomeTax: number;
  totalDeduction: number;
  netPay: number;
}

export interface CalcInput {
  settings: CompanyPaySettings;
  worker: WorkerPaySetting;
  /** 그달 금액 (itemId → 원). 고정항목도 이번 달만 바꿀 수 있게 여기 값이 우선한다. */
  amounts: Record<string, number>;
  /** 이번 달 소득세 (없으면 직원 설정값) */
  incomeTax?: number;
}

/** 이번 달 금액 표: 입력값이 있으면 그 값, 없으면 고정항목은 직원 설정, 변동항목은 0 */
export function monthAmounts(settings: CompanyPaySettings, worker: WorkerPaySetting, entered: Record<string, number | undefined> = {}) {
  const out: Record<string, number> = {};
  for (const item of settings.items) {
    const v = entered[item.id];
    out[item.id] = v !== undefined ? num(v) : item.kind === 'FIXED' ? num(worker.fixed[item.id]) : 0;
  }
  return out;
}

export function calculatePayslip({ settings, worker, amounts, incomeTax }: CalcInput): PayslipCalc {
  const lines: PayLine[] = settings.items.map((item) => {
    const amount = num(amounts[item.id]);
    return { itemId: item.id, name: item.name, amount, taxFree: Math.min(amount, num(item.taxFreeLimit)) };
  });
  const totalPay = lines.reduce((s, l) => s + l.amount, 0);
  const taxFreeTotal = lines.reduce((s, l) => s + l.taxFree, 0);
  const taxablePay = totalPay - taxFreeTotal;
  const r = settings.rates;
  const insured = !settings.noInsurance && taxablePay > 0;

  let nationalPension = 0;
  if (insured && !worker.noNationalPension) {
    if (settings.npsMode === 'FIXED') {
      nationalPension = num(worker.npsFixed);
    } else {
      // 기준소득월액: 천원 미만 절사 후 상·하한 적용
      const base = Math.min(Math.max(Math.floor(taxablePay / 1000) * 1000, r.npsMinBase), r.npsMaxBase);
      nationalPension = floor10(base * r.nps);
    }
  }
  const healthInsurance = insured && !worker.noHealthInsurance ? floor10(taxablePay * r.health) : 0;
  const longTermCare = insured && !worker.noHealthInsurance ? floor10(taxablePay * r.longTermCare) : 0;
  const employmentInsurance = insured && !worker.noEmploymentInsurance ? floor10(taxablePay * r.employment) : 0;
  const tax = floor10(num(incomeTax ?? worker.incomeTax));
  const localIncomeTax = floor10(tax * 0.1);

  const totalDeduction = nationalPension + healthInsurance + longTermCare + employmentInsurance + tax + localIncomeTax;
  return {
    lines,
    totalPay,
    taxFreeTotal,
    taxablePay,
    nationalPension,
    healthInsurance,
    longTermCare,
    employmentInsurance,
    incomeTax: tax,
    localIncomeTax,
    totalDeduction,
    netPay: totalPay - totalDeduction,
  };
}

/** payrollService.savePayroll 에 넘길 지급·공제 항목 (0원 항목은 뺀다) */
export function toPayrollItems(calc: PayslipCalc, settings: CompanyPaySettings) {
  const taxFreeById = new Map(settings.items.map((i) => [i.id, i.taxFreeLimit > 0]));
  const payItems = calc.lines
    .filter((l) => l.amount > 0)
    .map((l) => ({ id: l.itemId, name: l.name, amount: l.amount, isTaxable: !(taxFreeById.get(l.itemId) && l.taxFree >= l.amount) }));
  const deductions: [string, string, number][] = [
    ['nps', DEDUCTION_NAMES.nps, calc.nationalPension],
    ['health', DEDUCTION_NAMES.health, calc.healthInsurance],
    ['ltc', DEDUCTION_NAMES.ltc, calc.longTermCare],
    ['ei', DEDUCTION_NAMES.ei, calc.employmentInsurance],
    ['incomeTax', DEDUCTION_NAMES.incomeTax, calc.incomeTax],
    ['localTax', DEDUCTION_NAMES.localTax, calc.localIncomeTax],
  ];
  const deductionItems = deductions.filter(([, , a]) => a > 0).map(([id, name, amount]) => ({ id, name, amount }));
  return { payItems, deductionItems };
}

/** 저장된 급여 기록에서 이번 달 입력값을 되살린다 (항목 이름으로 연결). */
export function amountsFromRecord(
  settings: CompanyPaySettings,
  record: { payItems?: { name: string; amount: number }[]; deductionItems?: { name: string; amount: number }[] }
) {
  const amounts: Record<string, number> = {};
  for (const item of settings.items) {
    const found = record.payItems?.find((p) => p.name === item.name);
    amounts[item.id] = found ? num(found.amount) : 0;
  }
  const incomeTax = record.deductionItems?.find((d) => d.name === DEDUCTION_NAMES.incomeTax)?.amount;
  return { amounts, incomeTax: incomeTax === undefined ? undefined : num(incomeTax) };
}

/** 저장 전 설정값 검증·정리 (Firestore 에 이상한 값이 들어가지 않게) */
export function sanitizeSettings(s: CompanyPaySettings): CompanyPaySettings {
  const items = s.items
    .filter((i) => i && typeof i.name === 'string' && i.name.trim())
    .map((i) => ({
      id: String(i.id),
      name: i.name.trim().slice(0, 30),
      kind: i.kind === 'VARIABLE' ? 'VARIABLE' : 'FIXED',
      taxFreeLimit: num(i.taxFreeLimit),
    })) as PayItemDef[];
  const ids = new Set(items.map((i) => i.id));
  const workers: Record<string, WorkerPaySetting> = {};
  for (const [wid, w] of Object.entries(s.workers || {})) {
    workers[wid] = {
      fixed: Object.fromEntries(Object.entries(w.fixed || {}).filter(([k]) => ids.has(k)).map(([k, v]) => [k, num(v)])),
      npsFixed: num(w.npsFixed),
      incomeTax: num(w.incomeTax),
      ...(w.noEmploymentInsurance ? { noEmploymentInsurance: true } : {}),
      ...(w.noNationalPension ? { noNationalPension: true } : {}),
      ...(w.noHealthInsurance ? { noHealthInsurance: true } : {}),
    };
  }
  const rate = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1 ? v : d);
  const won = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : d);
  const r = s.rates || DEFAULT_RATES_2026;
  return {
    companyId: s.companyId,
    companyName: s.companyName,
    npsMode: s.npsMode === 'RATE' ? 'RATE' : 'FIXED',
    items,
    workers,
    rates: {
      nps: rate(r.nps, DEFAULT_RATES_2026.nps),
      npsMinBase: won(r.npsMinBase, DEFAULT_RATES_2026.npsMinBase),
      npsMaxBase: won(r.npsMaxBase, DEFAULT_RATES_2026.npsMaxBase),
      health: rate(r.health, DEFAULT_RATES_2026.health),
      longTermCare: rate(r.longTermCare, DEFAULT_RATES_2026.longTermCare),
      employment: rate(r.employment, DEFAULT_RATES_2026.employment),
    },
    ...(s.noInsurance ? { noInsurance: true } : {}),
  };
}
