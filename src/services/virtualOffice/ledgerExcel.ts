/**
 * 자문사별 급여대장 엑셀(xlsx) 만들기.
 * exceljs 는 크기가 커서 내려받기를 누를 때만 불러온다.
 */
import type { CompanyPaySettings, PayslipCalc } from './payrollCalc';

export interface LedgerExcelRow {
  name: string;
  department?: string;
  position?: string;
  joinDate?: string;
  calc: PayslipCalc;
  status?: string;
}

export interface LedgerExcelInput {
  firmName: string;
  companyName: string;
  yearMonth: string;
  paymentDate?: string;
  settings: CompanyPaySettings;
  rows: LedgerExcelRow[];
}

const DEDUCTION_COLUMNS: [keyof PayslipCalc, string][] = [
  ['nationalPension', '국민연금'],
  ['healthInsurance', '건강보험'],
  ['longTermCare', '장기요양'],
  ['employmentInsurance', '고용보험'],
  ['incomeTax', '소득세'],
  ['localIncomeTax', '지방소득세'],
];

export async function buildLedgerWorkbook(input: LedgerExcelInput): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = input.firmName;
  wb.created = new Date();
  const [y, m] = input.yearMonth.split('-');
  const ws = wb.addWorksheet(`${y}년 ${Number(m)}월 급여대장`, {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
    views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }],
  });

  const items = input.settings.items;
  const headers = [
    '번호', '성명', '부서', '직위',
    ...items.map((i) => i.name),
    '지급합계', '과세대상',
    ...DEDUCTION_COLUMNS.map(([, label]) => label),
    '공제합계', '차인지급액', '서명',
  ];
  const lastCol = headers.length;

  // 제목
  ws.mergeCells(1, 1, 1, lastCol);
  const title = ws.getCell(1, 1);
  title.value = `${input.companyName}  ${y}년 ${Number(m)}월 급여대장`;
  title.font = { size: 16, bold: true };
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, lastCol);
  const sub = ws.getCell(2, 1);
  sub.value = [
    `귀속연월 ${y}-${m}`,
    input.paymentDate ? `지급일 ${input.paymentDate}` : '',
    `국민연금 ${input.settings.npsMode === 'FIXED' ? '고지액' : '요율'}`,
    `작성 ${input.firmName}`,
  ].filter(Boolean).join('   ·   ');
  sub.alignment = { horizontal: 'right' };
  sub.font = { size: 9, color: { argb: 'FF555555' } };

  // 머리글 (지급/공제 구분 + 항목명)
  const groupRow = ws.getRow(3);
  const payStart = 5;
  const payEnd = 4 + items.length + 2;
  const dedStart = payEnd + 1;
  const dedEnd = payEnd + DEDUCTION_COLUMNS.length + 1;
  ws.mergeCells(3, payStart, 3, payEnd);
  ws.mergeCells(3, dedStart, 3, dedEnd);
  groupRow.getCell(payStart).value = '지 급 내 역';
  groupRow.getCell(dedStart).value = '공 제 내 역';
  for (const c of [1, 2, 3, 4, lastCol - 1, lastCol]) ws.mergeCells(3, c, 4, c);
  headers.forEach((h, i) => {
    const cell = ws.getRow([1, 2, 3, 4, lastCol - 1, lastCol].includes(i + 1) ? 3 : 4).getCell(i + 1);
    cell.value = h;
  });

  const thin = { style: 'thin' as const, color: { argb: 'FF999999' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  for (const r of [3, 4]) {
    const row = ws.getRow(r);
    row.height = 20;
    for (let c = 1; c <= lastCol; c++) {
      const cell = row.getCell(c);
      cell.font = { bold: true, size: 10 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c >= dedStart && c <= dedEnd ? 'FFFDECEC' : 'FFE8EEF7' } };
      cell.border = border;
    }
  }

  // 본문
  const sums = new Array(lastCol + 1).fill(0);
  input.rows.forEach((row, idx) => {
    const values: (string | number)[] = [
      idx + 1, row.name, row.department || '', row.position || '',
      ...items.map((it) => row.calc.lines.find((l) => l.itemId === it.id)?.amount ?? 0),
      row.calc.totalPay, row.calc.taxablePay,
      ...DEDUCTION_COLUMNS.map(([k]) => row.calc[k] as number),
      row.calc.totalDeduction, row.calc.netPay, '',
    ];
    const r = ws.addRow(values);
    r.height = 20;
    values.forEach((v, i) => {
      const cell = r.getCell(i + 1);
      cell.border = border;
      cell.font = { size: 10 };
      if (typeof v === 'number' && i >= 4) {
        cell.numFmt = '#,##0';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        sums[i + 1] += v;
      } else {
        cell.alignment = { horizontal: i === 1 ? 'center' : 'left', vertical: 'middle' };
      }
    });
    r.getCell(lastCol - 1).font = { size: 10, bold: true };
  });

  // 합계
  const totalRow = ws.addRow([]);
  totalRow.height = 22;
  ws.mergeCells(totalRow.number, 1, totalRow.number, 4);
  totalRow.getCell(1).value = `합계 (${input.rows.length}명)`;
  for (let c = 1; c <= lastCol; c++) {
    const cell = totalRow.getCell(c);
    if (c >= 5 && c < lastCol) {
      cell.value = sums[c];
      cell.numFmt = '#,##0';
      cell.alignment = { horizontal: 'right' };
    } else {
      cell.alignment = { horizontal: 'center' };
    }
    cell.font = { bold: true, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
    cell.border = border;
  }

  // 비과세 안내
  const taxFree = items.filter((i) => i.taxFreeLimit > 0);
  if (taxFree.length) {
    const note = ws.addRow([]);
    ws.mergeCells(note.number + 1, 1, note.number + 1, lastCol);
    ws.getCell(note.number + 1, 1).value =
      '비과세: ' + taxFree.map((i) => `${i.name} 월 ${i.taxFreeLimit.toLocaleString('ko-KR')}원`).join(', ') +
      '  ·  과세대상 = 지급합계 − 비과세 (4대보험·소득세 기준)';
    ws.getCell(note.number + 1, 1).font = { size: 9, color: { argb: 'FF666666' } };
  }

  // 열 너비
  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 10;
  ws.getColumn(3).width = 10;
  ws.getColumn(4).width = 8;
  for (let c = 5; c < lastCol; c++) ws.getColumn(c).width = 12;
  ws.getColumn(lastCol).width = 9;

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export async function downloadLedgerExcel(input: LedgerExcelInput) {
  const blob = await buildLedgerWorkbook(input);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `급여대장_${input.companyName}_${input.yearMonth}.xlsx`.replace(/[\\/:*?"<>|]/g, '_');
  // 화면에 붙인 링크여야 브라우저가 파일 이름(download 속성)을 지킨다
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
