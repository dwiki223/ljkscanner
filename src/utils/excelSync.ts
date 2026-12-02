import ExcelJS from 'exceljs';
import type { ExamConfig, StudentRecord } from '../types';
import {
  buildAllSpreadsheetRows,
  buildSpreadsheetHeaders,
  computeMaxScore,
  roundScore,
} from './scoring';

export async function generateExcelBuffer(
  students: StudentRecord[],
  config: ExamConfig,
): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'LJKScan';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Rekap Nilai', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  const { pgMax, essayMax, totalMax } = computeMaxScore(config);

  // Title block
  sheet.mergeCells('A1:K1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `REKAP HASIL KOREKSI LJK — ${config.title.toUpperCase()}`;
  titleCell.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };

  sheet.mergeCells('A2:K2');
  const subCell = sheet.getCell('A2');
  subCell.value = `Mata Pelajaran: ${config.subject} | KKM: ${config.passingGrade} | Bobot Maks PG: ${pgMax} | Bobot Maks Essay: ${essayMax} | Total Maks: ${totalMax}`;
  subCell.font = { size: 10, color: { argb: 'FF475569' } };

  sheet.addRow([]);

  // Headers row (Row 4)
  const headers = buildSpreadsheetHeaders(config);
  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F766E' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow.height = 24;

  const rows = buildAllSpreadsheetRows(students, config);
  rows.forEach((rowValues, idx) => {
    const row = sheet.addRow(rowValues);
    row.height = 20;
    if (idx % 2 === 1) {
      row.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF8FAFC' },
      };
    }
    const statusText = String(rowValues[10] ?? '');
    const statusCell = row.getCell(11);
    if (statusText === 'Tuntas') {
      statusCell.font = { bold: true, color: { argb: 'FF15803D' } };
    } else if (statusText === 'Remedial') {
      statusCell.font = { bold: true, color: { argb: 'FFB91C1C' } };
    }
  });

  // Summary average row if students exist
  if (students.length > 0) {
    const startRow = 5;
    const endRow = 4 + students.length;
    const summaryRow = sheet.addRow([
      '',
      '',
      'RATA-RATA KELAS',
      '',
      `${students.filter((s) => s.status === 'graded').length}/${students.length} Dinilai`,
      { formula: `AVERAGE(F${startRow}:F${endRow})` },
      { formula: `AVERAGE(G${startRow}:G${endRow})` },
      { formula: `AVERAGE(H${startRow}:H${endRow})` },
      totalMax,
      { formula: `AVERAGE(J${startRow}:J${endRow})` },
    ]);
    summaryRow.font = { bold: true, color: { argb: 'FF0F172A' } };
    summaryRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };
  }

  // Column widths
  sheet.columns.forEach((col, i) => {
    if (i === 0) col.width = 6;
    else if (i === 1) col.width = 14;
    else if (i === 2) col.width = 28;
    else if (i === 3) col.width = 10;
    else if (i === 4) col.width = 14;
    else if (i >= 5 && i <= 9) col.width = 13;
    else if (i === 10) col.width = 15;
    else col.width = 16;
  });

  // Second sheet: Essay Transcription & Feedback
  const essaySheet = workbook.addWorksheet('Detail Essay');
  const essayHeader = essaySheet.addRow([
    'NIS',
    'Nama Siswa',
    'Kelas',
    'No Soal Essay',
    'Transkripsi Jawaban OCR',
    'Skor',
    'Bobot Maks',
    'Catatan Evaluasi',
  ]);
  essayHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  essayHeader.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };

  for (const s of students) {
    if (!s.result) continue;
    for (const er of s.result.essayResults) {
      essaySheet.addRow([
        s.nis,
        s.name,
        s.className,
        er.number,
        er.transcribedText,
        roundScore(er.score),
        er.maxWeight,
        er.feedback,
      ]);
    }
  }
  essaySheet.columns = [
    { width: 14 },
    { width: 26 },
    { width: 10 },
    { width: 14 },
    { width: 48 },
    { width: 10 },
    { width: 12 },
    { width: 44 },
  ];

  // Third sheet: Answer Keys
  const keySheet = workbook.addWorksheet('Kunci & Bobot');
  keySheet.addRow(['Jenis', 'No Soal', 'Kunci / Rubrik', 'Bobot Maks']).font = { bold: true };
  for (const pg of config.pgQuestions) {
    keySheet.addRow(['Pilihan Ganda', pg.number, pg.answer, pg.weight]);
  }
  for (const es of config.essayQuestions) {
    keySheet.addRow(['Essay', es.number, `${es.prompt} — Rubrik: ${es.rubric}`, es.weight]);
  }
  keySheet.columns = [{ width: 16 }, { width: 10 }, { width: 64 }, { width: 14 }];

  return workbook.xlsx.writeBuffer();
}

export async function downloadExcelWorkbook(
  students: StudentRecord[],
  config: ExamConfig,
): Promise<void> {
  const buffer = await generateExcelBuffer(students, config);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeTitle = config.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.href = url;
  link.download = `nilai-ljk-${safeTitle || 'ujian'}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface LinkedExcelHandle {
  name: string;
  write: (buffer: ArrayBuffer) => Promise<void>;
}

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window;
}

export async function pickLiveExcelFile(defaultFileName: string): Promise<LinkedExcelHandle> {
  const picker = (window as unknown as {
    showSaveFilePicker: (opts: unknown) => Promise<{
      name: string;
      createWritable: () => Promise<{ write: (data: ArrayBuffer) => Promise<void>; close: () => Promise<void> }>;
    }>;
  }).showSaveFilePicker;

  const handle = await picker({
    suggestedName: defaultFileName,
    types: [
      {
        description: 'Excel Workbook (.xlsx)',
        accept: {
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
        },
      },
    ],
  });

  return {
    name: handle.name,
    write: async (buffer: ArrayBuffer) => {
      const writable = await handle.createWritable();
      await writable.write(buffer);
      await writable.close();
    },
  };
}
