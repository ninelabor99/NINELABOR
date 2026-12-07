import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  PauseCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { Company, PayrollRecord, Worker } from '../../../types';
import { firmService } from '../../../services/firmService';
import { payrollService } from '../../../services/payrollService';
import {
  EVENT_LABELS,
  INSURANCE_LABELS,
  InsuranceEvent,
  InsuranceKind,
  LedgerRow,
  daysUntil,
  detectInsuranceEvents,
  previousYearMonth,
  sumLedger,
  toCsv,
  toLedgerRow,
} from '../../../services/virtualOffice/insuranceRules';
import {
  FILING_STATUS_LABELS,
  FilingStatus,
  OfficeState,
  handoffKey,
  virtualOfficeStore,
} from '../../../services/virtualOffice/virtualOfficeStore';

// three.js 는 무거우므로 가상 사무실을 열 때만 불러온다.
const Office3D = lazy(() => import('./Office3D'));
const PayrollWorkbench = lazy(() => import('./PayrollWorkbench'));

const EDI_SITE_URL = 'https://www.4insure.or.kr';

const STAFF = {
  payroll: { name: '한결', title: '급여대장 담당', color: 'bg-blue-600' },
  insurance: { name: '이음', title: '4대보험 신고 담당', color: 'bg-emerald-600' },
} as const;

type DeskKey = keyof typeof STAFF;

interface CompanyFile {
  company: Company;
  workers: Worker[];
  payrolls: PayrollRecord[];
  previousPayrolls: PayrollRecord[];
  rows: LedgerRow[];
  events: InsuranceEvent[];
  error?: string;
}

const PAYROLL_STATUS_LABELS: Record<string, string> = { DRAFT: '작성중', CONFIRMED: '확정', PAID: '지급완료' };
const won = (v: number) => v.toLocaleString('ko-KR');
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};

function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/[\\/:*?"<>|]/g, '_');
  a.click();
  URL.revokeObjectURL(url);
}

const EVENT_BADGE: Record<InsuranceEvent['type'], string> = {
  ACQUISITION: 'bg-blue-50 text-blue-700 border-blue-200',
  LOSS: 'bg-rose-50 text-rose-700 border-rose-200',
  CHANGE_WAGE: 'bg-amber-50 text-amber-700 border-amber-200',
  CHANGE_LEAVE: 'bg-violet-50 text-violet-700 border-violet-200',
};

const STATUS_BADGE: Record<FilingStatus, string> = {
  WAITING: 'bg-slate-100 text-slate-700 border-slate-200',
  PREPARED: 'bg-blue-50 text-blue-700 border-blue-200',
  FILED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ON_HOLD: 'bg-amber-50 text-amber-700 border-amber-200',
};

const DDay: React.FC<{ deadline: string; done?: boolean }> = ({ deadline, done }) => {
  if (done) return <span className="text-[11px] text-slate-400">기한 {deadline}</span>;
  const d = daysUntil(deadline, todayStr());
  const cls = d < 0 ? 'text-rose-600' : d <= 3 ? 'text-amber-600' : 'text-slate-500';
  const label = d < 0 ? `기한 ${-d}일 경과` : d === 0 ? 'D-Day' : `D-${d}`;
  return (
    <span className={`text-[11px] font-semibold ${cls}`}>
      {label} <span className="font-normal text-slate-400">({deadline})</span>
    </span>
  );
};

// ---------------------------------------------------------------------------

export interface OfficeDataSource {
  getWorkersByCompany: (companyId: string) => Promise<Worker[]>;
  getPayrollsByCompany: (companyId: string, yearMonth: string) => Promise<PayrollRecord[]>;
}

const liveDataSource: OfficeDataSource = {
  getWorkersByCompany: (id) => firmService.getWorkersByCompany(id),
  getPayrollsByCompany: (id, ym) => payrollService.getPayrollsByCompany(id, ym),
};

interface VirtualOfficeViewProps {
  companies: Company[];
  /** 기본값은 Firestore. 둘러보기 모드에서는 예시 데이터를 넘긴다. */
  dataSource?: OfficeDataSource;
  /** 진행상태 저장 공간 이름 (예시 모드는 'demo') */
  storageNamespace?: string;
}

export const VirtualOfficeView: React.FC<VirtualOfficeViewProps> = ({
  companies,
  dataSource = liveDataSource,
  storageNamespace,
}) => {
  const [yearMonth, setYearMonth] = useState(() => todayStr().slice(0, 7));
  const [files, setFiles] = useState<CompanyFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [office, setOffice] = useState<OfficeState>(() => {
    virtualOfficeStore.setNamespace(storageNamespace);
    return virtualOfficeStore.load();
  });
  const [desk, setDesk] = useState<DeskKey>('payroll');
  const [handoffCount, setHandoffCount] = useState(0);
  const [no3d, setNo3d] = useState(false);

  const activeCompanies = useMemo(
    () => companies.filter((c) => c.status !== 'suspended').sort((a, b) => a.companyName.localeCompare(b.companyName, 'ko')),
    [companies]
  );

  const load = useCallback(async () => {
    setLoading(true);
    const prevYm = previousYearMonth(yearMonth);
    const result = await Promise.all(
      activeCompanies.map(async (company): Promise<CompanyFile> => {
        try {
          const [workers, payrolls, previousPayrolls] = await Promise.all([
            dataSource.getWorkersByCompany(company.id),
            dataSource.getPayrollsByCompany(company.id, yearMonth),
            dataSource.getPayrollsByCompany(company.id, prevYm),
          ]);
          const rows = payrolls
            .map(toLedgerRow)
            .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'ko'));
          const events = detectInsuranceEvents({
            companyId: company.id,
            companyName: company.companyName,
            yearMonth,
            workers,
            payrolls,
            previousPayrolls,
          });
          return { company, workers, payrolls, previousPayrolls, rows, events };
        } catch (err) {
          console.error('가상 사무실: 자문사 자료 로딩 실패', company.id, err);
          return {
            company, workers: [], payrolls: [], previousPayrolls: [], rows: [], events: [],
            error: '자료를 불러오지 못했습니다.',
          };
        }
      })
    );
    setFiles(result);
    setOffice(virtualOfficeStore.load());
    setLoading(false);
  }, [activeCompanies, yearMonth, dataSource]);

  useEffect(() => {
    load();
  }, [load]);

  const allEvents = useMemo(() => files.flatMap((f) => f.events), [files]);
  const handedOffIds = useMemo(() => {
    const ids = new Set<string>();
    for (const f of files) {
      for (const id of office.handoffs[handoffKey(f.company.id, yearMonth)]?.eventIds || []) ids.add(id);
    }
    return ids;
  }, [files, office, yearMonth]);
  const queue = useMemo(() => allEvents.filter((e) => handedOffIds.has(e.id)), [allEvents, handedOffIds]);

  const pendingHandoff = allEvents.filter((e) => !handedOffIds.has(e.id)).length;
  const openFilings = queue.filter((e) => virtualOfficeStore.getFiling(office, e.id).status !== 'FILED').length;
  const ledgersReady = files.filter((f) => f.rows.length > 0).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-slate-200 pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">통합노무실</span>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5 mt-1">
            <Building2 className="h-6 w-6 text-slate-700" />
            노무법인 나인 가상 사무실
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            급여 담당이 자문사별 급여대장을 정리하고 4대보험 변동을 찾아 넘기면, 신고 담당이 사이트 신고까지 처리합니다.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setYearMonth((ym) => shiftMonth(ym, -1))}
            aria-label="이전 달"
            className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <input
            type="month"
            value={yearMonth}
            onChange={(e) => e.target.value && setYearMonth(e.target.value)}
            aria-label="귀속월"
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold"
          />
          <button
            onClick={() => setYearMonth((ym) => shiftMonth(ym, 1))}
            aria-label="다음 달"
            className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> 새로고침
          </button>
        </div>
      </div>

      {/* Office floor: 3D 사무실 (WebGL 불가 시 2D 카드) */}
      {(() => {
        const overlays = {
          payroll: {
            ...STAFF.payroll,
            bubble: loading
              ? '자문사 파일을 펼치는 중이에요…'
              : pendingHandoff > 0
                ? `변동 ${pendingHandoff}건을 찾았어요. 확인 후 이음 님께 넘길게요.`
                : `${yearMonth} 급여대장 ${ledgersReady}곳 정리 완료!`,
            stats: [
              { label: '자문사 파일', value: files.length },
              { label: '급여대장 작성', value: ledgersReady },
              { label: '전달 대기 변동', value: pendingHandoff },
            ],
          },
          insurance: {
            ...STAFF.insurance,
            bubble: loading
              ? '인수인계 서류를 확인하는 중이에요…'
              : openFilings > 0
                ? `신고할 건이 ${openFilings}건 있어요. 기한 빠른 순서로 처리할게요.`
                : queue.length > 0
                  ? '넘겨받은 신고는 모두 끝냈어요.'
                  : '아직 넘겨받은 신고가 없어요.',
            stats: [
              { label: '접수된 신고', value: queue.length },
              { label: '처리 중', value: openFilings },
              { label: '신고 완료', value: queue.length - openFilings },
            ],
          },
        };
        const cards = (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(['payroll', 'insurance'] as DeskKey[]).map((k) => (
              <StaffDesk
                key={k}
                desk={k}
                active={desk === k}
                onClick={() => setDesk(k)}
                bubble={overlays[k].bubble}
                stats={overlays[k].stats}
              />
            ))}
          </div>
        );
        if (no3d) return cards;
        return (
          <Suspense
            fallback={
              <div className="flex h-[360px] sm:h-[440px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-100 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" /> 사무실 문을 여는 중입니다…
              </div>
            }
          >
            <Office3D
              staff={overlays}
              active={desk}
              onSelect={setDesk}
              handoffCount={handoffCount}
              onUnsupported={() => setNo3d(true)}
            />
          </Suspense>
        );
      })()}

      {loading && files.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> 자문사 자료를 불러오는 중입니다…
        </div>
      ) : desk === 'payroll' ? (
        <PayrollDesk
          files={files}
          yearMonth={yearMonth}
          handedOffIds={handedOffIds}
          demo={storageNamespace === 'demo'}
          onReload={load}
          onLog={(m) => setOffice(virtualOfficeStore.log('PAYROLL', m))}
          onHandOff={(file, events) => {
            setHandoffCount((c) => c + 1);
            setOffice(
              virtualOfficeStore.handOff(
                file.company.id,
                yearMonth,
                events.map((e) => e.id),
                `${file.company.companyName} ${yearMonth} 4대보험 변동 ${events.length}건을 신고 담당에게 전달`
              )
            );
          }}
        />
      ) : (
        <InsuranceDesk queue={queue} office={office} onChange={setOffice} />
      )}

      <ActivityLog office={office} />
    </div>
  );
};

// ---------------------------------------------------------------------------

const StaffDesk: React.FC<{
  desk: DeskKey;
  active: boolean;
  onClick: () => void;
  bubble: string;
  stats: { label: string; value: number }[];
}> = ({ desk, active, onClick, bubble, stats }) => {
  const staff = STAFF[desk];
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`text-left rounded-2xl border p-5 transition ${
        active ? 'border-slate-900 bg-white shadow-md ring-1 ring-slate-900' : 'border-slate-200 bg-slate-50 hover:bg-white'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className={`h-12 w-12 shrink-0 rounded-full ${staff.color} text-white flex items-center justify-center`}>
          <UserRound className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-900">{staff.name}</span>
            <span className="text-[11px] text-slate-500">{staff.title}</span>
            <span className="ml-auto flex items-center gap-1 text-[10px] text-emerald-600">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> 근무 중
            </span>
          </div>
          <div className="mt-2 rounded-xl rounded-tl-none bg-slate-100 px-3 py-2 text-xs text-slate-700">{bubble}</div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-center">
            <div className="text-lg font-bold text-slate-900">{s.value}</div>
            <div className="text-[10px] text-slate-500">{s.label}</div>
          </div>
        ))}
      </div>
    </button>
  );
};

// ---------------------------------------------------------------------------
// 급여 담당 데스크: 자문사별 파일 → 급여대장 + 변동 감지 + 인수인계
// ---------------------------------------------------------------------------

const LEDGER_HEADERS = [
  '성명', '부서', '직위', '기본급', '기타지급', '지급총액', '국민연금', '건강보험', '장기요양',
  '고용보험', '소득세(지방세포함)', '기타공제', '공제총액', '실지급액', '상태',
];

const PayrollDesk: React.FC<{
  files: CompanyFile[];
  yearMonth: string;
  handedOffIds: Set<string>;
  onHandOff: (file: CompanyFile, events: InsuranceEvent[]) => void;
  demo?: boolean;
  onReload: () => void;
  onLog: (message: string) => void;
}> = ({ files, yearMonth, handedOffIds, onHandOff, demo, onReload, onLog }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<'make' | 'ledger'>('make');
  const selected = files.find((f) => f.company.id === selectedId) || files[0];

  if (files.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
        등록된 자문사가 없습니다. 기업관리에서 자문사를 먼저 등록하세요.
      </div>
    );
  }

  const totals = selected ? sumLedger(selected.rows) : null;
  const pending = selected ? selected.events.filter((e) => !handedOffIds.has(e.id)) : [];

  const exportLedger = () => {
    if (!selected || !totals) return;
    const body = selected.rows.map((r) => [
      r.employeeName, r.department, r.position, r.basePay, r.extraPay, r.totalPay, r.nationalPension,
      r.healthInsurance, r.longTermCare, r.employmentInsurance, r.incomeTaxes, r.otherDeduction,
      r.totalDeduction, r.netPay, PAYROLL_STATUS_LABELS[r.status] || r.status,
    ]);
    body.push([
      '합계', '', '', totals.basePay, totals.extraPay, totals.totalPay, totals.nationalPension,
      totals.healthInsurance, totals.longTermCare, totals.employmentInsurance, totals.incomeTaxes,
      totals.otherDeduction, totals.totalDeduction, totals.netPay, '',
    ]);
    downloadCsv(`급여대장_${selected.company.companyName}_${yearMonth}.csv`, toCsv(LEDGER_HEADERS, body));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
      {/* 자문사 파일 캐비닛 */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 h-fit">
        <div className="px-2 pb-2 text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <FolderOpen className="h-4 w-4 text-blue-600" /> 자문사별 파일 ({files.length})
        </div>
        <div className="space-y-1 max-h-[520px] overflow-y-auto">
          {files.map((f) => {
            const isSel = selected?.company.id === f.company.id;
            const waiting = f.events.filter((e) => !handedOffIds.has(e.id)).length;
            return (
              <button
                key={f.company.id}
                onClick={() => setSelectedId(f.company.id)}
                className={`w-full text-left rounded-lg px-2.5 py-2 text-xs transition ${
                  isSel ? 'bg-slate-900 text-white' : 'hover:bg-slate-100 text-slate-700'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <FileSpreadsheet className={`h-3.5 w-3.5 shrink-0 ${isSel ? 'text-blue-300' : 'text-slate-400'}`} />
                  <span className="truncate font-medium">{f.company.companyName}</span>
                  {waiting > 0 && (
                    <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">{waiting}</span>
                  )}
                </div>
                <div className={`mt-0.5 pl-5 text-[10px] ${isSel ? 'text-slate-300' : 'text-slate-400'}`}>
                  {f.error ? f.error : `급여 ${f.rows.length}명 · 재직 ${f.workers.filter((w) => w.status !== 'resigned').length}명`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 선택한 자문사의 급여대장 */}
      {selected && totals && (
        <div className="space-y-4 min-w-0">
          <div className="flex gap-1">
            {([
              ['make', '급여 만들기'],
              ['ledger', '저장된 급여대장'],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setView(k)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  view === k ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {view === 'make' ? (
            <Suspense fallback={<div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-10 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> 급여 계산기를 여는 중…</div>}>
            <PayrollWorkbench
              key={`${selected.company.id}-${yearMonth}`}
              company={selected.company}
              workers={selected.workers}
              // 예시 모드는 예시 급여 기록(확정 상태)과 무관하게 설정값에서 바로 계산해 본다
              payrolls={demo ? [] : selected.payrolls}
              yearMonth={yearMonth}
              demo={demo}
              onSaved={onReload}
              onLog={onLog}
            />
            </Suspense>
          ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {selected.company.companyName} · {yearMonth} 급여대장
                </h2>
                <p className="text-[11px] text-slate-500">
                  급여관리 메뉴에 저장된 급여 기록을 자문사 파일로 묶어 보여줍니다.
                </p>
              </div>
              <button
                onClick={exportLedger}
                disabled={selected.rows.length === 0}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" /> 급여대장 CSV
              </button>
            </div>
            {selected.rows.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                {yearMonth} 귀속 급여 기록이 없습니다. 급여관리 메뉴에서 급여를 먼저 입력하세요.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-[11px] whitespace-nowrap">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      {['성명', '부서/직위', '지급총액', '국민연금', '건강', '장기요양', '고용', '소득세', '공제총액', '실지급액', '상태'].map((h) => (
                        <th key={h} className="px-2 py-2 text-left font-semibold">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {selected.rows.map((r) => (
                      <tr key={r.employeeId} className="border-b border-slate-100">
                        <td className="px-2 py-1.5 font-medium text-slate-900">{r.employeeName}</td>
                        <td className="px-2 py-1.5 text-slate-500">{[r.department, r.position].filter(Boolean).join(' / ') || '-'}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.totalPay)}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.nationalPension)}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.healthInsurance)}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.longTermCare)}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.employmentInsurance)}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.incomeTaxes)}</td>
                        <td className="px-2 py-1.5 text-right">{won(r.totalDeduction)}</td>
                        <td className="px-2 py-1.5 text-right font-semibold">{won(r.netPay)}</td>
                        <td className="px-2 py-1.5 text-slate-500">{PAYROLL_STATUS_LABELS[r.status] || r.status}</td>
                      </tr>
                    ))}
                    <tr className="bg-slate-50 font-bold">
                      <td className="px-2 py-2" colSpan={2}>합계 ({selected.rows.length}명)</td>
                      <td className="px-2 py-2 text-right">{won(totals.totalPay)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.nationalPension)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.healthInsurance)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.longTermCare)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.employmentInsurance)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.incomeTaxes)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.totalDeduction)}</td>
                      <td className="px-2 py-2 text-right">{won(totals.netPay)}</td>
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>

          )}

          {/* 변동 감지 결과 */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ClipboardList className="h-4 w-4 text-amber-600" /> 4대보험 변동 감지 ({selected.events.length}건)
              </h3>
              <button
                onClick={() => onHandOff(selected, pending)}
                disabled={pending.length === 0}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" /> 신고 담당({STAFF.insurance.name})에게 {pending.length}건 전달
              </button>
            </div>
            {selected.events.length === 0 ? (
              <p className="text-xs text-slate-500">
                이번 달 입사·퇴사·휴직·보수 변동(±20% 이상)이 없습니다.
              </p>
            ) : (
              <ul className="space-y-2">
                {selected.events.map((e) => (
                  <li key={e.id} className="rounded-lg border border-slate-200 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${EVENT_BADGE[e.type]}`}>
                        {EVENT_LABELS[e.type]}
                      </span>
                      <span className="text-xs font-semibold text-slate-900">{e.workerName}</span>
                      <span className="text-[11px] text-slate-500">기준일 {e.effectiveDate}</span>
                      <span className="ml-auto">
                        {handedOffIds.has(e.id) ? (
                          <span className="text-[11px] text-emerald-600 flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5" /> 전달됨
                          </span>
                        ) : (
                          <DDay deadline={e.earliestDeadline} />
                        )}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">{e.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4대보험 신고 담당 데스크: 넘겨받은 변동 → 신고서 준비 → 사이트 신고 → 접수번호 기록
// ---------------------------------------------------------------------------

const InsuranceDesk: React.FC<{
  queue: InsuranceEvent[];
  office: OfficeState;
  onChange: (s: OfficeState) => void;
}> = ({ queue, office, onChange }) => {
  const [filter, setFilter] = useState<FilingStatus | 'OPEN' | 'ALL'>('OPEN');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [receiptDraft, setReceiptDraft] = useState('');
  const [memoDraft, setMemoDraft] = useState('');

  const statusOf = (e: InsuranceEvent) => virtualOfficeStore.getFiling(office, e.id).status;
  const visible = queue.filter((e) =>
    filter === 'ALL' ? true : filter === 'OPEN' ? statusOf(e) !== 'FILED' : statusOf(e) === filter
  );
  const selected = visible.find((e) => e.id === selectedId) || visible[0];
  const filing = selected ? virtualOfficeStore.getFiling(office, selected.id) : null;

  useEffect(() => {
    setReceiptDraft(filing?.receiptNo || '');
    setMemoDraft(filing?.memo || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const update = (patch: Parameters<typeof virtualOfficeStore.updateFiling>[1], msg?: string) => {
    if (!selected) return;
    onChange(virtualOfficeStore.updateFiling(selected.id, patch, msg));
  };
  const who = (e: InsuranceEvent) => `${e.companyName} ${e.workerName} ${EVENT_LABELS[e.type]}`;

  const exportQueue = () => {
    const headers = ['신고유형', '사업장', '성명', '주민번호(마스킹)', '부서', '직위', '기준일', '퇴사일', '보수월액', '직전 보수월액', '대상보험', '최초기한', '진행상태', '접수번호', '메모'];
    const rows = visible.map((e) => {
      const f = virtualOfficeStore.getFiling(office, e.id);
      return [
        EVENT_LABELS[e.type], e.companyName, e.workerName, e.maskedRrn, e.department, e.position,
        e.effectiveDate, e.resignedDate, e.monthlyWage, e.previousMonthlyWage,
        e.insurances.map((k) => INSURANCE_LABELS[k]).join('/'), e.earliestDeadline,
        FILING_STATUS_LABELS[f.status], f.receiptNo, f.memo,
      ];
    });
    downloadCsv(`4대보험_신고준비_${todayStr()}.csv`, toCsv(headers, rows));
  };

  if (queue.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
        급여 담당({STAFF.payroll.name})에게서 넘겨받은 신고 건이 없습니다.
        <br />
        급여 담당 데스크에서 변동 내역을 확인한 뒤 &lsquo;신고 담당에게 전달&rsquo;을 눌러주세요.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,380px)_1fr] gap-4">
      {/* 신고 대기열 */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 h-fit">
        <div className="flex items-center justify-between px-1 pb-2">
          <span className="text-xs font-bold text-slate-700">신고 대기열</span>
          <button onClick={exportQueue} className="flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900">
            <Download className="h-3.5 w-3.5" /> 신고준비 CSV
          </button>
        </div>
        <div className="flex flex-wrap gap-1 pb-2">
          {(['OPEN', 'WAITING', 'PREPARED', 'ON_HOLD', 'FILED', 'ALL'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={`rounded-full px-2.5 py-1 text-[10px] font-medium border ${
                filter === k ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {k === 'OPEN' ? '미완료' : k === 'ALL' ? '전체' : FILING_STATUS_LABELS[k]}
            </button>
          ))}
        </div>
        <div className="space-y-1 max-h-[520px] overflow-y-auto">
          {visible.length === 0 && <p className="px-2 py-6 text-center text-xs text-slate-400">해당 상태의 신고가 없습니다.</p>}
          {visible.map((e) => {
            const st = statusOf(e);
            const isSel = selected?.id === e.id;
            return (
              <button
                key={e.id}
                onClick={() => setSelectedId(e.id)}
                className={`w-full text-left rounded-lg border px-2.5 py-2 transition ${
                  isSel ? 'border-slate-900 bg-slate-50' : 'border-transparent hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${EVENT_BADGE[e.type]}`}>
                    {EVENT_LABELS[e.type]}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 truncate">{e.workerName}</span>
                  <span className={`ml-auto rounded-full border px-1.5 py-0.5 text-[10px] ${STATUS_BADGE[st]}`}>
                    {FILING_STATUS_LABELS[st]}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 truncate">{e.companyName}</span>
                  <DDay deadline={e.earliestDeadline} done={st === 'FILED'} />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 신고서 작성 패널 */}
      {selected && filing && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${EVENT_BADGE[selected.type]}`}>
                {EVENT_LABELS[selected.type]} 신고
              </span>
              <h2 className="mt-1.5 text-base font-bold text-slate-900">
                {selected.workerName} <span className="text-xs font-normal text-slate-500">· {selected.companyName}</span>
              </h2>
            </div>
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${STATUS_BADGE[filing.status]}`}>
              {FILING_STATUS_LABELS[filing.status]}
            </span>
          </div>

          {/* 신고서 기재사항 */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {[
              ['주민등록번호', selected.maskedRrn || '미등록 (근로자관리에서 확인)'],
              ['부서 / 직위', [selected.department, selected.position].filter(Boolean).join(' / ') || '-'],
              [selected.type === 'ACQUISITION' ? '자격취득일' : selected.type === 'LOSS' ? '자격상실일' : '변경일', selected.effectiveDate],
              ...(selected.resignedDate ? [['퇴사일', selected.resignedDate]] : []),
              ['보수월액(추정)', selected.monthlyWage !== undefined ? `${won(selected.monthlyWage)}원` : '-'],
              ...(selected.previousMonthlyWage !== undefined ? [['직전 보수월액', `${won(selected.previousMonthlyWage)}원`]] : []),
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-slate-50 px-3 py-2">
                <dt className="text-[10px] text-slate-500">{k}</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">{selected.reason}</p>

          {/* 보험별 체크리스트 */}
          <div>
            <h3 className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> 보험별 신고 체크
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {selected.insurances.map((k: InsuranceKind) => (
                <label key={k} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={!!filing.checked[k]}
                    onChange={(ev) =>
                      update(
                        { checked: { ...filing.checked, [k]: ev.target.checked } },
                        ev.target.checked ? `${who(selected)} — ${INSURANCE_LABELS[k]} 신고 체크` : undefined
                      )
                    }
                    className="h-4 w-4 accent-emerald-600"
                  />
                  <span className="text-xs font-medium text-slate-800">{INSURANCE_LABELS[k]}</span>
                  <span className="ml-auto">
                    <DDay deadline={selected.deadlines[k]!} done={!!filing.checked[k]} />
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* 처리 */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap gap-2">
              <a
                href={EDI_SITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" /> 4대사회보험 정보연계센터 열기
              </a>
              <button
                onClick={() => update({ status: 'PREPARED' }, `${who(selected)} 신고서 작성 완료`)}
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <ClipboardList className="h-3.5 w-3.5" /> 신고서 작성완료
              </button>
              <button
                onClick={() =>
                  update(
                    { status: filing.status === 'ON_HOLD' ? 'WAITING' : 'ON_HOLD' },
                    `${who(selected)} ${filing.status === 'ON_HOLD' ? '보류 해제' : '보류'}`
                  )
                }
                className="flex items-center gap-1.5 rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-700 hover:bg-amber-50"
              >
                <PauseCircle className="h-3.5 w-3.5" /> {filing.status === 'ON_HOLD' ? '보류 해제' : '보류'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
              <input
                value={receiptDraft}
                onChange={(e) => setReceiptDraft(e.target.value)}
                placeholder="사이트 접수번호 (신고 후 입력)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <button
                onClick={() =>
                  update(
                    {
                      status: 'FILED',
                      receiptNo: receiptDraft.trim(),
                      memo: memoDraft.trim(),
                      checked: Object.fromEntries(selected.insurances.map((k) => [k, true])),
                    },
                    `${who(selected)} 사이트 신고 완료${receiptDraft.trim() ? ` (접수번호 ${receiptDraft.trim()})` : ''}`
                  )
                }
                disabled={!receiptDraft.trim()}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> 신고완료 처리
              </button>
            </div>
            <textarea
              value={memoDraft}
              onChange={(e) => setMemoDraft(e.target.value)}
              onBlur={() => memoDraft !== (filing.memo || '') && update({ memo: memoDraft })}
              rows={2}
              placeholder="메모 (상실사유 코드, 고객사 확인사항 등)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <p className="text-[10px] text-slate-400">
              실제 신고는 공동인증서 로그인이 필요해 담당자가 사이트에서 직접 제출합니다. 신고 기한은 일반 사업장 기준이며 최종 확인은 담당 노무사가 합니다.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------

const ActivityLog: React.FC<{ office: OfficeState }> = ({ office }) => {
  if (office.log.length === 0) return null;
  const actorName = (a: string) => (a === 'PAYROLL' ? STAFF.payroll.name : a === 'INSURANCE' ? STAFF.insurance.name : '관리자');
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="text-xs font-bold text-slate-700 mb-2">사무실 업무일지</h3>
      <ul className="space-y-1 max-h-48 overflow-y-auto">
        {office.log.slice(0, 50).map((l, i) => (
          <li key={`${l.at}-${i}`} className="flex gap-2 text-[11px]">
            <span className="text-slate-400 shrink-0">{new Date(l.at).toLocaleString('ko-KR')}</span>
            <span className="font-semibold text-slate-700 shrink-0">{actorName(l.actor)}</span>
            <span className="text-slate-600">{l.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
