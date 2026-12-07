/**
 * 가상 사무실 업무 진행상태 저장소.
 *
 * 급여대장·근로자 원본은 기존 Firestore(payrolls, workers)를 읽기만 하고,
 * 가상 직원 간 인수인계·신고 진행상태만 이 브라우저(localStorage)에 보관한다.
 * 기존 보안 규칙(firestore.rules)을 건드리지 않기 위한 1단계 구현이며,
 * 여러 관리자가 같은 진행상태를 공유하려면 Firestore 컬렉션으로 옮겨야 한다.
 */
export type FilingStatus = 'WAITING' | 'PREPARED' | 'FILED' | 'ON_HOLD';

export const FILING_STATUS_LABELS: Record<FilingStatus, string> = {
  WAITING: '신고 대기',
  PREPARED: '신고서 작성완료',
  FILED: '사이트 신고완료',
  ON_HOLD: '보류',
};

export interface FilingState {
  status: FilingStatus;
  /** 보험별 개별 체크 (국민연금/건강/고용/산재) */
  checked: Record<string, boolean>;
  receiptNo?: string;
  memo?: string;
  updatedAt: string;
}

export interface Handoff {
  companyId: string;
  yearMonth: string;
  eventIds: string[];
  handedOffAt: string;
}

export interface ActivityLogItem {
  at: string;
  actor: 'PAYROLL' | 'INSURANCE' | 'ADMIN';
  message: string;
}

interface OfficeState {
  filings: Record<string, FilingState>;
  handoffs: Record<string, Handoff>;
  log: ActivityLogItem[];
}

const BASE_KEY = 'nine.virtualOffice.v1';
/** 예시(데모) 모드는 별도 공간에 저장해 실제 업무일지와 섞이지 않게 한다. */
let KEY = BASE_KEY;
const MAX_LOG = 200;

const empty = (): OfficeState => ({ filings: {}, handoffs: {}, log: [] });

function read(): OfficeState {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return empty();
    const parsed = JSON.parse(raw);
    return { ...empty(), ...parsed };
  } catch {
    return empty();
  }
}

function write(state: OfficeState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (err) {
    console.error('가상 사무실 상태 저장 실패', err);
  }
}

export const handoffKey = (companyId: string, yearMonth: string) => `${companyId}__${yearMonth}`;

export const virtualOfficeStore = {
  setNamespace(ns?: string) {
    KEY = ns ? `${BASE_KEY}.${ns}` : BASE_KEY;
  },

  load: read,

  getFiling(state: OfficeState, eventId: string): FilingState {
    return state.filings[eventId] || { status: 'WAITING', checked: {}, updatedAt: '' };
  },

  updateFiling(eventId: string, patch: Partial<FilingState>, logMessage?: string): OfficeState {
    const state = read();
    const prev = state.filings[eventId] || { status: 'WAITING' as FilingStatus, checked: {}, updatedAt: '' };
    state.filings[eventId] = { ...prev, ...patch, updatedAt: new Date().toISOString() };
    if (logMessage) pushLog(state, 'INSURANCE', logMessage);
    write(state);
    return state;
  },

  handOff(companyId: string, yearMonth: string, eventIds: string[], logMessage: string): OfficeState {
    const state = read();
    const key = handoffKey(companyId, yearMonth);
    const existing = state.handoffs[key]?.eventIds || [];
    state.handoffs[key] = {
      companyId,
      yearMonth,
      eventIds: Array.from(new Set([...existing, ...eventIds])),
      handedOffAt: new Date().toISOString(),
    };
    pushLog(state, 'PAYROLL', logMessage);
    write(state);
    return state;
  },

  log(actor: ActivityLogItem['actor'], message: string): OfficeState {
    const state = read();
    pushLog(state, actor, message);
    write(state);
    return state;
  },
};

function pushLog(state: OfficeState, actor: ActivityLogItem['actor'], message: string) {
  state.log = [{ at: new Date().toISOString(), actor, message }, ...state.log].slice(0, MAX_LOG);
}

export type { OfficeState };
