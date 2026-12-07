/**
 * 급여 만들기 (iPay 대체) — 자문사 한 곳의 한 달 급여를 만든다.
 *
 * [이번 달 급여] 고정항목은 사업장 설정에서 자동으로 채워지고, 변동항목(연장근로·미사용연차 등)과
 *               소득세만 입력하면 4대보험·지방소득세·실지급액이 계산된다. 저장하면 급여관리의
 *               임시저장(DRAFT) 급여가 되고, 엑셀 급여대장을 내려받을 수 있다.
 * [사업장 설정] 지급항목(고정/변동·비과세 한도), 국민연금 방식(고지액/요율), 직원별 고정금액·
 *               국민연금 고지액·기본 소득세, 보험 요율.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calculator, Download, Loader2, Lock, Plus, Save, Settings2, Trash2 } from 'lucide-react';
import { Company, PayrollRecord, Worker } from '../../../types';
import { auth } from '../../../lib/firebase';
import { payrollService } from '../../../services/payrollService';
import {
  CompanyPaySettings,
  PayItemDef,
  WorkerPaySetting,
  amountsFromRecord,
  calculatePayslip,
  emptyWorkerSetting,
  monthAmounts,
  toPayrollItems,
} from '../../../services/virtualOffice/payrollCalc';
import { SettingsSource, payrollSettingsService } from '../../../services/virtualOffice/payrollSettingsService';
import { demoPaySettings } from './demoData';

interface Props {
  company: Company;
  workers: Worker[];
  payrolls: PayrollRecord[];
  yearMonth: string;
  demo?: boolean;
  onSaved: () => void;
  onLog?: (message: string) => void;
}

interface MonthEntry {
  amounts: Record<string, number | undefined>;
  incomeTax?: number;
}

const won = (v: number) => v.toLocaleString('ko-KR');
const parseWon = (s: string) => {
  const d = s.replace(/[^\d]/g, '');
  return d ? Math.min(Number(d), 999_999_999) : 0;
};

const NumInput: React.FC<{
  value: number | undefined;
  placeholder?: number;
  onChange: (v: number | undefined) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel: string;
}> = ({ value, placeholder, onChange, disabled, className = '', ariaLabel }) => (
  <input
    inputMode="numeric"
    aria-label={ariaLabel}
    disabled={disabled}
    value={value === undefined ? '' : won(value)}
    placeholder={placeholder !== undefined ? won(placeholder) : '0'}
    onChange={(e) => onChange(e.target.value.trim() === '' ? undefined : parseWon(e.target.value))}
    className={`w-24 rounded border border-slate-200 px-1.5 py-1 text-right text-[11px] tabular-nums placeholder:text-slate-400 disabled:bg-slate-50 disabled:text-slate-400 ${className}`}
  />
);

function monthEnd(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** 그달 급여 대상: 월말 이전 입사, 퇴사했다면 그달 1일 이후 퇴사 */
function payableWorkers(workers: Worker[], ym: string) {
  const start = `${ym}-01`;
  const end = monthEnd(ym);
  return workers
    .filter((w) => !w.joinDate || w.joinDate <= end)
    .filter((w) => w.status !== 'resigned' || (w.resignedDate && w.resignedDate >= start))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

export const PayrollWorkbench: React.FC<Props> = ({ company, workers, payrolls, yearMonth, demo, onSaved, onLog }) => {
  const [tab, setTab] = useState<'month' | 'settings'>('month');
  const [settings, setSettings] = useState<CompanyPaySettings | null>(null);
  const [settingsExist, setSettingsExist] = useState(false);
  const [source, setSource] = useState<SettingsSource>('cloud');
  const [entries, setEntries] = useState<Record<string, MonthEntry>>({});
  const [paymentDate, setPaymentDate] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const people = useMemo(() => payableWorkers(workers, yearMonth), [workers, yearMonth]);
  const recordByWorker = useMemo(() => new Map(payrolls.map((p) => [p.employeeId, p])), [payrolls]);

  // 설정 불러오기
  useEffect(() => {
    let cancelled = false;
    setSettings(null);
    setMessage(null);
    payrollSettingsService
      .load(company.id, company.companyName, { demo, seed: demo ? demoPaySettings(company.id) : undefined })
      .then((r) => {
        if (cancelled) return;
        setSettings(r.settings);
        setSource(r.source);
        setSettingsExist(r.exists);
        if (!r.exists) setTab('settings');
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setMessage({ kind: 'error', text: '사업장 설정을 불러오지 못했습니다.' });
      });
    return () => {
      cancelled = true;
    };
  }, [company.id, company.companyName, demo]);

  // 이번 달 입력값: 저장된 급여가 있으면 그 값으로 시작
  useEffect(() => {
    if (!settings) return;
    const next: Record<string, MonthEntry> = {};
    for (const w of people) {
      const rec = recordByWorker.get(w.id);
      if (rec) {
        const r = amountsFromRecord(settings, rec);
        next[w.id] = { amounts: r.amounts, incomeTax: r.incomeTax };
      } else {
        next[w.id] = { amounts: {} };
      }
    }
    setEntries(next);
    const paid = payrolls.find((p) => p.paymentDate)?.paymentDate;
    setPaymentDate(paid || '');
    // settings 의 항목 구성이 바뀔 때도 다시 맞춘다
  }, [settings?.items, people, recordByWorker, payrolls]); // eslint-disable-line react-hooks/exhaustive-deps

  const workerSetting = (id: string): WorkerPaySetting => settings?.workers[id] || emptyWorkerSetting();

  const rows = useMemo(() => {
    if (!settings) return [];
    return people.map((w) => {
      const ws = settings.workers[w.id] || emptyWorkerSetting();
      const entry = entries[w.id] || { amounts: {} };
      const amounts = monthAmounts(settings, ws, entry.amounts);
      const calc = calculatePayslip({ settings, worker: ws, amounts, incomeTax: entry.incomeTax });
      const rec = recordByWorker.get(w.id);
      const locked = !!rec && rec.status !== 'DRAFT';
      return { worker: w, ws, entry, amounts, calc, rec, locked };
    });
  }, [settings, people, entries, recordByWorker]);

  const totals = useMemo(() => {
    const t = { totalPay: 0, nps: 0, health: 0, ltc: 0, ei: 0, tax: 0, local: 0, ded: 0, net: 0 };
    for (const r of rows) {
      t.totalPay += r.calc.totalPay;
      t.nps += r.calc.nationalPension;
      t.health += r.calc.healthInsurance;
      t.ltc += r.calc.longTermCare;
      t.ei += r.calc.employmentInsurance;
      t.tax += r.calc.incomeTax;
      t.local += r.calc.localIncomeTax;
      t.ded += r.calc.totalDeduction;
      t.net += r.calc.netPay;
    }
    return t;
  }, [rows]);

  if (!settings) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-10 text-xs text-slate-500">
        {message ? message.text : (<><Loader2 className="h-4 w-4 animate-spin" /> 사업장 급여 설정을 불러오는 중…</>)}
      </div>
    );
  }

  const setEntry = (wid: string, patch: Partial<MonthEntry>) =>
    setEntries((prev) => ({ ...prev, [wid]: { ...(prev[wid] || { amounts: {} }), ...patch } }));
  const setAmount = (wid: string, itemId: string, v: number | undefined) =>
    setEntries((prev) => {
      const cur = prev[wid] || { amounts: {} };
      return { ...prev, [wid]: { ...cur, amounts: { ...cur.amounts, [itemId]: v } } };
    });

  const updateSettings = (patch: Partial<CompanyPaySettings>) => setSettings((s) => (s ? { ...s, ...patch } : s));
  const updateWorkerSetting = (wid: string, patch: Partial<WorkerPaySetting>) =>
    setSettings((s) => (s ? { ...s, workers: { ...s.workers, [wid]: { ...(s.workers[wid] || emptyWorkerSetting()), ...patch } } } : s));
  const updateItem = (id: string, patch: Partial<PayItemDef>) =>
    updateSettings({ items: settings.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });

  const saveSettings = async () => {
    setBusy('settings');
    setMessage(null);
    try {
      const where = await payrollSettingsService.save(settings, { demo });
      setSource(where);
      setSettingsExist(true);
      onLog?.(`${company.companyName} 사업장 급여 설정 저장`);
      setMessage({
        kind: 'ok',
        text: where === 'cloud' ? '사업장 설정을 저장했습니다.' : '사업장 설정을 이 브라우저에 저장했습니다.',
      });
    } catch (err) {
      console.error(err);
      setMessage({ kind: 'error', text: '사업장 설정 저장에 실패했습니다.' });
    } finally {
      setBusy(null);
    }
  };

  const savePayrolls = async () => {
    if (demo) {
      setMessage({ kind: 'error', text: '예시 데이터는 저장되지 않습니다. 엑셀 내려받기는 해볼 수 있습니다.' });
      return;
    }
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setMessage({ kind: 'error', text: '저장하려면 관리자 로그인이 필요합니다.' });
      return;
    }
    setBusy('payroll');
    setMessage(null);
    let saved = 0;
    const failed: string[] = [];
    const targets = rows.filter((r) => !r.locked && r.calc.totalPay > 0);
    for (const r of targets) {
      const { payItems, deductionItems } = toPayrollItems(r.calc, settings);
      try {
        await payrollService.savePayroll({
          companyId: company.id,
          companyName: company.companyName,
          employeeId: r.worker.id,
          employeeName: r.worker.name,
          department: r.worker.department,
          position: r.worker.position,
          belongingYearMonth: yearMonth,
          payItems,
          deductionItems,
          totalPay: 0,
          totalDeduction: 0,
          netPay: 0,
          status: 'DRAFT',
          ...(paymentDate ? { paymentDate } : {}),
          createdById: r.rec?.createdById || uid,
          updatedById: uid,
        });
        saved++;
      } catch (err) {
        console.error('급여 저장 실패', r.worker.name, err);
        failed.push(r.worker.name);
      }
    }
    setBusy(null);
    const lockedCount = rows.filter((r) => r.locked).length;
    onLog?.(`${company.companyName} ${yearMonth} 급여 ${saved}명 계산·저장`);
    setMessage(
      failed.length
        ? { kind: 'error', text: `${saved}명 저장, ${failed.length}명 실패 (${failed.join(', ')}).` }
        : { kind: 'ok', text: `${saved}명 급여를 임시저장했습니다.${lockedCount ? ` 확정·지급된 ${lockedCount}명은 그대로 두었습니다.` : ''} 확정은 급여관리 메뉴에서 합니다.` }
    );
    onSaved();
  };

  const downloadExcel = async () => {
    setBusy('excel');
    try {
      const { downloadLedgerExcel } = await import('../../../services/virtualOffice/ledgerExcel');
      await downloadLedgerExcel({
        firmName: '노무법인 나인',
        companyName: company.companyName,
        yearMonth,
        paymentDate: paymentDate || undefined,
        settings,
        rows: rows
          .filter((r) => r.calc.totalPay > 0)
          .map((r) => ({ name: r.worker.name, department: r.worker.department, position: r.worker.position, calc: r.calc })),
      });
      onLog?.(`${company.companyName} ${yearMonth} 급여대장 엑셀 작성`);
    } catch (err) {
      console.error(err);
      setMessage({ kind: 'error', text: '엑셀 파일을 만들지 못했습니다.' });
    } finally {
      setBusy(null);
    }
  };

  const fixedItems = settings.items.filter((i) => i.kind === 'FIXED');
  const pct = (v: number) => Math.round(v * 1_000_000) / 10_000;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-slate-900 mr-2">{company.companyName} · 급여 만들기</h2>
        {(['month', 'settings'] as const).map((k) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-medium ${
              tab === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {k === 'month' ? <Calculator className="h-3.5 w-3.5" /> : <Settings2 className="h-3.5 w-3.5" />}
            {k === 'month' ? `${yearMonth} 급여` : '사업장 설정'}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-slate-400">
          국민연금 {settings.npsMode === 'FIXED' ? '고지액 고정' : '요율 계산'}
          {settings.noInsurance ? ' · 4대보험 미공제' : ''}
        </span>
      </div>

      {source === 'local' && !demo && (
        <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          사업장 설정이 이 브라우저에만 저장되고 있습니다. 새 보안 규칙(firestore.rules)을 배포하면 모든 PC에서 같은 설정을 씁니다.
        </p>
      )}
      {!settingsExist && (
        <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-800">
          처음 쓰는 사업장입니다. 지급항목과 직원별 고정금액·국민연금 고지액을 입력하고 <b>설정 저장</b>을 눌러주세요.
        </p>
      )}
      {message && (
        <p className={`rounded-lg border px-3 py-2 text-[11px] ${message.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
          {message.text}
        </p>
      )}

      {tab === 'month' ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
              지급일
              <input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className="rounded border border-slate-200 px-2 py-1 text-[11px]" />
            </label>
            <span className="text-[10px] text-slate-400">회색 숫자는 사업장 설정의 고정금액입니다. 이번 달만 다르면 칸에 직접 입력하세요.</span>
            <div className="ml-auto flex gap-2">
              <button
                onClick={downloadExcel}
                disabled={!!busy || rows.every((r) => r.calc.totalPay === 0)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40"
              >
                {busy === 'excel' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} 급여대장 엑셀
              </button>
              <button
                onClick={savePayrolls}
                disabled={!!busy || rows.every((r) => r.locked || r.calc.totalPay === 0)}
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                {busy === 'payroll' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} 계산 결과 저장
              </button>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              {yearMonth} 급여 대상 근로자가 없습니다. 근로자관리에서 직원을 등록하세요.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full whitespace-nowrap text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="sticky left-0 z-10 bg-white px-2 py-2 text-left font-semibold">성명</th>
                    {settings.items.map((i) => (
                      <th key={i.id} className={`px-1 py-2 text-right font-semibold ${i.kind === 'VARIABLE' ? 'text-blue-700' : ''}`}>
                        {i.name}
                        {i.kind === 'VARIABLE' && <span className="ml-0.5 text-[9px] font-normal">(변동)</span>}
                      </th>
                    ))}
                    <th className="px-2 py-2 text-right font-semibold text-slate-900">지급합계</th>
                    <th className="px-2 py-2 text-right font-semibold">국민연금</th>
                    <th className="px-2 py-2 text-right font-semibold">건강</th>
                    <th className="px-2 py-2 text-right font-semibold">요양</th>
                    <th className="px-2 py-2 text-right font-semibold">고용</th>
                    <th className="px-1 py-2 text-right font-semibold text-blue-700">소득세</th>
                    <th className="px-2 py-2 text-right font-semibold">지방세</th>
                    <th className="px-2 py-2 text-right font-semibold">공제합계</th>
                    <th className="px-2 py-2 text-right font-semibold text-slate-900">실지급액</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.worker.id} className="border-b border-slate-100">
                      <td className="sticky left-0 z-10 bg-white px-2 py-1.5">
                        <div className="flex items-center gap-1 font-medium text-slate-900">
                          {r.locked && <Lock className="h-3 w-3 text-slate-400" aria-label="확정됨" />}
                          {r.worker.name}
                        </div>
                        <div className="text-[10px] text-slate-400">{[r.worker.department, r.worker.position].filter(Boolean).join(' / ')}</div>
                      </td>
                      {settings.items.map((i) => (
                        <td key={i.id} className="px-1 py-1.5 text-right">
                          <NumInput
                            ariaLabel={`${r.worker.name} ${i.name}`}
                            disabled={r.locked}
                            value={r.entry.amounts[i.id]}
                            placeholder={i.kind === 'FIXED' ? r.ws.fixed[i.id] || 0 : undefined}
                            onChange={(v) => setAmount(r.worker.id, i.id, v)}
                            className={i.kind === 'VARIABLE' ? 'border-blue-200' : ''}
                          />
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{won(r.calc.totalPay)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{won(r.calc.nationalPension)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{won(r.calc.healthInsurance)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{won(r.calc.longTermCare)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{won(r.calc.employmentInsurance)}</td>
                      <td className="px-1 py-1.5 text-right">
                        <NumInput
                          ariaLabel={`${r.worker.name} 소득세`}
                          disabled={r.locked}
                          value={r.entry.incomeTax}
                          placeholder={r.ws.incomeTax}
                          onChange={(v) => setEntry(r.worker.id, { incomeTax: v })}
                          className="w-20 border-blue-200"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{won(r.calc.localIncomeTax)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{won(r.calc.totalDeduction)}</td>
                      <td className="px-2 py-1.5 text-right font-bold tabular-nums">{won(r.calc.netPay)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="sticky left-0 z-10 bg-slate-50 px-2 py-2">합계 ({rows.length}명)</td>
                    {settings.items.map((i) => (
                      <td key={i.id} className="px-2 py-2 text-right tabular-nums">
                        {won(rows.reduce((s, r) => s + (r.calc.lines.find((l) => l.itemId === i.id)?.amount || 0), 0))}
                      </td>
                    ))}
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.totalPay)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.nps)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.health)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.ltc)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.ei)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.tax)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.local)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.ded)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{won(totals.net)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[10px] text-slate-400">
            건강·요양·고용보험은 과세대상(지급합계 − 비과세) × 요율, 10원 미만 절사. 소득세는 간이세액표 금액을 입력하면 지방소득세 10%가 붙습니다.
            확정·지급된 급여(자물쇠)는 바뀌지 않습니다.
          </p>
        </>
      ) : (
        <div className="space-y-5">
          {/* 공제 방식 */}
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 p-3">
              <h3 className="mb-2 text-xs font-bold text-slate-700">국민연금 공제 방식</h3>
              {(['FIXED', 'RATE'] as const).map((m) => (
                <label key={m} className="flex items-center gap-2 py-0.5 text-[11px] text-slate-700">
                  <input type="radio" checked={settings.npsMode === m} onChange={() => updateSettings({ npsMode: m })} />
                  {m === 'FIXED' ? '고지내역대로 고정 (직원별 고지액 입력)' : '요율대로 계산 (참예우·축협유통 기본값)'}
                </label>
              ))}
              <label className="mt-2 flex items-center gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-700">
                <input type="checkbox" checked={!!settings.noInsurance} onChange={(e) => updateSettings({ noInsurance: e.target.checked })} />
                이 사업장은 4대보험을 공제하지 않음
              </label>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <h3 className="mb-2 text-xs font-bold text-slate-700">근로자 부담 요율 (%)</h3>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                {([
                  ['nps', '국민연금'],
                  ['health', '건강보험'],
                  ['longTermCare', '장기요양(보수 대비)'],
                  ['employment', '고용보험'],
                ] as const).map(([k, label]) => (
                  <label key={k} className="flex items-center justify-between gap-2 text-slate-600">
                    {label}
                    <input
                      type="number"
                      step="0.0001"
                      min="0"
                      max="20"
                      value={pct(settings.rates[k])}
                      onChange={(e) => updateSettings({ rates: { ...settings.rates, [k]: Number(e.target.value) / 100 } })}
                      className="w-20 rounded border border-slate-200 px-1.5 py-0.5 text-right"
                    />
                  </label>
                ))}
              </div>
              <p className="mt-2 text-[10px] text-slate-400">기본값은 2026년 기준입니다. 공단 고시가 바뀌면 여기서 고치세요.</p>
            </div>
          </section>

          {/* 지급항목 */}
          <section className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-700">지급항목</h3>
              <button
                onClick={() =>
                  updateSettings({
                    items: [...settings.items, { id: `item_${Date.now().toString(36)}`, name: '새 항목', kind: 'VARIABLE', taxFreeLimit: 0 }],
                  })
                }
                className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" /> 항목 추가
              </button>
            </div>
            <div className="space-y-1.5">
              {settings.items.map((i, idx) => (
                <div key={i.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="w-5 text-slate-400">{idx + 1}</span>
                  <input
                    aria-label="항목명"
                    value={i.name}
                    onChange={(e) => updateItem(i.id, { name: e.target.value })}
                    className="w-32 rounded border border-slate-200 px-2 py-1"
                  />
                  <select
                    aria-label="고정/변동"
                    value={i.kind}
                    onChange={(e) => updateItem(i.id, { kind: e.target.value as PayItemDef['kind'] })}
                    className="rounded border border-slate-200 px-1.5 py-1"
                  >
                    <option value="FIXED">고정항목</option>
                    <option value="VARIABLE">변동항목</option>
                  </select>
                  <label className="flex items-center gap-1 text-slate-600">
                    비과세 한도
                    <NumInput ariaLabel={`${i.name} 비과세 한도`} value={i.taxFreeLimit || undefined} onChange={(v) => updateItem(i.id, { taxFreeLimit: v || 0 })} />
                  </label>
                  <button
                    onClick={() => updateSettings({ items: settings.items.filter((x) => x.id !== i.id) })}
                    aria-label={`${i.name} 삭제`}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* 직원별 고정금액 */}
          <section className="rounded-lg border border-slate-200 p-3">
            <h3 className="mb-2 text-xs font-bold text-slate-700">직원별 고정금액 · 국민연금 고지액 · 기본 소득세</h3>
            {people.length === 0 ? (
              <p className="text-[11px] text-slate-500">등록된 직원이 없습니다.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full whitespace-nowrap text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="px-2 py-1.5 text-left font-semibold">성명</th>
                      {fixedItems.map((i) => (
                        <th key={i.id} className="px-1 py-1.5 text-right font-semibold">{i.name}</th>
                      ))}
                      <th className={`px-1 py-1.5 text-right font-semibold ${settings.npsMode === 'RATE' ? 'text-slate-300' : ''}`}>국민연금 고지액</th>
                      <th className="px-1 py-1.5 text-right font-semibold">기본 소득세</th>
                      <th className="px-2 py-1.5 text-left font-semibold">미가입</th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((w) => {
                      const ws = workerSetting(w.id);
                      return (
                        <tr key={w.id} className="border-b border-slate-100">
                          <td className="px-2 py-1 font-medium text-slate-900">{w.name}</td>
                          {fixedItems.map((i) => (
                            <td key={i.id} className="px-1 py-1 text-right">
                              <NumInput
                                ariaLabel={`${w.name} ${i.name} 고정금액`}
                                value={ws.fixed[i.id] || undefined}
                                onChange={(v) => updateWorkerSetting(w.id, { fixed: { ...ws.fixed, [i.id]: v || 0 } })}
                              />
                            </td>
                          ))}
                          <td className="px-1 py-1 text-right">
                            <NumInput
                              ariaLabel={`${w.name} 국민연금 고지액`}
                              disabled={settings.npsMode === 'RATE'}
                              value={ws.npsFixed || undefined}
                              onChange={(v) => updateWorkerSetting(w.id, { npsFixed: v || 0 })}
                            />
                          </td>
                          <td className="px-1 py-1 text-right">
                            <NumInput
                              ariaLabel={`${w.name} 기본 소득세`}
                              value={ws.incomeTax || undefined}
                              onChange={(v) => updateWorkerSetting(w.id, { incomeTax: v || 0 })}
                              className="w-20"
                            />
                          </td>
                          <td className="px-2 py-1">
                            <div className="flex gap-2 text-[10px] text-slate-600">
                              {([
                                ['noNationalPension', '연금'],
                                ['noHealthInsurance', '건강'],
                                ['noEmploymentInsurance', '고용'],
                              ] as const).map(([k, label]) => (
                                <label key={k} className="flex items-center gap-0.5">
                                  <input type="checkbox" checked={!!ws[k]} onChange={(e) => updateWorkerSetting(w.id, { [k]: e.target.checked })} />
                                  {label}
                                </label>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="flex justify-end">
            <button
              onClick={saveSettings}
              disabled={!!busy}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
            >
              {busy === 'settings' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} 설정 저장
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default PayrollWorkbench;
